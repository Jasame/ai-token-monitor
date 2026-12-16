"use strict";
/* Calendar page: a whole year at a glance, one month in detail, and the chosen day. */
const calendar = (() => {
  const year = el("year"), grid = el("calendar"), metric = el("day-metric");
  let snap = null, day = null, month = 0, days = new Map();
  if (params().get("metric") === "cost") metric.value = "cost";
  const unit = () => metric.value === "cost" ? "usd" : "tokens";
  const shown = p => !p ? t("没有记录") : unit() === "usd" ? p[4] && p[4] === p[0] + p[1] ? t("未定价") : money(p[2] + p[3]) : compact(p[0] + p[1]);

  function build() {
    days = new Map();
    for (const f of snap.facts) { const d = Math.floor(f.h / 24); days.set(d, addUp(days.get(d) || [0, 0, 0, 0, 0], f.v)); }
  }
  const level = (p, peak) => { const v = p ? useOf(p, unit()) : 0; return v ? String(Math.ceil(4 * Math.sqrt(v / peak))) : "0"; };
  function drawYear() {
    const first = Math.min(snap.today - 364, snap.today - weekdayOf(snap.today) - 52 * 7), begin = first - weekdayOf(first);
    const peak = Math.max(1e-9, ...[...days].filter(([d]) => d >= begin).map(([, p]) => useOf(p, unit())));
    const weeks = Math.ceil((snap.today - begin + 1) / 7), out = [];
    year.style.setProperty("--weeks", weeks);
    let last = "";
    for (let w = 0; w < weeks; w++) {
      const name = shortMonth(begin + w * 7 + 6), label = part("span", "", name !== last && w < weeks - 2 ? name : "");
      last = name; label.style.gridColumn = w + 1; out.push(label);
    }
    for (let d = begin; d <= snap.today; d++) {
      const b = part("button", ""); b.type = "button"; b.dataset.d = d; b.dataset.level = level(days.get(d), peak); b.tabIndex = -1;
      b.title = fullDay(d) + " · " + shown(days.get(d));
      b.style.gridColumn = Math.floor((d - begin) / 7) + 1; b.style.gridRow = weekdayOf(d) + 2;
      b.style.animationDelay = Math.floor((d - begin) / 7) * 9 + "ms";
      b.onclick = () => select(d);
      out.push(b);
    }
    year.replaceChildren(...out);
  }
  function drawMonth(dir) {
    const next = monthStart(month + 32), focused = grid.contains(document.activeElement);
    el("month-name").textContent = monthName(month);
    el("month-next").disabled = next > snap.today;
    const list = Array.from({length: next - month}, (_, i) => month + i), peak = Math.max(1e-9, ...list.map(d => days.get(d) ? useOf(days.get(d), unit()) : 0));
    const out = Array.from({length: weekdayOf(month)}, () => part("span", ""));
    for (const d of list) {
      const b = part("button", ""), p = days.get(d); b.type = "button"; b.dataset.d = d; b.dataset.level = level(p, peak); b.disabled = d > snap.today;
      b.setAttribute("aria-label", fullDay(d) + " " + shown(p));
      b.append(part("strong", "", String(d - month + 1)), part("small", "", p ? shown(p) : ""));
      b.onclick = () => select(d);
      out.push(b);
    }
    grid.replaceChildren(...out);
    if (focused) grid.querySelector('[data-d="' + day + '"]')?.focus({preventScroll: true});
    if (dir && !calm.matches) grid.animate([{opacity: 0, transform: "translateX(" + dir * 28 + "px)"}, {opacity: 1, transform: "none"}], {duration: 420, easing: "cubic-bezier(.2,.8,.2,1)"});
  }
  const marks = () => { for (const b of document.querySelectorAll("#year button,#calendar button")) b.setAttribute("aria-pressed", String(Number(b.dataset.d) === day)); };
  function select(d) {
    day = d;
    const target = monthStart(d), dir = Math.sign(target - month);
    if (dir) { month = target; drawMonth(dir); }
    marks();
    detail();
    saveParams({date: dayText(day), metric: metric.value === "cost" ? "cost" : ""});
  }
  function detail() {
    const p = days.get(day);
    el("day-title").textContent = fullDay(day) + " " + weekName(day) + (day === snap.today ? " · " + t("今天") : "");
    const priced = p && (!p[4] || p[0] + p[1] > p[4]);
    el("day-values").replaceChildren(...(p ? [[t("缓存读取"), p[0], p[2]], [t("其余 tokens"), p[1], p[3]]].map(([title, tokens, usd]) => {
      const card = part("div", ""); card.append(part("span", "", title), part("strong", "", number.format(tokens)), part("small", "", t("参考估价 {0}", priced ? money(usd) : "—"))); return card;
    }) : [part("p", "quiet", t("当天没有带时间的本机记录。"))]));
    el("day-mix").replaceChildren(...["model", "project"].map(dim => {
      const box = part("div", ""), all = [...gather(snap, day * 24, day * 24 + 24, dim)].map(([n, v]) => [n, useOf(v, unit())]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
      if (!all.length) return box;
      box.append(part("h3", "", t(dim === "model" ? "用在哪些模型" : "用在哪些项目")));
      for (const [name, value] of all.slice(0, 5)) {
        const row = part("div", "leader");
        row.append(siteLink("/trends", {[dim]: name || "(none)", range: "30"}, labelOf(dim, name)), meterBar(value / all[0][1], "", "rate"), part("span", "", unit() === "usd" ? money(value) : compact(value)));
        box.append(row);
      }
      return box;
    }));
    el("day-models").replaceChildren(...(p ? [siteLink("/", {from: dayText(day), to: dayText(day)}, t("逐小时查看这一天")), " · ", siteLink("/models", {from: dayText(day), to: dayText(day)}, t("当天全部模型"))] : []));
  }
  function draw() {
    drawYear(); drawMonth(0); marks(); detail();
    const about = metric.value;
    for (const n of [year, grid]) { n.classList.toggle("enter", n.dataset.about !== about); n.dataset.about = about; }
    requestAnimationFrame(() => { year.parentElement.scrollLeft = year.parentElement.scrollWidth; });
  }
  metric.onchange = () => { if (snap) { draw(); saveParams({metric: metric.value === "cost" ? "cost" : ""}); } };
  el("month-prev").onclick = () => { month = monthStart(month - 1); drawMonth(-1); marks(); };
  el("month-next").onclick = () => { month = monthStart(month + 32); drawMonth(1); marks(); };
  grid.addEventListener("keydown", e => {
    const by = {ArrowRight: 1, ArrowLeft: -1, ArrowDown: 7, ArrowUp: -7}[e.key];
    if (!by) return;
    e.preventDefault();
    select(Math.min(snap.today, day + by));
    grid.querySelector('[data-d="' + day + '"]')?.focus();
  });
  return {update(data) {
    const first = !snap, followed = snap && day === snap.today;
    snap = data;
    build();
    if (first) { const q = params().get("date"); day = /^\d{4}-\d\d-\d\d$/.test(q || "") ? Math.min(snap.today, dayNo(q)) : snap.today; month = monthStart(day); }
    else if (followed && day !== snap.today) { day = snap.today; month = monthStart(day); }
    draw();
  }};
})();
