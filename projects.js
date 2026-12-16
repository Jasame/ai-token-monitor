"use strict";
/* Projects page. A project is the folder in which a session started. */
const projectPage = (() => {
  const body = el("project-rows"), search = el("project-search"), sort = el("project-sort"), opened = new Set();
  let snap = null, all = false;
  search.value = params().get("q") || "";
  if ([...sort.options].some(o => o.value === params().get("sort"))) sort.value = params().get("sort");

  function spark(points, peak) {
    const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"), n = points.length, w = 120, h = 26;
    svg.setAttribute("viewBox", "0 0 " + w + " " + h); svg.setAttribute("class", "spark"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("preserveAspectRatio", "none");
    points.forEach((v, i) => {
      if (!v) return;
      const bar = document.createElementNS(ns, "rect"), t = Math.max(1.5, Math.sqrt(v / peak) * h);
      for (const [k, x] of Object.entries({x: i * w / n, y: h - t, width: Math.max(.8, w / n * .74), height: t})) bar.setAttribute(k, x);
      svg.append(bar);
    });
    return svg;
  }
  function render() {
    if (!snap) return;
    const r = timeRange.get(), a = r.from * 24, b = r.to * 24 + 24, whole_ = r.key === "all", found = new Map();
    const grain = r.to - r.from < 2 ? "hour" : r.to - r.from < 62 ? "day" : "week", parts = slices(r.from, r.to, grain);
    const slot = new Map(); parts.forEach(([s, e], i) => { for (let h = s; h < e; h++) slot.set(h, i); });
    const take = f => {
      if (f.h != null && (f.h < a || f.h >= b)) return;
      let p = found.get(f.k[1]);
      if (!p) found.set(f.k[1], p = {name: f.k[1], v: [0, 0, 0, 0, 0], days: new Set(), last: 0, line: Array(parts.length).fill(0), models: new Map()});
      addUp(p.v, f.v);
      p.models.set(f.k[0], addUp(p.models.get(f.k[0]) || [0, 0, 0, 0, 0], f.v));
      if (f.h != null) { p.days.add(Math.floor(f.h / 24)); p.last = Math.max(p.last, f.h); p.line[slot.get(f.h)] += f.v[0] + f.v[1]; }
    };
    snap.facts.forEach(take);
    if (whole_) snap.loose.forEach(take);
    const total = [...found.values()].reduce((s, p) => s + p.v[0] + p.v[1], 0), by = {total: p => p.v[0] + p.v[1], usd: p => p.v[2] + p.v[3], last: p => p.last, days: p => p.days.size}[sort.value];
    const query = search.value.trim().toLowerCase();
    const list = [...found.values()].filter(p => !query || (p.name + " " + projectLabel(p.name)).toLowerCase().includes(query)).sort((x, y) => by(y) - by(x));
    const shown = all || query ? list : list.slice(0, 40), widest = Math.max(1, ...list.map(p => p.v[0] + p.v[1]));
    el("project-count").textContent = timeRange.label() + " · " + t("{0} 个项目", found.size);
    el("project-more").hidden = shown.length === list.length;
    el("project-more").textContent = t("显示全部 {0} 个", list.length);
    saveParams({q: search.value, sort: sort.value === "total" ? "" : sort.value});
    const before = new Map([...body.querySelectorAll("tr[data-name]")].map(tr => [tr.dataset.name, tr.getBoundingClientRect().top]));
    body.replaceChildren(...shown.flatMap(p => {
      const tr = part("tr", ""), th = part("th", ""), b = part("button", "fold", projectLabel(p.name)), use = p.v[0] + p.v[1];
      tr.dataset.name = p.name; th.scope = "row"; b.type = "button"; b.setAttribute("aria-expanded", String(opened.has(p.name)));
      th.append(b, splitBar(p.v[0] / widest, p.v[1] / widest, t("缓存占 {0}", use ? pct.format(p.v[0] / use) : "—")), part("small", "quiet", p.name || t("日志里没有写工作目录")));
      const graph = part("td", ""); graph.append(spark(p.line, Math.max(...p.line, 1)));
      tr.append(th, graph, part("td", "", compact(use)), part("td", "", money(p.v[2] + p.v[3])), part("td", "", total ? pct.format(use / total) : "—"), part("td", "", String(p.days.size)), part("td", "", p.last ? longDay(Math.floor(p.last / 24)) : "—"));
      const inner = [...p.models].sort(([, x], [, y]) => y[0] + y[1] - x[0] - x[1]).map(([model, v]) => {
        const row = part("tr", "sub"), name = part("th", ""); name.scope = "row"; name.append(siteLink("/trends", {model}, model));
        row.append(name, part("td", ""), part("td", "", compact(v[0] + v[1])), part("td", "", v[4] && v[4] === v[0] + v[1] ? t("未定价") : money(v[2] + v[3])), part("td", "", use ? pct.format((v[0] + v[1]) / use) : "—"), part("td", ""), part("td", ""));
        row.hidden = !opened.has(p.name);
        return row;
      });
      const more = part("tr", "sub"), cell = part("th", ""); cell.colSpan = 7; cell.append(siteLink("/", {project: p.name}, t("在总览里只看这个项目"))); more.append(cell); more.hidden = !opened.has(p.name);
      if (p.name) inner.push(more);
      b.onclick = () => {
        const open = !opened.has(p.name); if (open) opened.add(p.name); else opened.delete(p.name);
        b.setAttribute("aria-expanded", String(open));
        inner.forEach((row, i) => { row.hidden = !open; if (open && !calm.matches) row.animate([{opacity: 0, transform: "translateY(-6px)"}, {opacity: 1, transform: "none"}], {duration: 260, delay: i * 24, fill: "backwards", easing: "cubic-bezier(.2,.8,.2,1)"}); });
      };
      return [tr, ...inner];
    }));
    if (!shown.length) { const cell = body.insertRow().insertCell(); cell.colSpan = 7; cell.textContent = t("这段时间没有记录。"); }
    if (!calm.matches && before.size) for (const tr of body.querySelectorAll("tr[data-name]")) {
      const was = before.get(tr.dataset.name), now = tr.getBoundingClientRect().top;
      if (was != null && was !== now && Math.abs(was - now) < 900) tr.animate([{transform: "translateY(" + (was - now) + "px)"}, {transform: "none"}], {duration: 520, easing: "cubic-bezier(.2,.8,.2,1)"});
    }
  }
  search.oninput = sort.onchange = render;
  el("project-more").onclick = () => { all = true; render(); };
  timeRange.onChange(render);
  return {update(data) { snap = data; render(); }};
})();
