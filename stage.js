"use strict";
/* Home page. The last 30 days are 720 hours. Every hour owns two rectangles (cache reads and the rest),
   and each view only decides where they go, so the same hours move between views. */
const homeStage = (() => {
  const DAYS = 30, N = DAYS * 24, SLOT = 10;
  const VIEWS = ["day", "week", "month", "rhythm"];
  const canvas = el("plot"), plot = canvas.parentElement, hit = el("hit"), axis = el("axis"), g = canvas.getContext("2d");
  const query = params();
  let view = VIEWS.includes(query.get("view")) ? query.get("view") : "day";
  let unit = query.get("unit") === "usd" ? "usd" : "tokens";
  let model = query.get("model") || "";
  let wanted = query.get("date") || "";
  let snap = null, back = "week", day = DAYS - 1, at = -1, dates = [], cells = [], scale = 1;
  let W = 0, H = 0, D = 1, ink = {}, raf = 0, began = 0, span = 0, phase = 1, delay = () => 0;
  const cur = new Float32Array(N * SLOT), from = new Float32Array(N * SLOT), to = new Float32Array(N * SLOT);

  /* Digits stay large, the Chinese magnitude joins the small unit. */
  const split = id => n => { const [digits, size = ""] = compact(n).split(" "); el(id).textContent = (size && size + " ") + "tokens"; return digits; };
  const money1 = n => money(n, n);
  const show = n => unit === "usd" ? money1(n) : compact(n) + " tokens";
  const worth = (p, u = unit) => u === "usd" ? p[2] + p[3] : p[0] + p[1];
  const weekday = d => "周" + "日一二三四五六"[new Date(dates[d] + "T00:00:00Z").getUTCDay()];
  const dayName = d => d === DAYS - 1 ? "今天" : d === DAYS - 2 ? "昨天" : Number(dates[d].slice(5, 7)) + " 月 " + Number(dates[d].slice(8)) + " 日";
  const clock = h => String(h).padStart(2, "0") + ":00";
  const first = () => view === "week" ? DAYS - 7 : 0;
  const inRange = c => view === "day" ? c.d === day : c.d >= first();
  const total = list => list.reduce((s, c) => s.map((v, i) => v + c.p[i]), [0, 0, 0, 0, 0]);

  function build() {
    const end = Date.parse(snap.stamp.slice(0, 10) + "T00:00:00Z");
    dates = Array.from({length: DAYS}, (_, i) => new Date(end - (DAYS - 1 - i) * 86400000).toISOString().slice(0, 10));
    if (wanted && dates.includes(wanted)) day = dates.indexOf(wanted);
    wanted = "";
    if (model && !snap.modelSeries[model]) model = "";
    const series = model ? snap.modelSeries[model] : snap.series, now = Number(snap.stamp.slice(11, 13));
    cells = [];
    for (let d = 0; d < DAYS; d++) for (let h = 0; h < 24; h++) {
      const p = series[dates[d] + "T" + String(h).padStart(2, "0") + "+08:00"];
      cells.push({d, h, p: p || [0, 0, 0, 0, 0], logged: Boolean(p), future: d === DAYS - 1 && h > now});
    }
  }

  function layout() {
    const out = new Float32Array(N * SLOT), a = unit === "usd" ? 2 : 0, top = 22, room = H - top;
    const put = (i, k, x, y, w, h, o) => out.set([x, y, w, h, o], i * SLOT + k * 5);
    const bars = (peak, place) => {
      scale = peak;
      cells.forEach((c, i) => {
        const [x, w, o] = place(c), p = c.p[a] / peak * room * (o || .25), q = c.p[a + 1] / peak * room * (o || .25);
        put(i, 0, x, H - p, w, p, o); put(i, 1, x, H - p - q, w, q, o);
      });
    };
    const most = list => Math.max(...list.map(c => worth(c.p)), 0) || 1;
    if (view === "day") {
      const s = W / 24, w = Math.min(s * .74, 46);
      bars(most(cells.filter(c => c.d === day || c.d === day - 1)), c => c.d === day ? [c.h * s + (s - w) / 2, w, 1] :
        [(c.d * 24 + c.h) / N * W * .4 + (c.d < day ? -W * .1 : W * .7), 1, 0]);
    } else if (view === "week") {
      const s = W / 168, f = first();
      bars(most(cells.filter(inRange)), c => c.d >= f ? [((c.d - f) * 24 + c.h) * s + s * .14, Math.max(1, s * .72), 1] : [(c.d - f) * 6, 1, 0]);
    } else {
      const s = W / DAYS, w = s * .72;
      const days = Array.from({length: DAYS}, (_, d) => total(cells.slice(d * 24, d * 24 + 24)));
      if (view === "month") {
        scale = Math.max(...days.map(p => worth(p)), 0) || 1;
        days.forEach((p, d) => {
          let y = H, z = H - p[a] / scale * room;
          for (let h = 0; h < 24; h++) {
            const i = d * 24 + h, u = cells[i].p[a] / scale * room, v = cells[i].p[a + 1] / scale * room;
            y -= u; z -= v;
            put(i, 0, d * s + (s - w) / 2, y, w, u, 1); put(i, 1, d * s + (s - w) / 2, z, w, v, 1);
          }
        });
      } else {
        const peak = most(cells), t = H / 24;
        scale = peak;
        cells.forEach((c, i) => {
          const e = Math.sqrt(worth(c.p) / peak), x = c.d * s + 1, y = c.h * t + 1;
          put(i, 0, x, y, s - 2, t - 2, c.future ? 0 : e ? .16 + .84 * Math.min(1, e * 1.5) : .09);
          put(i, 1, x, y, s - 2, t - 2, Math.max(0, (e - .45) / .55) ** 1.4);
        });
      }
    }
    return out;
  }

  function colors() {
    const css = getComputedStyle(document.documentElement), read = n => css.getPropertyValue(n).trim();
    ink = {cache: read("--cache"), rest: read("--rest"), text: read("--text"), sub: read("--sub"), page: read("--bg"), font: "12px " + css.fontFamily};
  }
  function step(max) {
    const unit10 = 10 ** Math.floor(Math.log10(max / 2));
    return [5, 2.5, 2, 1].find(n => n * unit10 <= max / 2) * unit10;
  }
  function draw() {
    g.setTransform(D, 0, 0, D, 0, 0);
    g.clearRect(0, 0, W, H);
    const marks = [], room = H - 22, bars = view !== "rhythm", px = n => Math.round(n * D) / D;
    if (bars && snap && scale !== 1) {
      const s = step(scale);
      for (let v = s; v <= scale * 1.001; v += s) {
        const y = px(H - v / scale * room);
        g.globalAlpha = .16 * phase; g.fillStyle = ink.text; g.fillRect(0, y, W, 1 / D);
        marks.push([unit === "usd" ? "$" + number.format(v) : compact(v).replace(/\.0+(?= )/, ""), y - 5]);
      }
    }
    for (let k = 0; k < 2; k++) {
      g.fillStyle = k ? ink.rest : ink.cache;
      for (let i = 0; i < N; i++) {
        const o = i * SLOT + k * 5, alpha = cur[o + 4];
        if (alpha < .004) continue;
        const x = px(cur[o]), y = px(cur[o + 1]), X = px(cur[o] + cur[o + 2]), Y = px(cur[o + 1] + cur[o + 3]);
        if (Y <= y) continue;
        g.globalAlpha = alpha;
        g.fillRect(x, y, Math.max(1 / D, X - x), Y - y);
      }
    }
    if (snap && view === "day" && day > 0) {
      const s = W / 24;
      g.globalAlpha = .75 * phase; g.strokeStyle = ink.sub; g.lineWidth = 1.25; g.beginPath();
      for (let h = 0; h < 24; h++) {
        const y = H - worth(cells[(day - 1) * 24 + h].p) / scale * room - .6;
        g.lineTo(h * s, y); g.lineTo((h + 1) * s, y);
      }
      g.stroke();
    }
    /* Scale labels sit above the bars with a halo of the page colour. */
    g.globalAlpha = phase; g.font = ink.font; g.strokeStyle = ink.page; g.lineWidth = 5; g.lineJoin = "round"; g.fillStyle = ink.text;
    for (const [text, y] of marks) { g.strokeText(text, 0, y); g.fillText(text, 0, y); }
    g.globalAlpha = .35; g.fillStyle = ink.text;
    if (bars) g.fillRect(0, H - 1, W, 1);
    g.globalAlpha = 1;
    if (at >= 0) {
      const [x, y, w, h] = frame(at);
      g.strokeStyle = ink.text; g.lineWidth = 1.5; g.strokeRect(x - 2, y - 2, w + 4, h + 4);
    }
  }
  function frame(i) {
    const list = view === "month" ? Array.from({length: 24}, (_, h) => cells[i].d * 24 + h) : [i];
    let x = 1e9, y = 1e9, X = -1e9, Y = -1e9;
    for (const j of list) for (const k of [0, 1]) {
      const o = j * SLOT + k * 5;
      x = Math.min(x, to[o]); y = Math.min(y, to[o + 1]); X = Math.max(X, to[o] + to[o + 2]); Y = Math.max(Y, to[o + 1] + to[o + 3]);
    }
    return view !== "rhythm" && Y - y < 3 ? [x, H - 3, X - x, 3] : [x, y, X - x, Y - y];
  }
  function run(now) {
    let busy = false;
    phase = Math.min(1, (now - began) / span);
    for (let i = 0; i < N; i++) {
      const t = Math.min(1, Math.max(0, (now - began - delay(cells[i])) / span)), e = ease(t);
      if (t < 1) busy = true;
      for (let j = i * SLOT; j < (i + 1) * SLOT; j++) cur[j] = from[j] + (to[j] - from[j]) * e;
    }
    draw();
    raf = busy ? requestAnimationFrame(run) : 0;
  }
  function move(ms, wait = () => 0) {
    to.set(layout());
    cancelAnimationFrame(raf);
    raf = 0;
    if (!ms || calm.matches || document.hidden) { cur.set(to); phase = 1; draw(); return; }
    from.set(cur); span = ms; delay = wait; began = performance.now();
    raf = requestAnimationFrame(run);
  }

  /* Same clock time in the period before. The server cuts both periods at the same minute. */
  function change() {
    let now, before;
    const pick = side => {
      const all = snap.periods?.[view === "day" ? "1" : view === "week" ? "7" : "30"]?.[side] || {};
      return (model ? [all[model]] : Object.values(all)).filter(Boolean).reduce((s, p) => s + worth(p), 0);
    };
    if (view === "day" && day < DAYS - 1) {
      if (!day) return "";
      now = worth(total(cells.slice(day * 24, day * 24 + 24)));
      before = worth(total(cells.slice(day * 24 - 24, day * 24)));
    } else { now = pick(0); before = pick(1); }
    const name = view !== "day" ? view === "week" ? "上个 7 天" : "上个 30 天" : day === DAYS - 1 ? "昨天此刻" : "前一天";
    if (!before) return now ? name + "没有记录" : "";
    const r = (now - before) / before;
    if (Math.abs(r) < .005) return "与" + name + "持平";
    return r > 9 ? "是" + name + "的 " + Math.round(r + 1) + " 倍" : "比" + name + (r > 0 ? "多 " : "少 ") + whole.format(Math.abs(r));
  }
  function facts(p, list) {
    const priced = !model || snap.rows.find(r => r.model === model)?.low != null;
    const cost = priced && (worth(p, "usd") || !worth(p, "tokens")) ? money1(worth(p, "usd")) : "未定价";
    el("fact-other-name").textContent = unit === "usd" ? "用量" : "API 等值估价";
    el("fact-other").textContent = unit === "usd" ? compact(worth(p, "tokens")) + " tokens" : cost;
    const sum = worth(p);
    el("fact-cache-name").textContent = unit === "usd" ? "缓存占费用" : "缓存占用量";
    el("fact-cache").textContent = sum ? whole.format((unit === "usd" ? p[2] : p[0]) / sum) : "—";
    const hours = Array(24).fill(0);
    for (const c of list) hours[c.h] += worth(c.p);
    const best = hours.indexOf(Math.max(...hours));
    el("fact-peak").textContent = sum ? clock(best) + "–" + clock((best + 1) % 24) : "—";
    return cost;
  }
  function tell(jump) {
    const c = at >= 0 ? cells[at] : null;
    const list = c ? view === "month" ? cells.slice(c.d * 24, c.d * 24 + 24) : [c] : cells.filter(inRange);
    const p = total(list), range = cells.filter(inRange);
    const head = view === "day" ? dayName(day) : view === "week" ? "最近 7 天" : view === "month" ? "最近 30 天" : "30 天作息";
    const where = !c ? head : dayName(c.d) + (c.d < DAYS - 2 ? " " + weekday(c.d) : "") + (view === "month" ? "" : " " + clock(c.h));
    el("stage-title").textContent = where;
    const cost = facts(c ? p : total(range), range);
    roll(el("big"), worth(p), unit === "usd" ? n => { el("big-unit").textContent = ""; return cost === "未定价" ? cost : money1(n); } : split("big-unit"), jump || Boolean(c));
    el("big").title = number.format(p[0] + p[1]) + " tokens";
    let note = c ? (!list.some(x => x.logged) ? "没有记录" : unit === "usd" ? "缓存 " + money1(p[2]) + "，其余 " + money1(p[3]) :
      "缓存 " + compact(p[0]) + "，其余 " + compact(p[1])) : change() || (worth(p) ? "" : "还没有记录");
    if (unit === "usd" && p[4] && cost !== "未定价") note += (note ? "，" : "") + "另有 " + compact(p[4]) + " tokens 未定价";
    el("stage-note").textContent = note;
    hit.setAttribute("aria-valuetext", where + "，" + (unit === "usd" && cost === "未定价" ? cost : show(worth(p))) + "，" + note);
    if (c) hit.setAttribute("aria-valuenow", at);
  }

  function labels() {
    const add = (text, x, label, act) => {
      const n = document.createElement(act ? "button" : "span");
      n.textContent = text; n.style.left = x / W * 100 + "%";
      if (act) { n.type = "button"; n.setAttribute("aria-label", label); n.onclick = act; }
      return n;
    };
    const out = [];
    if (view === "day") for (let h = 0; h < 24; h += W < 520 ? 6 : 3) out.push(add(clock(h), (h + .5) * W / 24));
    else if (view === "week") for (let d = DAYS - 7; d < DAYS; d++) out.push(add(d === DAYS - 1 ? "今天" : weekday(d), (d - DAYS + 7.5) * W / 7, "展开" + dayName(d), () => open(d)));
    else for (let d = DAYS - 1; d >= 0; d -= W < 520 ? 7 : W < 900 ? 4 : 3) out.unshift(add(d === DAYS - 1 ? "今天" : dates[d].slice(5).replace("-", "/"), (d + .5) * W / DAYS, "展开" + dayName(d), () => open(d)));
    axis.replaceChildren(...out);
    axis.dataset.view = view;
    el("hours").hidden = view !== "rhythm";
    const ghost = el("ghost-key");
    ghost.hidden = view !== "day" || !day;
    ghost.lastChild.textContent = day === DAYS - 1 ? "昨天" : "前一天";
    el("stage-tip").hidden = view === "day";
  }

  /* Models for the visible range. Rows keep their element so they can slide to the new rank. */
  const rows = new Map();
  function ranking(animate) {
    const range = new Set(cells.filter(inRange).map(c => dates[c.d])), a = unit === "usd" ? 2 : 0;
    const list = snap.rows.map(r => {
      const p = [0, 0, 0, 0, 0];
      for (const [hour, v] of Object.entries(snap.modelSeries[r.model] || {})) if (range.has(hour.slice(0, 10))) v.forEach((n, i) => p[i] += n);
      return {name: r.model, p, value: worth(p)};
    }).filter(r => r.value > 0).sort((x, y) => y.value - x.value);
    const sum = list.reduce((s, r) => s + r.value, 0), peak = list[0]?.value || 1;
    const top = list.slice(0, 8), kept = list.find(r => r.name === model);
    if (kept && !top.includes(kept)) top[top.length - 1] = kept;
    const box = el("who-list"), old = new Map([...rows].map(([n, r]) => [n, r.getBoundingClientRect().top]));
    for (const [n, r] of rows) if (!top.some(x => x.name === n)) { r.remove(); rows.delete(n); }
    top.forEach((r, i) => {
      let li = rows.get(r.name);
      if (!li) {
        li = part("li", "");
        const b = part("button", "who"), bar = part("span", "bar");
        b.type = "button";
        bar.append(part("i", ""), part("i", ""));
        b.append(part("b", "", r.name), bar, part("span", "val"), part("span", "pct"));
        b.onclick = () => choose(model === r.name ? "" : r.name);
        li.append(b);
        rows.set(r.name, li);
      }
      if (box.children[i] !== li) box.insertBefore(li, box.children[i] || null);
      const b = li.firstChild, [c, o] = b.children[1].children;
      b.setAttribute("aria-pressed", String(r.name === model));
      b.title = "缓存 " + (unit === "usd" ? money1(r.p[2]) : number.format(r.p[0])) + "，其余 " + (unit === "usd" ? money1(r.p[3]) : number.format(r.p[1])) + "。点一下只看它。";
      roll(b.children[2], r.value, unit === "usd" ? money1 : compact);
      b.children[3].textContent = r.value / sum < .005 ? "<1%" : whole.format(r.value / sum);
      requestAnimationFrame(() => { c.style.width = r.p[a] / peak * 100 + "%"; o.style.width = r.p[a + 1] / peak * 100 + "%"; });
    });
    box.classList.toggle("filtered", Boolean(model));
    el("who-empty").hidden = top.length > 0;
    el("who-more").textContent = list.length > top.length ? "全部 " + list.length + " 个模型" : "模型明细";
    el("who-more").href = "/models?" + new URLSearchParams({...(view === "day" ? {date: dates[day]} : {}), sort: unit === "usd" ? "low" : "total"});
    if (animate && !calm.matches) for (const [n, r] of rows) {
      const was = old.get(n), now = r.getBoundingClientRect().top;
      if (was == null) r.animate([{opacity: 0}, {opacity: 1}], {duration: 400});
      else if (was !== now) r.animate([{transform: "translateY(" + (was - now) + "px)"}, {transform: "none"}], {duration: 600, easing: "cubic-bezier(.2,.8,.2,1)"});
    }
  }

  function controls() {
    for (const b of document.querySelectorAll("[data-view]")) b.setAttribute("aria-pressed", String(b.dataset.view === view && (view !== "day" || day === DAYS - 1)));
    for (const b of document.querySelectorAll("[data-unit]")) b.setAttribute("aria-pressed", String(b.dataset.unit === unit));
    slideMarks();
    el("stage-back").hidden = view !== "day" || day === DAYS - 1;
    el("prev-day").hidden = el("next-day").hidden = view !== "day";
    el("prev-day").disabled = day === 0;
    el("next-day").disabled = day === DAYS - 1;
    el("only").hidden = !model;
    el("only-name").textContent = model;
    el("only-trend").href = "/trends?" + new URLSearchParams({model, range: view === "day" ? "today" : view === "week" ? "7" : "30"});
    saveParams({view: view === "day" ? "" : view, date: view === "day" && day < DAYS - 1 ? dates[day] : "", unit: unit === "usd" ? unit : "", model});
  }
  function refresh(ms, wait) { at = -1; controls(); labels(); move(ms, wait); tell(); ranking(true); }
  const order = {day: c => c.d === day ? c.h * 12 : 0, week: c => Math.max(0, c.d - first()) * 30 + c.h * 5, month: c => c.d * 9 + c.h * 7, rhythm: c => c.d * 10 + c.h * 11};
  function go(next) {
    if (!snap) { view = next; return; }
    if (next === "day") day = DAYS - 1; else back = next;
    view = next;
    refresh(760, order[view]);
  }
  function open(d) { if (view !== "day") back = view; day = d; view = "day"; refresh(760, order.day); }
  function choose(name) { model = name; build(); refresh(620, order[view]); }

  for (const b of document.querySelectorAll("[data-view]")) b.onclick = () => go(b.dataset.view);
  for (const b of document.querySelectorAll("[data-unit]")) b.onclick = () => { unit = b.dataset.unit; if (snap) refresh(620, order[view]); else slideMarks(); };
  el("stage-back").onclick = () => { go(back); hit.focus({preventScroll: true}); };
  el("prev-day").onclick = () => open(Math.max(0, day - 1));
  el("next-day").onclick = () => open(Math.min(DAYS - 1, day + 1));
  el("only-clear").onclick = () => choose("");

  function locate(e) {
    const r = hit.getBoundingClientRect(), x = Math.min(.9999, Math.max(0, (e.clientX - r.left) / r.width)), y = Math.min(.9999, Math.max(0, (e.clientY - r.top) / r.height));
    let i = view === "day" ? day * 24 + Math.floor(x * 24) : view === "week" ? first() * 24 + Math.floor(x * 168) :
      Math.floor(x * DAYS) * 24 + (view === "rhythm" ? Math.floor(y * 24) : 0);
    return cells[i]?.future && view !== "month" ? -1 : i;
  }
  function point(i) { if (i === at || !snap) return; at = i; if (!raf) draw(); tell(true); }
  hit.addEventListener("pointermove", e => point(locate(e)));
  hit.addEventListener("pointerdown", e => point(locate(e)));
  hit.addEventListener("pointerleave", () => point(-1));
  hit.addEventListener("blur", () => point(-1));
  hit.addEventListener("click", e => { const i = locate(e); if (snap && view !== "day" && i >= 0 && e.pointerType !== "touch") open(cells[i].d); });
  hit.addEventListener("keydown", e => {
    if (!snap) return;
    const stepBy = view === "month" ? 24 : view === "rhythm" && e.key.match(/Left|Right/) ? 24 : 1;
    const low = view === "day" ? day * 24 : first() * 24, high = view === "day" ? day * 24 + 23 : N - 1;
    const sign = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1}[e.key];
    if (sign) {
      let i = at < 0 ? (sign > 0 ? low : view === "month" ? (DAYS - 1) * 24 : high) : at + sign * stepBy;
      i = Math.min(high, Math.max(low, i));
      while (view !== "month" && cells[i].future) i--;
      point(i);
    } else if (e.key === "Enter" && at >= 0 && view !== "day") open(cells[at].d);
    else if (e.key === "Escape") { if (at >= 0) point(-1); else if (!el("stage-back").hidden) go(back); else return; }
    else return;
    e.preventDefault();
  });

  function size() {
    D = Math.min(3, devicePixelRatio || 1);
    W = plot.clientWidth; H = plot.clientHeight;
    canvas.width = Math.round(W * D); canvas.height = Math.round(H * D);
    if (snap) { labels(); move(0); }
  }
  new ResizeObserver(size).observe(plot);
  new MutationObserver(() => { colors(); draw(); }).observe(document.documentElement, {attributeFilter: ["data-theme"]});
  colors();

  function lifetime() {
    roll(el("total"), snap.total, split("total-unit"));
    el("total").title = number.format(snap.total) + " tokens";
    el("cost").textContent = snap.covered ? money(snap.low, snap.high) : "—";
    const seen = snap.rows.filter(r => r.hasData !== false).length;
    el("excluded").textContent = seen + " 个模型，" + Object.keys(snap.clients).length + " 个来源";
    el("covered").textContent = snap.coverage == null ? "暂无可估价用量" : "估价覆盖 " + pct.format(snap.coverage) + " 的用量" +
      (snap.undetailed ? "，" + compact(snap.undetailed) + " tokens 无明细" : "");
    for (const [id, a, b, f] of [["split-use", snap.read, snap.other, compact], ["split-cost", snap.readCost, snap.otherCost, money1]]) {
      const box = el(id), s = a + b, [bar, text] = box.children;
      bar.firstElementChild.style.flexGrow = s ? a / s : 0;
      bar.lastElementChild.style.flexGrow = s ? b / s : 0;
      text.textContent = s ? "缓存 " + f(a) + "（" + whole.format(a / s) + "），其余 " + f(b) : "暂无";
    }
    renderClientMix(Object.entries(snap.clients).sort(([, a], [, b]) => b.read + b.other - a.read - a.other), snap.total);
  }

  return {update(data) {
    const fresh = !snap, newDay = snap && snap.stamp.slice(0, 10) !== data.stamp.slice(0, 10);
    const keep = !newDay && at;
    snap = data;
    build();
    if (!W) size();
    if (fresh) {
      to.set(layout());
      cur.set(to);
      if (view !== "rhythm") for (let i = 0; i < N; i++) for (const k of [0, 5]) { cur[i * SLOT + k + 1] = H; cur[i * SLOT + k + 3] = 0; }
      else for (let i = 0; i < N * SLOT; i += 5) cur[i + 4] = 0;
      refresh(900, order[view]);
    } else {
      controls(); labels(); move(700); ranking(true);
      at = keep >= 0 ? keep : -1;
      tell();
    }
    lifetime();
  }};
})();
