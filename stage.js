"use strict";
/* Home page. One timeline of hours. Every hour with usage owns two rectangles (cache reads and the rest).
   Zooming, moving and switching views only change where they go, so the same hours travel between views. */
const homeStage = (() => {
  const SLOT = 10, TOP = 26;
  const canvas = el("plot"), plot = canvas.parentElement, hit = el("hit"), axis = el("axis"), g = canvas.getContext("2d");
  const mapCanvas = el("map"), m = mapCanvas.getContext("2d"), brush = el("brush"), tip = el("tip"), pick = el("pick");
  const query = params();
  let rhythm = query.get("view") === "rhythm", unit = query.get("unit") === "usd" ? "usd" : "tokens";
  let dim = DIMS[query.get("by")] != null ? query.get("by") : "model";
  const filter = {model: query.get("model"), project: query.get("project"), client: query.get("client")};
  let snap = null, range = null, trail = [], at = -1;
  let cells = [], bins = [], binOf = new Map(), ghost = [], glow = new Float32Array(0), dates = [], scale = 1, grain = "hour";
  let W = 0, H = 0, D = 1, MW = 0, ink = {}, raf = 0, began = 0, span = 1, phase = 1, delay = () => 0, dim01 = 0;
  let cur = new Float32Array(0), from = cur, to = cur;

  const money1 = n => money(n);
  const show = n => unit === "usd" ? money1(n) : compact(n) + " tokens";
  const worth = (p, u = unit) => useOf(p, u);
  const days = () => range.to - range.from + 1;
  const future = h => h > snap.today * 24 + snap.hour;
  const active = () => Object.values(filter).some(v => v != null);
  const inside = c => c.h >= range.from * 24 && c.h < range.to * 24 + 24;

  /* Keep the position of every hour that is already on screen. */
  function build() {
    const values = active() ? hourly(snap, filter) : null, old = new Map(cells.map((c, i) => [c.h, i]));
    const next = [], last = cur;
    for (const f of snap.facts) {
      let c = next[next.length - 1];
      if (!c || c.h !== f.h) next.push(c = {h: f.h, d: Math.floor(f.h / 24), p: [0, 0, 0, 0, 0]});
      if (!values) addUp(c.p, f.v);
    }
    if (values) for (const c of next) c.p = values.get(c.h) || c.p;
    cells = next;
    cur = new Float32Array(cells.length * SLOT);
    cells.forEach((c, i) => { const j = old.get(c.h); if (j != null) cur.set(last.subarray(j * SLOT, j * SLOT + SLOT), i * SLOT); else c.fresh = true; });
    dates = Array(snap.today - start() + 1).fill(0);
    for (const c of cells) if (c.d >= start()) dates[c.d - start()] += worth(c.p);
  }
  const start = () => Math.min(snap.first, snap.today - 29);

  function layout() {
    const out = new Float32Array(cells.length * SLOT), a = unit === "usd" ? 2 : 0, room = H - TOP, n = days(), first = range.from, wide = W / n;
    const put = (i, k, x, y, w, h, o) => { const j = i * SLOT + k * 5; out[j] = x; out[j + 1] = y; out[j + 2] = w; out[j + 3] = h; out[j + 4] = o; };
    ghost = []; binOf = new Map();
    if (rhythm) {
      const t = H / 24, gap = wide > 7 ? 1 : 0;
      grain = "hour";
      bins = slices(range.from, range.to, "hour").map(([s, e]) => ({s, e, x: (Math.floor(s / 24) - first) * wide + gap, y: s % 24 * t + 1, w: wide - 2 * gap, h: t - 2, p: [0, 0, 0, 0, 0]}));
      const seen = cells.filter(inside), peak = Math.max(...seen.map(c => worth(c.p)), 0) || 1;
      scale = peak;
      cells.forEach((c, i) => {
        const e = Math.sqrt(worth(c.p) / peak), x = (c.d - first) * wide + gap, y = c.h % 24 * t + 1;
        if (inside(c)) { const b = c.h - first * 24; bins[b].p = c.p; binOf.set(c.h, b); }
        put(i, 0, x, y, wide - 2 * gap, t - 2, e ? .16 + .84 * Math.min(1, e * 1.5) : 0);
        put(i, 1, x, y, wide - 2 * gap, t - 2, Math.max(0, (e - .45) / .55) ** 1.4);
      });
      return out;
    }
    grain = n <= 14 && wide / 24 >= 2 ? "hour" : n <= 14 || wide >= 7 ? "day" : n <= 750 ? "week" : "month";
    bins = slices(range.from, range.to, grain).map(([s, e]) => {
      const slot = (e - s) / 24 * wide, w = Math.max(1, grain === "hour" ? Math.min(slot * .74, 46) : Math.min(slot * .74, 90));
      return {s, e, w, x: (s / 24 - first) * wide + (slot - w) / 2, p: [0, 0, 0, 0, 0]};
    });
    const size = grain === "hour" ? 1 : 24, find = new Map();
    bins.forEach((b, i) => { for (let h = b.s; h < b.e; h += size) find.set(h, i); });
    const bin = c => find.get(size === 1 ? c.h : c.d * 24);
    for (const c of cells) { const i = bin(c); if (i != null) { addUp(bins[i].p, c.p); binOf.set(c.h, i); } }
    /* The period before, as an outline behind the bars. */
    if (n === 1 || grain === "day") {
      const line = bins.map(() => 0);
      for (const c of cells) { const i = find.get(size === 1 ? c.h + n * 24 : (c.d + n) * 24); if (i != null) line[i] += worth(c.p); }
      if (line.some(v => v)) ghost = line;
    }
    scale = Math.max(...bins.map(b => worth(b.p)), 0) || 1;
    /* A much larger period before must not flatten the bars. Its outline may leave the picture, except for a single day. */
    scale = Math.max(scale, Math.min(n === 1 ? Infinity : scale * 1.6, Math.max(...ghost, 0)));
    const low = bins.map(() => H), high = bins.map(b => H - b.p[a] / scale * room);
    cells.forEach((c, i) => {
      const b = bin(c), u = c.p[a] / scale * room, v = c.p[a + 1] / scale * room;
      if (b == null) {
        const slot = wide / (grain === "hour" ? 24 : 1), x = (grain === "hour" ? c.h / 24 : c.d) * wide - first * wide;
        put(i, 0, x, H - u, Math.max(1, slot * .74), u, 1); put(i, 1, x, H - u - v, Math.max(1, slot * .74), v, 1);
        return;
      }
      const {x, w} = bins[b];
      low[b] -= u; high[b] -= v;
      put(i, 0, x, low[b], w, u, 1); put(i, 1, x, high[b], w, v, 1);
    });
    return out;
  }

  function colors() {
    const css = getComputedStyle(document.documentElement), read = n => css.getPropertyValue(n).trim();
    ink = {cache: read("--cache"), rest: read("--rest"), text: read("--text"), sub: read("--sub"), page: read("--bg"), font: "12px " + css.fontFamily};
  }
  function step(max) {
    const size = 10 ** Math.floor(Math.log10(max / 2));
    return [5, 2.5, 2, 1].find(n => n * size <= max / 2) * size;
  }
  const px = n => Math.round(n * D) / D;
  function draw() {
    g.setTransform(D, 0, 0, D, 0, 0);
    g.clearRect(0, 0, W, H);
    if (!snap) return;
    const marks = [], room = H - TOP;
    if (rhythm) {
      g.fillStyle = ink.text;
      g.globalAlpha = .06 * phase;
      for (const b of bins) if (!future(b.s)) g.fillRect(px(b.x), px(b.y), Math.max(1, px(b.w)), px(b.h));
    } else if (scale !== 1) {
      const s = step(scale);
      for (let v = s; v <= scale * 1.001; v += s) {
        const y = px(H - v / scale * room);
        g.globalAlpha = .14 * phase; g.fillStyle = ink.text; g.fillRect(0, y, W, 1 / D);
        marks.push([unit === "usd" ? "$" + number.format(v) : compact(v).replace(/\.0+(?= )/, ""), y - 5]);
      }
    }
    const list = cells.map(c => { const b = binOf.get(c.h); return dim01 && b != null ? 1 - .62 * dim01 * (1 - glow[b]) : 1; });
    for (let k = 0; k < 2; k++) {
      g.fillStyle = k ? ink.rest : ink.cache;
      for (let i = 0; i < cells.length; i++) {
        const o = i * SLOT + k * 5, alpha = cur[o + 4] * list[i];
        if (alpha < .004 || cur[o] > W || cur[o] + cur[o + 2] < 0) continue;
        const x = px(cur[o]), y = px(cur[o + 1]), X = px(cur[o] + cur[o + 2]), Y = px(cur[o + 1] + cur[o + 3]);
        if (Y <= y) continue;
        g.globalAlpha = alpha;
        g.fillRect(x, y, Math.max(1 / D, X - x), Y - y);
      }
    }
    if (ghost.length && !rhythm) {
      const slot = W / bins.length;
      g.globalAlpha = .7 * phase; g.strokeStyle = ink.sub; g.lineWidth = 1.25; g.lineJoin = "round"; g.beginPath();
      ghost.forEach((v, i) => { const y = H - v / scale * room - .6; g.lineTo(i * slot, y); g.lineTo((i + 1) * slot, y); });
      g.stroke();
    }
    /* Scale labels sit above the bars with a halo of the page colour. */
    g.globalAlpha = phase; g.font = ink.font; g.strokeStyle = ink.page; g.lineWidth = 5; g.lineJoin = "round"; g.fillStyle = ink.text;
    for (const [text, y] of marks) { g.strokeText(text, 0, y); g.fillText(text, 0, y); }
    g.globalAlpha = .35; g.fillStyle = ink.text;
    if (!rhythm) g.fillRect(0, H - 1, W, 1);
    g.globalAlpha = 1;
  }
  function run(now) {
    let busy = false;
    if (phase < 1 || span) {
      phase = Math.min(1, Math.max(0, (now - began) / (span || 1)));
      for (let i = 0; i < cells.length; i++) {
        const t = Math.min(1, Math.max(0, (now - began - delay(cells[i])) / (span || 1))), e = ease(t);
        if (t < 1) busy = true;
        for (let j = i * SLOT; j < (i + 1) * SLOT; j++) cur[j] = from[j] + (to[j] - from[j]) * e;
      }
      if (!busy && phase === 1) span = 0;
    }
    const goal = at >= 0 ? 1 : 0;
    dim01 += (goal - dim01) * .22;
    if (Math.abs(goal - dim01) < .01) dim01 = goal; else busy = true;
    for (let b = 0; b < glow.length; b++) {
      const want = b === at ? 1 : 0;
      if (glow[b] === want) continue;
      glow[b] += (want - glow[b]) * .3;
      if (Math.abs(want - glow[b]) < .02) glow[b] = want; else busy = true;
    }
    draw();
    raf = busy || phase < 1 ? requestAnimationFrame(run) : 0;
  }
  const wake = () => { if (!raf) raf = requestAnimationFrame(run); };
  function move(ms, wait = () => 0) {
    to = layout();
    glow = new Float32Array(bins.length);
    cells.forEach((c, i) => {
      if (!c.fresh) return;
      c.fresh = false;
      for (const k of [0, 5]) { const o = i * SLOT + k; cur.set([to[o], rhythm ? to[o + 1] : H, to[o + 2], rhythm ? to[o + 3] : 0, rhythm ? 0 : to[o + 4]], o); }
    });
    cancelAnimationFrame(raf);
    raf = 0;
    if (!ms || calm.matches || document.hidden) { cur.set(to); phase = 1; span = 0; draw(); return; }
    from = cur.slice(); span = ms; delay = wait; began = performance.now(); phase = 0;
    raf = requestAnimationFrame(run);
  }

  /* Words above the chart */
  function change() {
    const dimension = filter.project != null || filter.client != null ? "project" : "model";
    const {now, before} = versus(snap, range.from, range.to, dimension, filter);
    const a = worth(sumOf(now.values())), b = worth(sumOf(before.values())), n = days(), open = range.to === snap.today;
    const name = n === 1 ? open ? t("昨天此刻") : t("前一天") : t("之前 {0} 天", n);
    if (!b) return a && range.from > snap.first ? t("{0}没有记录", name) : "";
    const r = (a - b) / b;
    if (Math.abs(r) < .005) return t("与{0}持平", name);
    return r > 9 ? t("是{0}的 {1} 倍", name, Math.round(r + 1)) : t(r > 0 ? "比{0}多 {1}" : "比{0}少 {1}", name, whole.format(Math.abs(r)));
  }
  const unpricedModel = () => filter.model != null && snap.rows.find(r => r.model === filter.model)?.low == null;
  const costText = p => unpricedModel() || (!worth(p, "usd") && worth(p, "tokens")) ? t("未定价") : money1(worth(p, "usd"));
  function tell(jump) {
    const list = cells.filter(inside), p = sumOf(list.map(c => c.p)), sum = worth(p);
    el("stage-title").textContent = range.from === range.to && !range.key ? longDay(range.from) + " " + weekName(range.from) : timeRange.label(range);
    const text = unit === "usd" ? costText(p) : compact(p[0] + p[1]), [digits, size = ""] = unit === "usd" ? [text] : text.split(" ");
    odometer(el("big"), digits);
    el("big").classList.toggle("words", text === t("未定价"));
    el("big-unit").textContent = unit === "usd" ? "" : (size && size + " ") + "tokens";
    el("big").title = number.format(p[0] + p[1]) + " tokens";
    const notes = [change() || (sum ? "" : t("没有记录"))];
    if (unit === "usd" && p[4] && text !== t("未定价")) notes.push(t("另有 {0} tokens 未定价", compact(p[4])));
    el("stage-note").textContent = notes.filter(Boolean).join(t("，"));
    el("fact-other-name").textContent = unit === "usd" ? t("用量") : t("API 等值估价");
    el("fact-other").textContent = unit === "usd" ? compact(worth(p, "tokens")) + " tokens" : costText(p);
    el("fact-cache-name").textContent = unit === "usd" ? t("缓存占费用") : t("缓存占用量");
    el("fact-cache").textContent = sum ? whole.format((unit === "usd" ? p[2] : p[0]) / sum) : "—";
    const hours = Array(24).fill(0);
    for (const c of list) hours[c.h % 24] += worth(c.p);
    const best = hours.indexOf(Math.max(...hours));
    el("fact-peak").textContent = sum ? clock(best) + "–" + clock((best + 1) % 24) : "—";
  }

  /* Card beside the bar under the pointer */
  function point(i) {
    if (!snap || i === at) return;
    at = i;
    wake();
    const b = bins[i];
    tip.classList.toggle("on", Boolean(b));
    if (!b) { hit.removeAttribute("aria-valuetext"); return; }
    const total = worth(b.p), head = part("p", "tip-when", grain === "hour" ? longDay(Math.floor(b.s / 24)) + " " + weekName(Math.floor(b.s / 24)) + " " + clock(b.s % 24) : sliceName([b.s, b.e]));
    const rows = [...gather(snap, b.s, b.e, dim, filter)].filter(([name]) => filter[dim] == null || name === filter[dim])
      .map(([name, p]) => [labelOf(dim, name), worth(p)]).filter(([, v]) => v > 0).sort((x, y) => y[1] - x[1]);
    const list = part("ul", "");
    for (const [name, v] of rows.slice(0, 4)) { const li = part("li", ""); li.append(part("span", "", name), part("b", "", unit === "usd" ? money1(v) : compact(v))); list.append(li); }
    if (rows.length > 4) list.append(part("li", "more", t("还有 {0} 项", rows.length - 4)));
    const bar = part("div", "tip-bar"), x = part("i", ""), y = part("i", ""), a = unit === "usd" ? 2 : 0;
    x.style.flexGrow = total ? b.p[a] / total : 0; y.style.flexGrow = total ? b.p[a + 1] / total : 0; bar.append(x, y);
    const value = total ? unit === "usd" ? costText(b.p) : compact(total) + " tokens" : b.p[0] + b.p[1] ? t("未定价") : t("没有记录");
    tip.replaceChildren(head, part("p", "tip-sum", value), ...(total ? [bar, list] : []));
    const w = tip.offsetWidth, h = tip.offsetHeight, mid = b.x + b.w / 2;
    const left = mid + 18 + w + b.w / 2 < W ? mid + b.w / 2 + 14 : Math.max(0, mid - b.w / 2 - 14 - w);
    const top = rhythm ? Math.min(Math.max(0, b.y - h / 2), H - h) : Math.max(-12, Math.min(H - h - 8, H - total / scale * (H - TOP) - 12));
    tip.style.transform = "translate(" + Math.round(left) + "px," + Math.round(top) + "px)";
    hit.setAttribute("aria-valuetext", head.textContent + t("，") + value);
    hit.setAttribute("aria-valuenow", i);
  }

  function labels() {
    const out = [], n = days(), wide = W / n;
    const add = (text, x, d) => {
      const node = part(d != null ? "button" : "span", "", text);
      node.style.left = x / W * 100 + "%";
      if (d != null) { node.type = "button"; node.setAttribute("aria-label", t("展开 {0}", fullDay(d))); node.onclick = () => zoom(d, d); }
      out.push(node);
    };
    if (n === 1 && !rhythm) for (let h = 0; h < 24; h += W < 520 ? 6 : 3) add(clock(h), (h + .5) * W / 24);
    else if (grain === "month" || grain === "week") {
      const months = slices(range.from, range.to, "month"), every = Math.ceil(64 / (W / months.length));
      months.forEach(([a, b], i) => { if (i % every === 0 && (b - a) / 24 * wide > 30) add(dayText(a / 24).slice(5, 7) === "01" || !i ? dayText(a / 24).slice(0, 7).replace("-", "/") : shortMonth(a / 24), ((a + b) / 48 - range.from) * wide); });
    } else {
      const every = Math.max(1, Math.ceil((n <= 7 ? 44 : 50) / wide));
      for (let d = range.to; d >= range.from; d -= every) add(d === snap.today ? t("今天") : n <= 7 ? weekName(d) : tinyDay(d), (d - range.from + .5) * wide, n > 1 ? d : null);
    }
    axis.replaceChildren(...out.map(node => node));
    el("hours").hidden = !rhythm;
    el("ghost-key").hidden = rhythm || !ghost.length;
    el("ghost-key").lastChild.textContent = n === 1 ? range.to === snap.today ? t("昨天") : t("前一天") : t("之前 {0} 天", n);
    hit.setAttribute("aria-valuemax", Math.max(0, bins.length - 1));
  }

  /* Where it went. Rows keep their element so they can slide to the new rank. */
  const rows = new Map();
  let shownDim = "";
  function ranking(animate) {
    const a = unit === "usd" ? 2 : 0;
    const list = [...gather(snap, range.from * 24, range.to * 24 + 24, dim, filter)].map(([name, p]) => ({name, p, value: worth(p)})).filter(r => r.value > 0).sort((x, y) => y.value - x.value);
    const sum = list.reduce((s, r) => s + r.value, 0), peak = list[0]?.value || 1;
    const top = list.slice(0, 8), kept = list.find(r => r.name === filter[dim]);
    if (kept && !top.includes(kept)) top[top.length - 1] = kept;
    const box = el("who-list");
    if (shownDim !== dim) { rows.clear(); box.replaceChildren(); shownDim = dim; }
    const old = new Map([...rows].map(([n, r]) => [n, r.getBoundingClientRect().top]));
    for (const [n, r] of rows) if (!top.some(x => x.name === n)) { r.remove(); rows.delete(n); }
    top.forEach((r, i) => {
      let li = rows.get(r.name);
      if (!li) {
        li = part("li", "");
        const b = part("button", "who"), bar = part("span", "bar");
        b.type = "button";
        bar.append(part("i", ""), part("i", ""));
        b.append(part("b", "", labelOf(dim, r.name)), bar, part("span", "val"), part("span", "pct"));
        const own = dim;
        b.onclick = () => choose(own, filter[own] === r.name ? null : r.name);
        li.append(b);
        rows.set(r.name, li);
      }
      if (box.children[i] !== li) box.insertBefore(li, box.children[i] || null);
      const b = li.firstChild, [c, o] = b.children[1].children;
      b.setAttribute("aria-pressed", String(r.name === filter[dim]));
      b.title = (dim === "project" && r.name ? r.name + "\n" : "") + t("缓存 {0}，其余 {1}。点一下只看它。", unit === "usd" ? money1(r.p[2]) : number.format(r.p[0]), unit === "usd" ? money1(r.p[3]) : number.format(r.p[1]));
      roll(b.children[2], r.value, unit === "usd" ? money1 : compact);
      b.children[3].textContent = r.value / sum < .005 ? "<1%" : whole.format(r.value / sum);
      requestAnimationFrame(() => { c.style.width = r.p[a] / peak * 100 + "%"; o.style.width = r.p[a + 1] / peak * 100 + "%"; });
    });
    box.classList.toggle("filtered", filter[dim] != null);
    el("who-empty").hidden = top.length > 0;
    const more = el("who-more"), page = {model: ["/models", "全部 {0} 个模型"], project: ["/projects", "全部 {0} 个项目"], client: ["/sources", "数据来源"]}[dim];
    more.textContent = t(page[1], list.length); more.href = page[0];
    if (animate && !calm.matches) for (const [n, r] of rows) {
      const was = old.get(n), now = r.getBoundingClientRect().top;
      if (was == null) r.animate([{opacity: 0, transform: "translateY(10px)"}, {opacity: 1, transform: "none"}], {duration: 420, delay: 30 * [...box.children].indexOf(r), fill: "backwards", easing: "cubic-bezier(.2,.8,.2,1)"});
      else if (was !== now) r.animate([{transform: "translateY(" + (was - now) + "px)"}, {transform: "none"}], {duration: 600, easing: "cubic-bezier(.2,.8,.2,1)"});
    }
  }

  /* Overview of the whole history with a window that can be dragged and resized */
  function overview() {
    const n = dates.length, s = MW / n, h = mapCanvas.clientHeight, peak = Math.max(...dates, 0) || 1;
    m.setTransform(D, 0, 0, D, 0, 0); m.clearRect(0, 0, MW, h);
    m.fillStyle = ink.rest;
    dates.forEach((v, i) => { if (!v) return; const y = Math.max(1.5, Math.sqrt(v / peak) * (h - 6)); m.globalAlpha = .85; m.fillRect(px(i * s + s * .14), px(h - y), Math.max(1 / D, px(s * .72)), px(y)); });
    m.globalAlpha = .3; m.fillStyle = ink.text; m.fillRect(0, h - 1, MW, 1);
    const left = Math.max(0, range.from - start()) / n, right = (range.to - start() + 1) / n;
    brush.style.left = left * 100 + "%"; brush.style.width = Math.max(0, right - left) * 100 + "%";
    const [a, b] = brush.querySelectorAll("button");
    for (const [node, d] of [[a, range.from], [b, range.to]]) {
      node.setAttribute("aria-valuemin", start()); node.setAttribute("aria-valuemax", snap.today); node.setAttribute("aria-valuenow", d); node.setAttribute("aria-valuetext", fullDay(d));
    }
    el("map-from").textContent = fullDay(start());
  }

  function controls() {
    for (const b of document.querySelectorAll("[data-unit]")) b.setAttribute("aria-pressed", String(b.dataset.unit === unit));
    for (const b of document.querySelectorAll("[data-dim]")) b.setAttribute("aria-pressed", String(b.dataset.dim === dim));
    for (const b of document.querySelectorAll("[data-mode-view]")) b.setAttribute("aria-pressed", String((b.dataset.modeView === "rhythm") === rhythm));
    slideMarks();
    el("stage-back").hidden = !trail.length;
    el("next-day").disabled = range.to >= snap.today;
    const only = el("only"), chips = Object.keys(DIMS).filter(d => filter[d] != null).map(d => {
      const b = part("button", "chip", labelOf(d, filter[d])); b.type = "button"; b.title = filter[d];
      b.setAttribute("aria-label", t("取消筛选 {0}", labelOf(d, filter[d]))); b.onclick = () => choose(d, null);
      return b;
    });
    only.hidden = !chips.length;
    if (chips.length) {
      const link = siteLink("/trends", Object.fromEntries(Object.keys(DIMS).filter(d => filter[d] != null).slice(0, 1).map(d => [d, filter[d]])), t("看趋势"));
      only.replaceChildren(part("span", "", t("只看")), ...chips, link);
    }
    saveParams({view: rhythm ? "rhythm" : "", unit: unit === "usd" ? unit : "", by: dim === "model" ? "" : dim, ...filter});
  }
  let late = 0;
  function refresh(ms, wait, soft) {
    point(-1);
    move(ms, wait); labels(); overview(); controls();
    clearTimeout(late);
    if (soft) { el("stage-title").textContent = timeRange.label(range); late = setTimeout(() => { tell(); ranking(true); }, 90); }
    else { tell(); ranking(true); }
  }
  const wave = () => rhythm ? c => Math.max(0, Math.min(days(), c.d - range.from)) / days() * 280 + c.h % 24 * 8 : c => Math.max(0, Math.min(1, (c.h / 24 - range.from) / days())) * 260;

  function zoom(a, b, how = {}) { timeRange.set({key: "", from: a, to: b}, how); }
  timeRange.onChange((next, how) => {
    if (!snap) return;
    const before = range;
    range = next;
    if (how.back) trail.pop();
    else if (!how.live && before && (before.from !== next.from || before.to !== next.to) && trail[trail.length - 1] !== before) trail = [...trail.slice(-19), before];
    if (rhythm && days() < 2) rhythm = false;
    if (how.live) refresh(240, undefined, true); else refresh(820, wave());
  });
  function choose(d, name) { filter[d] = name; build(); refresh(640, wave()); }

  for (const b of document.querySelectorAll("[data-mode-view]")) b.onclick = () => {
    rhythm = b.dataset.modeView === "rhythm";
    if (rhythm && days() < 7) { timeRange.set({key: "30"}); return; }
    refresh(820, wave());
  };
  for (const b of document.querySelectorAll("[data-unit]")) b.onclick = () => { unit = b.dataset.unit; if (snap) { build(); refresh(640, wave()); } else slideMarks(); };
  for (const b of document.querySelectorAll("[data-dim]")) b.onclick = () => { dim = b.dataset.dim; if (snap) { controls(); ranking(true); } };
  el("stage-back").onclick = () => { const last = trail[trail.length - 1]; if (last) timeRange.set(last.key ? {key: last.key} : last, {back: true}); hit.focus({preventScroll: true}); };
  const shift = n => zoom(range.from + n, range.to + n);
  el("prev-day").onclick = () => shift(-days());
  el("next-day").onclick = () => shift(Math.min(days(), snap.today - range.to));

  /* Pointer: hover reads, click opens a day, drag selects days */
  const place = e => { const r = hit.getBoundingClientRect(); return [Math.min(.9999, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(.9999, Math.max(0, (e.clientY - r.top) / r.height))]; };
  function locate(e) {
    const [x, y] = place(e);
    if (rhythm) { const i = Math.floor(x * days()) * 24 + Math.floor(y * 24); return bins[i] && !future(bins[i].s) ? i : -1; }
    const h = (range.from + x * days()) * 24, i = bins.findIndex(b => h >= b.s && h < b.e);
    return i >= 0 && !future(bins[i].s) ? i : -1;
  }
  let drag = null;
  const dayAt = e => range.from + Math.floor(place(e)[0] * days());
  hit.addEventListener("pointerdown", e => {
    if (!snap || e.button || e.pointerType === "touch") return;
    drag = {x: e.clientX, d: dayAt(e), on: false, id: e.pointerId};
    point(locate(e));
  });
  hit.addEventListener("pointermove", e => {
    if (!snap || e.pointerType === "touch") return;
    if (drag && !drag.on && days() > 1 && Math.abs(e.clientX - drag.x) > 6) { drag.on = true; hit.setPointerCapture(drag.id); point(-1); pick.hidden = false; }
    if (!drag?.on) { point(locate(e)); return; }
    select(dayAt(e));
  });
  function select(d) {
    const a = Math.min(d, drag.d), b = Math.max(d, drag.d);
    drag.range = [a, b];
    pick.style.left = (a - range.from) / days() * 100 + "%"; pick.style.width = (b - a + 1) / days() * 100 + "%";
    pick.textContent = a === b ? longDay(a) : longDay(a) + " – " + longDay(b);
  }
  const open = i => { const b = bins[i]; zoom(Math.floor(b.s / 24), Math.ceil(b.e / 24) - 1); };
  const drop = (e, done) => {
    const was = drag; drag = null; pick.hidden = true;
    if (!was || !done) return;
    if (was.on) { if (was.range) zoom(...was.range); return; }
    const i = locate(e);
    if (days() > 1 && i >= 0) open(i);
  };
  hit.addEventListener("pointerup", e => { if (e.pointerType !== "touch") drop(e, true); });
  hit.addEventListener("pointercancel", e => { if (e.pointerType !== "touch") drop(e, false); });
  hit.addEventListener("pointerleave", e => { if (e.pointerType !== "touch" && !drag?.on) point(-1); });
  hit.addEventListener("blur", () => point(-1));
  /* Zoom to a number of days. The day at fraction f of the width stays where it is. */
  function resize(size, f) {
    const a = Math.round(range.from + f * (days() - size));
    zoom(a, a + size - 1, {live: true});
  }
  /* Move by a distance in pixels, in whole days. Returns the part that is left over. */
  function pan(px) {
    const unitPx = Math.max(8, Math.min(90, W / days())), n = Math.trunc(px / unitPx);
    if (!n) return px;
    const by = Math.max(start() - range.from, Math.min(snap.today - range.to, n));
    if (by) zoom(range.from + by, range.to + by, {live: true});
    return px - n * unitPx;
  }

  /* Fingers: tap reads a bar and a second tap opens its day, sliding moves through time, two fingers zoom,
     holding and then sliding selects days. Up and down still scrolls the page. */
  const fingers = new Map();
  let touch = null;
  const spread = () => { const [a, b] = [...fingers.values()]; return [Math.max(24, Math.abs(a.clientX - b.clientX)), {clientX: (a.clientX + b.clientX) / 2, clientY: a.clientY}]; };
  const letGo = () => { clearTimeout(touch?.timer); if (touch?.mode === "select") { drag = null; pick.hidden = true; } };
  hit.addEventListener("pointerdown", e => {
    if (!snap || e.pointerType !== "touch") return;
    fingers.set(e.pointerId, e);
    if (fingers.size === 1) {
      touch = {x: e.clientX, y: e.clientY, left: 0, mode: "", was: at};
      if (days() > 1) touch.timer = setTimeout(() => { touch.mode = "select"; point(-1); drag = {d: dayAt(e), on: true}; pick.hidden = false; select(drag.d); }, 380);
    } else if (fingers.size === 2) {
      letGo(); point(-1);
      const [gap, mid] = spread();
      touch = {mode: "pinch", gap, size: days(), f: place(mid)[0]};
    }
  });
  hit.addEventListener("pointermove", e => {
    if (!touch || !fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId, e);
    if (touch.mode === "pinch") {
      if (fingers.size < 2) return;
      const size = Math.max(1, Math.round(touch.size * touch.gap / spread()[0]));
      if (size !== days()) resize(size, touch.f);
      return;
    }
    if (touch.mode === "select") { select(dayAt(e)); return; }
    if (!touch.mode && Math.abs(e.clientX - touch.x) > 8) { touch.mode = "slide"; clearTimeout(touch.timer); point(-1); }
    if (touch.mode === "slide") { touch.left = pan(touch.left + touch.x - e.clientX); touch.x = e.clientX; }
  });
  for (const type of ["pointerup", "pointercancel"]) hit.addEventListener(type, e => {
    if (!fingers.delete(e.pointerId) || !touch) return;
    const {mode, was} = touch, chosen = mode === "select" && drag?.range;
    letGo();
    if (type === "pointerup" && chosen) zoom(...chosen);
    else if (type === "pointerup" && !mode) {
      const i = locate(e);
      if (i >= 0 && i === was && days() > 1) open(i); else point(i);
    }
    touch = fingers.size ? {mode: "done"} : null;
  });
  /* While selecting, the page must not scroll away. */
  hit.addEventListener("touchmove", e => { if (touch?.mode === "select" && e.cancelable) e.preventDefault(); }, {passive: false});
  hit.addEventListener("contextmenu", e => { if (touch) e.preventDefault(); });
  document.addEventListener("pointerdown", e => { if (e.pointerType === "touch" && !plot.contains(e.target)) point(-1); });

  /* Safari on a Mac reports pinching on the trackpad with events of its own. */
  let pinch = null;
  hit.addEventListener("gesturestart", e => { e.preventDefault(); if (snap && !fingers.size) pinch = {size: days(), f: place(e)[0]}; });
  hit.addEventListener("gesturechange", e => {
    e.preventDefault();
    if (!pinch || fingers.size) return;
    const size = Math.max(1, Math.round(pinch.size / Math.max(.02, e.scale)));
    if (size !== days()) resize(size, pinch.f);
  });
  hit.addEventListener("gestureend", e => { e.preventDefault(); pinch = null; });

  /* Two fingers sideways on a trackpad move through time, pinching zooms around the pointer. */
  let slide = 0, stretch = 0;
  hit.addEventListener("wheel", e => {
    if (!snap) return;
    if (e.ctrlKey) {
      e.preventDefault();
      stretch += e.deltaY * .012;
      const n = days(), size = Math.max(1, Math.round(n * Math.exp(stretch)));
      if (size === n) return;
      stretch = 0;
      resize(size, place(e)[0]);
    } else if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      e.preventDefault();
      slide = pan(slide + e.deltaX);
    }
  }, {passive: false});
  hit.addEventListener("keydown", e => {
    if (!snap) return;
    const sign = {ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1}[e.key];
    if (sign) {
      const jump = rhythm && e.key.match(/Left|Right/) ? 24 : 1;
      let i = at < 0 ? sign > 0 ? 0 : bins.length - 1 : Math.min(bins.length - 1, Math.max(0, at + sign * jump));
      while (i > 0 && future(bins[i].s)) i--;
      point(i);
    } else if (e.key === "Enter" && at >= 0 && days() > 1) zoom(Math.floor(bins[at].s / 24), Math.ceil(bins[at].e / 24) - 1);
    else if (e.key === "Escape") { if (at >= 0) point(-1); else if (trail.length) el("stage-back").click(); else return; }
    else return;
    e.preventDefault();
  });

  /* The overview window */
  const map = brush.parentElement;
  let grab = null;
  map.addEventListener("pointerdown", e => {
    if (!snap || e.button) return;
    const r = map.getBoundingClientRect(), day = x => Math.max(start(), Math.min(snap.today, start() + Math.floor((x - r.left) / r.width * dates.length)));
    const side = e.target.dataset.side, d = day(e.clientX), within = e.target === brush;
    grab = {day, side, d, from: range.from, to: range.to, within};
    if (side) grab.anchor = side === "from" ? range.to : range.from;
    else if (!within) { grab.anchor = d; zoom(d, d, {live: true}); }
    map.setPointerCapture(e.pointerId);
    trail = [...trail.slice(-19), {key: range.key, from: grab.from, to: grab.to}];
    map.classList.add("held");
  });
  map.addEventListener("pointermove", e => {
    if (!grab) return;
    const d = grab.day(e.clientX);
    let a, b;
    if (grab.anchor != null) [a, b] = [Math.min(d, grab.anchor), Math.max(d, grab.anchor)];
    else { const by = Math.max(start() - grab.from, Math.min(snap.today - grab.to, d - grab.d)); a = grab.from + by; b = grab.to + by; }
    if (a !== range.from || b !== range.to) zoom(a, b, {live: true});
  });
  for (const type of ["pointerup", "pointercancel"]) map.addEventListener(type, () => { grab = null; map.classList.remove("held"); });
  for (const b of brush.querySelectorAll("button")) b.addEventListener("keydown", e => {
    const sign = {ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 7, PageDown: -7}[e.key];
    if (!sign || !snap) return;
    e.preventDefault();
    const d = Math.max(start(), Math.min(snap.today, range[b.dataset.side] + sign));
    if (b.dataset.side === "from") zoom(Math.min(d, range.to), range.to, {live: true}); else zoom(range.from, Math.max(d, range.from), {live: true});
  });

  function size() {
    D = Math.min(3, devicePixelRatio || 1);
    W = plot.clientWidth; H = plot.clientHeight; MW = map.clientWidth;
    canvas.width = Math.round(W * D); canvas.height = Math.round(H * D);
    mapCanvas.width = Math.round(MW * D); mapCanvas.height = Math.round(mapCanvas.clientHeight * D);
    if (snap) { move(0); labels(); overview(); }
  }
  new ResizeObserver(size).observe(plot);
  new MutationObserver(() => { colors(); draw(); if (snap) overview(); }).observe(document.documentElement, {attributeFilter: ["data-theme"]});
  colors();

  function lifetime() {
    const [digits, word = ""] = compact(snap.total).split(" ");
    odometer(el("total"), digits);
    el("total-unit").textContent = (word && word + " ") + "tokens";
    el("total").title = number.format(snap.total) + " tokens";
    el("cost").textContent = snap.covered ? money(snap.low, snap.high) : "—";
    el("excluded").textContent = t("{0} 个模型，{1} 个项目，{2} 个来源", snap.rows.filter(r => r.hasData !== false).length, snap.cube.projects.filter(Boolean).length, Object.keys(snap.clients).length);
    el("covered").textContent = (snap.coverage == null ? t("暂无可估价用量") : t("估价覆盖 {0} 的用量", pct.format(snap.coverage))) +
      (snap.undetailed ? t("，") + t("{0} tokens 无明细", compact(snap.undetailed)) : "") + (snap.undated ? t("，") + t("{0} tokens 没有时间，图上看不到", compact(snap.undated)) : "");
    for (const [id, a, b, f] of [["split-use", snap.read, snap.other, compact], ["split-cost", snap.readCost, snap.otherCost, money1]]) {
      const box = el(id), s = a + b, [bar, text] = box.children;
      bar.firstElementChild.style.flexGrow = s ? a / s : 0;
      bar.lastElementChild.style.flexGrow = s ? b / s : 0;
      text.textContent = s ? t("缓存 {0}（{1}），其余 {2}", f(a), whole.format(a / s), f(b)) : t("暂无");
    }
    renderClientMix(Object.entries(snap.clients).sort(([, a], [, b]) => b.read + b.other - a.read - a.other), snap.total);
  }
  /* New usage rises from the current hour. */
  function arrive(amount) {
    const b = bins.find(x => x.s <= snap.today * 24 + snap.hour && x.e > snap.today * 24 + snap.hour);
    if (!b || rhythm || amount <= 0 || calm.matches || document.hidden) return;
    const n = part("span", "arrive", "+" + compact(amount));
    n.style.left = Math.min(W - 40, Math.max(40, b.x + b.w / 2)) + "px"; n.style.top = H - worth(b.p) / scale * (H - TOP) + "px";
    plot.append(n);
    n.animate([{opacity: 0, transform: "translate(-50%,0)"}, {opacity: 1, transform: "translate(-50%,-22px)", offset: .25}, {opacity: 1, transform: "translate(-50%,-30px)", offset: .7}, {opacity: 0, transform: "translate(-50%,-44px)"}], {duration: 2600, easing: "cubic-bezier(.2,.8,.2,1)"}).finished.then(() => n.remove(), () => n.remove());
  }

  return {update(data, grown) {
    const fresh = !snap, keep = at;
    snap = data;
    for (const d of Object.keys(DIMS)) if (filter[d] != null && !snap.cube[d + "s"].includes(filter[d])) filter[d] = null;
    range = timeRange.update(snap);
    if (rhythm && days() < 2) rhythm = false;
    build();
    if (!W) size();
    if (fresh) refresh(1000, wave());
    else {
      move(800); labels(); overview(); controls(); ranking(true); tell();
      at = -1; if (keep >= 0) point(keep);
      if (grown > 0 && range.to === snap.today) arrive(grown);
    }
    lifetime();
  }};
})();

