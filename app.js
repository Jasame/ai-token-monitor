"use strict";
const scope = el("scope");
const sort = el("sort");
const search = el("model-search");
let current = null;

function fillTable() {
  if (!current) return;
  const key = sort.value;
  const query = search.value.trim().toLowerCase();
  saveParams({sort:key === "total" ? "" : key,q:search.value,scope:scope.value === "all" ? "" : scope.value});
  const data = modelRows(current,timeRange.get());
  const rows = data.filter(row => {
    const claude = row.model.startsWith("Claude ");
    const inScope = scope.value === "all" || (scope.value === "claude" ? claude : !claude);
    return inScope && row.model.toLowerCase().includes(query);
  }).sort((a, b) => (a.hasData === false) - (b.hasData === false) || (b[key] ?? -1) - (a[key] ?? -1));
  el("model-count").textContent = timeRange.label() + " · " + t("显示 {0} / {1} 个模型", rows.filter(r => r.hasData !== false).length, current.rows.length);
  if (!rows.length) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 7;
    cell.textContent = t("没有符合当前搜索或筛选条件的模型。");
    row.append(cell);
    el("models").replaceChildren(row);
    return;
  }
  const before = new Map([...el("models").rows].map(tr => [tr.dataset.name, tr.getBoundingClientRect().top]));
  const widest = Math.max(1, ...rows.map(row => row[key === "low" ? "low" : "total"] ?? 0));
  el("models").replaceChildren(...rows.map(row => {
    const tr = document.createElement("tr");
    tr.dataset.name = row.model;
    if (row.hasData === false) tr.className = "no-record";
    const showTokens = amount => row.hasData === false ? "—" : number.format(amount);
    const values = [row.model, showTokens(row.read), showTokens(row.other),
      money(row.readLow, row.readHigh), money(row.otherLow, row.otherHigh), money(row.low, row.high), t(row.basis)];
    values.forEach((value, i) => {
      const cell = document.createElement(i ? "td" : "th");
      if (!i) cell.scope = "row";
      cell.textContent = value;
      if (!i && row.total>0) {
        const cost = key === "low", sum = cost ? row.low : row.total, cached = cost ? row.readLow : row.read;
        if (sum > 0) cell.append(splitBar(cached / widest, (sum - cached) / widest, t("缓存占 {0}", pct.format(cached / sum))));
        if (row.undetailed>0) cell.append(part("small","quiet",t("含 {0} tokens 无明细，未计费用", number.format(row.undetailed))));
      }
      tr.append(cell);
    });
    return tr;
  }));
  if (!calm.matches && before.size) for (const tr of el("models").rows) {
    const was = before.get(tr.dataset.name), now = tr.getBoundingClientRect().top;
    if (was != null && was !== now && Math.abs(was - now) < 900) tr.animate([{transform:"translateY("+(was-now)+"px)"},{transform:"none"}],{duration:520,easing:"cubic-bezier(.2,.8,.2,1)"});
  }
}

function renderCodexLogs(snapshot) {
  const plain = snapshot.codex[".jsonl"];
  const compressed = snapshot.codex[".zst"];
  const max = Math.max(plain, compressed, 1);
  for (const [id, value] of [["plain", plain], ["compressed", compressed]]) {
    el(id).textContent = number.format(value) + " tokens";
    el(id + "-bar").max = max;
    el(id + "-bar").value = value;
  }
}

function render(snapshot) {
  const grown = current ? snapshot.total - current.total : 0;
  current = hydrate(snapshot);
  if (el("range") && !el("plot")) timeRange.update(snapshot, document.body.dataset.range);
  if (el("rate-rows")) renderRates(snapshot);
  if (el("plot")) homeStage.update(snapshot, grown);
  if (el("plain")) renderCodexLogs(snapshot);
  if (el("calendar")) calendar.update(snapshot);
  if (el("project-rows")) projectPage.update(snapshot);
  if (scope) {
    scope.options[0].textContent=t("全部 {0} 个", snapshot.rows.length);
    fillTable();
  }
  if (el("client-rows")) renderClients(snapshot);
  if (el("audit-results")) refreshAudit();
  if (el("trend-model")) tokenTrend.update(snapshot);
  el("stamp").textContent = t("采样于 {0}", sampleTime(snapshot.stamp)) + (grown > 0 ? t("，新增 {0}", compact(grown)) : "");
  slideMarks();
}

/* Sample times already carry the clock of this computer. */
const sampleTime = stamp => tinyDay(dayNo(stamp.slice(0, 10))) + " " + stamp.slice(11, 19);

function status(message, kind) {
  if (el("phase").textContent !== message) el("phase").textContent = message;
  el("phase").dataset.state = kind;
  document.documentElement.dataset.phase = kind;
}

