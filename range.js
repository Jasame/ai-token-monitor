"use strict";
/* Every page works on the same facts (hour, model, project, tool) and the same time range.
   Days are whole numbers counted from 1970 and follow the clock of this computer. */
const DAY = 86400000;
const dayNo = text => Math.round(Date.parse(text + "T00:00:00Z") / DAY);
const dayText = n => new Date(n * DAY).toISOString().slice(0, 10);
const monthStart = n => dayNo(dayText(n).slice(0, 8) + "01");
const weekdayOf = n => (n + 3) % 7; // Monday is 0.
const dateFormat = options => { const f = new Intl.DateTimeFormat(locale, {timeZone:"UTC", ...options}); return n => f.format(n * DAY); };
const longDay = dateFormat({month: LANG === "en" ? "short" : "long", day:"numeric"});
const fullDay = dateFormat({year:"numeric", month: LANG === "en" ? "short" : "long", day:"numeric"});
const tinyDay = dateFormat({month:"numeric", day:"numeric"});
const monthName = dateFormat({year:"numeric", month:"long"});
const shortMonth = dateFormat({month:"short"});
const weekName = dateFormat({weekday:"short"});
const clock = h => String(h).padStart(2, "0") + ":00";
const DIMS = {model: 0, project: 1, client: 2};
const addUp = (sum, p) => { for (let i = 0; i < 5; i++) sum[i] += p[i]; return sum; };
const useOf = (p, unit) => unit === "usd" ? p[2] + p[3] : p[0] + p[1];
const projectLabel = name => !name ? t("未知项目") : name === "~" ? t("个人文件夹") : name.split("/").pop();
const labelOf = (dim, name) => dim === "project" ? projectLabel(name) : name;

function hydrate(snap) {
  if (snap.facts) return snap;
  const {hours, models, projects, clients, facts} = snap.cube;
  const at = hours.map(h => dayNo(h.slice(0, 10)) * 24 + Number(h.slice(11, 13)));
  snap.facts = []; snap.loose = [];
  for (const [h, m, p, c, ...v] of facts) (h < 0 ? snap.loose : snap.facts).push({h: at[h], k: [models[m], projects[p], clients[c]], v});
  snap.facts.sort((a, b) => a.h - b.h);
  snap.today = dayNo(snap.stamp.slice(0, 10));
  snap.hour = Number(snap.stamp.slice(11, 13));
  snap.first = Math.min(snap.facts.length ? Math.floor(snap.facts[0].h / 24) : snap.today, snap.today);
  return snap;
}
const matches = (fact, filter, skip) => Object.entries(DIMS).every(([dim, i]) => dim === skip || filter?.[dim] == null || filter[dim] === fact.k[i]);
/* Sums of one dimension between two hours. The end is not included. */
function gather(snap, start, end, dim, filter, undated) {
  const found = new Map(), i = DIMS[dim];
  const take = f => { if (!matches(f, filter, dim)) return; let sum = found.get(f.k[i]); if (!sum) found.set(f.k[i], sum = [0, 0, 0, 0, 0]); addUp(sum, f.v); };
  for (const f of snap.facts) if (f.h >= start && f.h < end) take(f);
  if (undated) snap.loose.forEach(take);
  return found;
}
/* One point for every hour with usage. */
function hourly(snap, filter) {
  const found = new Map();
  for (const f of snap.facts) if (matches(f, filter)) { let sum = found.get(f.h); if (!sum) found.set(f.h, sum = [0, 0, 0, 0, 0]); addUp(sum, f.v); }
  return found;
}
const sumOf = list => [...list].reduce(addUp, [0, 0, 0, 0, 0]);
/* Compare a range with the same length before it. An unfinished day is cut at the same time on both sides. */
function versus(snap, from, to, dim, filter) {
  const days = to - from + 1, open = to === snap.today, exact = open && snap.periods?.[String(days)];
  if (exact && filter?.project == null && filter?.client == null && dim === "model") {
    const pick = side => new Map(Object.entries(exact[side]).filter(([name]) => filter?.model == null || name === filter.model));
    return {now: pick(0), before: pick(1), until: snap.cutoff.slice(11, 16)};
  }
  const end = open ? to * 24 + snap.hour : to * 24 + 24;
  return {now: gather(snap, from * 24, end, dim, filter), before: gather(snap, (from - days) * 24, end - days * 24, dim, filter), until: open ? clock(snap.hour) : "24:00"};
}
/* Table rows of all models for a range. "All" also holds records without a time. */
function modelRows(snap, r) {
  if (r.key === "all") return snap.rows;
  const sums = gather(snap, r.from * 24, r.to * 24 + 24, "model");
  return snap.rows.map(row => {
    const p = sums.get(row.model), [read, other, cache, rest, unpriced] = p || [0, 0, 0, 0, 0];
    const priced = p && row.low != null && (!unpriced || read + other > unpriced), m = row.basis === "峰谷价" ? 2 : 1;
    return {...row, read, other, total: read + other, hasData: Boolean(p), undetailed: row.low != null ? unpriced : 0,
      readLow: priced ? cache : null, readHigh: priced ? cache * m : null, otherLow: priced ? rest : null, otherHigh: priced ? rest * m : null,
      low: priced ? cache + rest : null, high: priced ? (cache + rest) * m : null,
      basis: !p ? "这段时间无记录" : row.low != null && !priced ? "无明细 · 未定价" : row.basis};
  });
}