/* Budgets and the two switches. The numbers come with every status check. */
const budgetBox = (() => {
  const box = el("budget"), dialog = el("budget-dialog"), form = dialog.querySelector("form");
  let last = null, settings = null;
  function meter(name, spent, limit, mark) {
    const node = el("budget-" + name), [value, bar, note] = node.querySelectorAll("strong,.budget-bar,.quiet");
    roll(value, spent, n => money(n));
    const share = limit ? spent / limit : 0, full = limit ? Math.max(1, share, mark ? mark / limit : 0) : 1;
    bar.hidden = !limit;
    bar.dataset.level = share >= 1 ? "over" : share >= .8 ? "near" : "";
    bar.children[0].style.width = share / full * 100 + "%";
    bar.children[1].style.left = 100 / full + "%";
    note.textContent = limit ? share >= 1 ? t("已超过预算 {0}", money(limit)) : t("预算 {0}，已用 {1}", money(limit), whole.format(share)) : t("没有设预算");
  }
  function update(info) {
    if (!info.budget) return;
    last = info; settings = info.settings;
    const b = info.budget;
    meter("daily", b.today, b.daily); meter("monthly", b.month, b.monthly);
    roll(el("forecast"), b.forecast, n => money(n));
    const gap = b.forecast - b.monthly;
    el("forecast-note").textContent = (b.monthly ? gap > 0 ? t("会超出预算 {0}", money(gap)) : t("在预算之内，还剩 {0}", money(-gap)) : t("按最近 7 天平均每天 {0}", money(b.pace)));
    el("forecast-note").classList.toggle("warn", Boolean(b.monthly) && gap > 0);
  }
  el("budget-edit").onclick = () => {
    if (!settings) return;
    for (const name of ["daily", "monthly"]) form.elements[name].value = settings[name] || "";
    for (const name of ["notify", "menubar"]) form.elements[name].checked = settings[name];
    form.elements.show.value = settings.show;
    el("menubar-options").hidden = !last.helper;
    el("budget-error").textContent = "";
    dialog.showModal();
  };
  el("budget-cancel").onclick = () => dialog.close();
  dialog.addEventListener("click", e => { if (e.target === dialog) dialog.close(); });
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const f = form.elements;
    try {
      update({...last, ...await saveSettings({daily: Number(f.daily.value) || 0, monthly: Number(f.monthly.value) || 0, notify: f.notify.checked, menubar: f.menubar.checked, show: f.show.value})});
      dialog.close();
    } catch { el("budget-error").textContent = t("没有保存成功，请重试。"); }
  });
  return {update};
})();