function notice(message) {
  const banner = el("sample-notice");
  if (banner.textContent !== message) banner.textContent = message;
  banner.hidden = !message;
}

async function poll() {
  try {
    const response = await fetch("/api/snapshot" + (current?.version ? "?have=" + encodeURIComponent(current.stamp) : ""), {signal: AbortSignal.timeout(30000)});
    if (!response.ok) throw new Error("Snapshot unavailable");
    const info = await response.json(), {snapshot, phase, lastAttempt} = info;
    if (snapshot && snapshot.stamp !== current?.stamp) {
      try { sessionStorage.setItem("monitor-last", JSON.stringify(snapshot)); } catch {}
      render(snapshot);
    }
    if (typeof budgetBox !== "undefined") budgetBox.update(info);
    if (phase === "error") {
      status(t("采样失败 · 自动重试"), "error");
      const time = lastAttempt ? t("上次尝试 {0}。", sampleTime(lastAttempt)) : "";
      notice(time + (current ? t("下方显示上次成功采样的数据。") : t("等待首次成功采样。")));
    } else {
      notice("");
      if (phase === "live") status(t("自动监测中"), "live");
      else status(current ? t("正在刷新") : t("正在读取本机日志"), "loading");
    }
  } catch {
    status(t("本机服务连接中断"), "error");
    notice(current ? t("下方显示上次成功采样的数据，连接恢复后会自动刷新。") : t("正在重新连接本机服务。"));
  } finally {
    setTimeout(poll, 5000);
  }
}
if (scope) {
  const query=params();
  timeRange.onChange(fillTable);
  search.value=query.get("q")||"";
  for(const select of [scope,sort]) if ([...select.options].some(o=>o.value===query.get(select.id))) select.value=query.get(select.id);
}
scope?.addEventListener("change", fillTable);
sort?.addEventListener("change", fillTable);
search?.addEventListener("input", fillTable);
/* Paint the previous sample at once when moving between pages. The poll replaces it. */
if (el("range")) timeRange.mount(el("range"));
document.addEventListener("DOMContentLoaded", () => {
  try { const kept = JSON.parse(sessionStorage.getItem("monitor-last")); if (kept?.cube && !current) render(kept); } catch { current = null; }
  poll();
});

function renderClients(snapshot) {
  const body = el("client-rows");
  const clients = Object.entries(snapshot.clients).sort(([,a],[,b])=>b.read+b.other-a.read-a.other);
  renderClientMix(clients,snapshot.total);
  const expanded = new Set([...body.querySelectorAll("button[aria-expanded=true]")].map(button=>button.dataset.client));
  body.replaceChildren();
  el("client-summary").textContent = t("{0} 个来源 · {1} 个模型及代号 · 合计 {2} tokens", clients.length, snapshot.rows.length, number.format(snapshot.total));
  function appendRow(label,read,other) {
    const tr = body.insertRow();
    const title = document.createElement("th");
    title.scope = "row";
    title.append(label);
    tr.append(title);
    for (const value of [read,other,read+other]) tr.insertCell().textContent=number.format(value);
    tr.insertCell().textContent=snapshot.total?pct.format((read+other)/snapshot.total):"—";
    return tr;
  }
  for (const [name,client] of clients) {
    const button = document.createElement("button");
    button.dataset.client=name;
    button.textContent=name+" · "+t("{0} 个文件", client.files);
    appendRow(button,client.read,client.other);
    const children = Object.entries(client.models).sort(([,a],[,b])=>b[0]+b[1]-a[0]-a[1])
      .map(([model,counts])=>appendRow(siteLink("/trends",{model},model),...counts));
    function toggle(open) {
      button.setAttribute("aria-expanded",String(open));
      for(const row of children) row.hidden=!open;
    }
    toggle(expanded.has(name));
    button.onclick=()=>toggle(button.getAttribute("aria-expanded")!=="true");
  }
  const notes = [];
  for (const [client,path,count] of snapshot.probes||[]) {
    notes.push(client+" · "+path+" · "+(count==null?t("没有这个目录"):t("{0} 个日志文件", count)));
  }
  for (const [name,why] of [
    ["Qoder CN",t("项目会话暂未检出非零 token 明细")],
    ["Antigravity IDE",t("按会话和记录序号去重，暂无额外计数")],
    ["Antigravity CLI",t("暂未检出独立的生成用量")]
  ]) if (!snapshot.clients[name]) notes.push(name+" · "+why);
  const via = Object.entries(snapshot.via||{}).filter(([,n])=>n>0);
  notes.push("T3 Code · "+t("它调用 Codex、Claude Code 等客户端，用量计入对应客户端，不重复计算。")+
    (via.length ? t("其中经 T3 Code 启动：")+via.map(([c,n])=>c+" "+number.format(n)+" tokens").join(t("，")) : ""));
  notes.push("Kiro · "+(snapshot.detected?.Kiro?t("已检测到，"):"")+t("暂不支持。它的本机记录只有 credits，没有真实 token 数"));
  if (snapshot.kept?.files) notes.push(t("客户端已删除或改写 {0} 个日志文件，其中 {1} tokens 由本机历史保留", number.format(snapshot.kept.files), number.format(snapshot.kept.tokens||0)));
  const skipped = snapshot.skipped||{};
  if (skipped.records) notes.push(t("已跳过 {0} 条无法读取的记录", number.format(skipped.records)));
  if (skipped.files) notes.push(t("有 {0} 个文件未能完整读取", number.format(skipped.files)));
  if (skipped.zstd) notes.push(t("缺少 zstd，{0} 个压缩日志未计入", number.format(skipped.zstd)));
  el("source-notes").replaceChildren(...notes.map(text=>part("p","",text)));
}