/* The chosen range is kept in the address and follows from page to page. */
const timeRange = (() => {
  const PRESETS = {
    today: s => [s.today, s.today], yesterday: s => [s.today - 1, s.today - 1],
    "7": s => [s.today - 6, s.today], "30": s => [s.today - 29, s.today], "90": s => [s.today - 89, s.today],
    week: s => [s.today - weekdayOf(s.today), s.today], lastweek: s => [s.today - weekdayOf(s.today) - 7, s.today - weekdayOf(s.today) - 1],
    month: s => [monthStart(s.today), s.today], lastmonth: s => [monthStart(monthStart(s.today) - 1), monthStart(s.today) - 1],
    year: s => [dayNo(dayText(s.today).slice(0, 4) + "-01-01"), s.today], all: s => [s.first, s.today]
  };
  const NAMES = {today: "今天", yesterday: "昨天", "7": "近 7 天", "30": "近 30 天", "90": "近 90 天", week: "本周", lastweek: "上周", month: "本月", lastmonth: "上月", year: "今年", all: "全部"};
  const valid = text => /^\d{4}-\d\d-\d\d$/.test(text || "") && !Number.isNaN(dayNo(text));
  let range = null, snap = null, listeners = [], saving = 0;

  function parse(q) {
    if (valid(q.get("from")) && valid(q.get("to"))) return {key: "", from: dayNo(q.get("from")), to: dayNo(q.get("to"))};
    if (valid(q.get("date"))) return {key: "", from: dayNo(q.get("date")), to: dayNo(q.get("date"))};
    return PRESETS[q.get("range")] ? {key: q.get("range")} : null;
  }
  function wanted(fallback) {
    let kept = null;
    try { kept = parse(new URLSearchParams(sessionStorage.getItem("monitor-range") || "")); } catch {}
    return parse(params()) || kept || {key: fallback};
  }
  /* Days never run past today. The length is kept when a range is moved. */
  function settle(r) {
    if (r.key) { const [from, to] = PRESETS[r.key](snap); return {key: r.key, from, to}; }
    let {from, to} = r;
    if (from > to) [from, to] = [to, from];
    const low = Math.min(snap.first, snap.today - 365);
    if (to > snap.today) { from = Math.max(low, from - (to - snap.today)); to = snap.today; }
    if (from < low) { to = Math.min(snap.today, Math.max(to, low)); from = low; }
    const key = Object.keys(PRESETS).find(k => { const [a, b] = PRESETS[k](snap); return k !== "all" && a === from && b === to; });
    return {key: key || "", from, to};
  }
  function save() {
    const values = range.key ? {range: range.key, from: "", to: "", date: ""} : {range: "", from: dayText(range.from), to: dayText(range.to), date: ""};
    clearTimeout(saving);
    /* Safari limits how often the address may change. */
    saving = setTimeout(() => {
      saveParams(values);
      try { sessionStorage.setItem("monitor-range", new URLSearchParams(Object.entries(values).filter(([, v]) => v)).toString()); } catch {}
    }, 150);
  }
  function label(r = range) {
    if (r.key) return t(NAMES[r.key]);
    const year = dayText(r.from).slice(0, 4) !== dayText(snap.today).slice(0, 4) ? fullDay : longDay;
    return r.from === r.to ? year(r.from) : year(r.from) + " – " + (year === fullDay ? fullDay : longDay)(r.to);
  }
  function set(next, how = {}) {
    if (!snap) { range = next; return; }
    range = settle(next);
    save();
    paint();
    listeners.forEach(f => f(range, how));
  }

  /* Picker: four quick ranges, plus a panel with more presets, two dates and a calendar. */
  let box, seg, open, panel, month = 0, start = null, hover = null;
  function mount(node, keys = ["today", "7", "30", "all"]) {
    box = node;
    seg = part("div", "seg"); seg.setAttribute("role", "group"); seg.setAttribute("aria-label", t("时间范围"));
    for (const key of keys) {
      const b = part("button", "", t(key === "7" ? "7 天" : key === "30" ? "30 天" : NAMES[key]));
      b.type = "button"; b.dataset.key = key; b.onclick = () => set({key}, {jump: true});
      seg.append(b);
    }
    open = part("button", "range-open"); open.type = "button"; open.setAttribute("aria-expanded", "false");
    open.append(part("span", "", t("选择日期")));
    open.insertAdjacentHTML("beforeend", '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9.5l6 6 6-6"/></svg>');
    open.onclick = () => toggle(panel.hidden);
    panel = part("div", "range-panel"); panel.hidden = true; panel.setAttribute("role", "dialog"); panel.setAttribute("aria-label", t("选择日期"));
    box.append(seg, open, panel);
    document.addEventListener("pointerdown", e => { if (!panel.hidden && !box.contains(e.target)) toggle(false); });
    box.addEventListener("keydown", e => { if (e.key === "Escape" && !panel.hidden) { e.stopPropagation(); toggle(false); open.focus(); } });
    const side = part("div", "presets");
    for (const key of ["yesterday", "week", "lastweek", "month", "lastmonth", "90", "year"]) {
      const b = part("button", "", t(NAMES[key])); b.type = "button"; b.dataset.key = key;
      b.onclick = () => { set({key}, {jump: true}); toggle(false); open.focus(); };
      side.append(b);
    }
    const main = part("div", "picker"), head = part("div", "picker-head"), grid = part("div", "picker-days"), ends = part("div", "picker-ends");
    const arrow = (path, text, move) => {
      const b = part("button", "icon"); b.type = "button"; b.setAttribute("aria-label", text);
      b.insertAdjacentHTML("beforeend", '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg>');
      b.onclick = () => { month = monthStart(month + move); days(); }; return b;
    };
    head.append(arrow("M14.5 5l-7 7 7 7", t("上个月"), -1), part("strong", ""), arrow("M9.5 5l7 7-7 7", t("下个月"), 32));
    for (const name of ["from", "to"]) {
      const l = part("label", "", t(name === "from" ? "开始" : "结束")), input = part("input", "");
      input.type = "date"; input.name = name; l.append(input); ends.append(l);
      input.onchange = () => {
        const [a, b] = ends.querySelectorAll("input");
        if (valid(a.value) && valid(b.value)) { start = null; set({key: "", from: dayNo(a.value), to: dayNo(b.value)}, {jump: true}); month = monthStart(range.to); days(); }
      };
    }
    grid.onpointerleave = () => { hover = null; tint(); };
    main.append(ends, head, grid); panel.append(side, main);
    if (snap) paint();
  }
  function toggle(show) {
    if (show && !snap) return;
    open.setAttribute("aria-expanded", String(show));
    start = hover = null;
    if (show) { month = monthStart(range.to); panel.hidden = false; days(); panel.animate?.([{opacity: 0, transform: "translateY(-6px) scale(.985)"}, {opacity: 1, transform: "none"}], {duration: calm.matches ? 0 : 220, easing: "cubic-bezier(.2,.8,.2,1)"}); }
    else panel.hidden = true;
  }
  function days() {
    const grid = panel.querySelector(".picker-days"), next = monthStart(month + 32);
    panel.querySelector(".picker-head strong").textContent = monthName(month);
    panel.querySelectorAll(".picker-head button")[1].disabled = next > snap.today;
    const out = Array.from({length: 7}, (_, i) => part("span", "", weekName(4 + i)));
    for (let i = weekdayOf(month); i > 0; i--) out.push(part("span", ""));
    for (let d = month; d < next; d++) {
      const b = part("button", "", String(d - month + 1)); b.type = "button"; b.dataset.day = d; b.disabled = d > snap.today;
      b.setAttribute("aria-label", fullDay(d));
      b.onclick = () => {
        if (start == null) { start = d; hover = d; tint(); return; }
        const from = Math.min(start, d), to = Math.max(start, d);
        start = null; set({key: "", from, to}, {jump: true});
      };
      b.onpointerenter = b.onfocus = () => { hover = d; tint(); };
      out.push(b);
    }
    grid.replaceChildren(...out);
    tint();
  }
  function tint() {
    const [a, b] = start != null ? [Math.min(start, hover ?? start), Math.max(start, hover ?? start)] : [range.from, range.to];
    for (const n of panel.querySelectorAll("[data-day]")) {
      const d = Number(n.dataset.day);
      n.className = (d >= a && d <= b ? "in" : "") + (d === a ? " a" : "") + (d === b ? " b" : "") + (d === snap.today ? " today" : "");
    }
  }
  function paint() {
    if (!box) return;
    let quick = false;
    for (const b of seg.querySelectorAll("button")) { const on = b.dataset.key === range.key; quick ||= on; b.setAttribute("aria-pressed", String(on)); }
    for (const b of panel.querySelectorAll(".presets button")) b.setAttribute("aria-pressed", String(b.dataset.key === range.key));
    open.classList.toggle("on", !quick);
    open.firstChild.textContent = quick ? t("选择日期") : label();
    const [a, b] = panel.querySelectorAll("input");
    a.value = dayText(range.from); b.value = dayText(range.to); a.max = b.max = dayText(snap.today);
    if (!panel.hidden) tint();
    slideMarks();
  }
  return {mount, set, label, onChange: f => listeners.push(f), get: () => range,
    /* Called with every sample. "Today" and other presets move on at midnight. */
    update(data, fallback = "today") { snap = data; range = settle(range || wanted(fallback)); save(); paint(); return range; }};
})();

/* Cut a range into bars or points: hours, days, weeks or months. */
function slices(from, to, grain) {
  const out = [];
  if (grain === "hour") { for (let h = from * 24; h < (to + 1) * 24; h++) out.push([h, h + 1]); return out; }
  for (let d = from; d <= to;) {
    let next = d + 1;
    if (grain === "week") next = d - weekdayOf(d) + 7;
    else if (grain === "month") next = monthStart(monthStart(d) + 32);
    next = Math.min(next, to + 1);
    out.push([d * 24, next * 24]);
    d = next;
  }
  return out;
}
const sliceName = ([a, b]) => b - a === 1 ? longDay(Math.floor(a / 24)) + " " + clock(a % 24) : b - a === 24 ? longDay(a / 24) + " " + weekName(a / 24) : longDay(a / 24) + " – " + longDay(b / 24 - 1);