function renderRates(snapshot) {
  const filter = el("rate-filter").value;
  const query = el("rate-search").value.trim().toLowerCase();
  const rates = snapshot.rates || [];
  const rows = rates.filter(row=>row.model.toLowerCase().includes(query) &&
    (filter==="all" || Boolean(row.values)===(filter==="rated")));
  const unpriced = snapshot.rows.reduce((n,r)=>n+(r.low==null?r.total:r.undetailed||0),0);
  el("rate-summary").textContent = t("官方价格核对于 {0} · 用量覆盖 {1} · 未定价 {2} tokens", fullDay(dayNo(snapshot.checked)), snapshot.coverage==null?"—":pct.format(snapshot.coverage), number.format(unpriced));
  el("rate-note").textContent = t("显示 {0} 项 · 色条按当前最高单价缩放。峰谷区间从低到高排列。点击定价依据查看来源。", rows.length);
  const fmt = new Intl.NumberFormat("en-US",{maximumFractionDigits:6});
  const maxRate = Math.max(0,...rows.flatMap(row=>Object.values(row.values||{}).map(v=>v*(row.peak?2:1))));
  el("rate-rows").replaceChildren(...rows.map(row=>{
    const tr = document.createElement("tr");
    const name = document.createElement("th");
    name.scope="row";
    name.textContent=row.model+(row.over?" · "+t("输入 > {0}", row.over):"");
    if(row.since) name.append(part("small","quiet",t("{0} 起生效", fullDay(dayNo(row.since)))));
    tr.append(name);
    for(const key of ["input","read","write5","write60","output"]){
      const value=row.values?.[key];
      const cell=tr.insertCell();
      cell.textContent=value==null?"—":fmt.format(value)+(row.peak?" – "+fmt.format(value*2):"");
      if(value!=null && maxRate) cell.append(meterBar(value*(row.peak?2:1)/maxRate,t("相对筛选结果最高单价"),"rate"));
    }
    const cell=tr.insertCell();
    if(row.url){
      const link=document.createElement("a");
      link.href=row.url;
      link.target="_blank";
      link.rel="noopener noreferrer";
      link.textContent=t(row.basis);
      if(row.checked) link.title=t("核对日期 {0}", row.checked);
      cell.append(link);
    } else cell.textContent=t(row.basis);
    return tr;
  }));
  if(!rows.length) {
    const cell=el("rate-rows").insertRow().insertCell();
    cell.colSpan=7;
    cell.textContent=t("没有匹配的模型");
  }
}
for(const id of ["rate-search","rate-filter"]) {
  el(id)?.addEventListener("input",()=>{if(current) renderRates(current);});
}

async function saveSettings(values) {
  const response = await fetch("/api/settings", {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(values)});
  if (!response.ok) throw new Error("Settings not saved");
  return response.json();
}

/* On narrow screens the menu scrolls. Show the current page, and fade the side that hides more. */
(() => {
  const links = document.querySelector(".links"), here = links?.querySelector("[aria-current]");
  if (!links) return;
  const edges = () => {
    const rest = links.scrollWidth - links.clientWidth;
    links.classList.toggle("more-left", links.scrollLeft > 2);
    links.classList.toggle("more-right", links.scrollLeft < rest - 2);
  };
  links.addEventListener("scroll", edges, {passive: true});
  new ResizeObserver(() => {
    if (here) links.scrollLeft = here.offsetLeft - links.offsetLeft - (links.clientWidth - here.offsetWidth) / 2;
    edges();
  }).observe(links);
})();
