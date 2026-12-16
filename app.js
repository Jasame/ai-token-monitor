"use strict";
const el = id => document.getElementById(id);
const number = new Intl.NumberFormat("zh-SG");
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const pct = new Intl.NumberFormat("zh-SG", { style: "percent", maximumFractionDigits: 2 });
const localTime = new Intl.DateTimeFormat("zh-SG", {
  timeZone: "Etc/GMT-8", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
});
const scope = el("scope");
const sort = el("sort");
const search = el("model-search");
let current = null;

function money(low, high) {
  if (low == null) return "—";
  const display = amount => amount > 0 && amount < 0.01 ? "< $0.01" : dollars.format(amount);
  return display(low) === display(high) ? display(low) : display(low) + "–" + display(high);
}

function fillTable() {
  if (!current) return;
  const key = sort.value;
  const query = search.value.trim().toLowerCase();
  const date = el("model-date").value;
  saveParams({date,sort:key,q:search.value,scope:scope.value});
  const data = date ? dayRows(current,date) : current.rows;
  const rows = data.filter(row => {
    const claude = row.model.startsWith("Claude ");
    const inScope = scope.value === "all" || (scope.value === "claude" ? claude : !claude);
    return inScope && row.model.toLowerCase().includes(query);
  }).sort((a, b) => (a.hasData === false) - (b.hasData === false) || (b[key] ?? -1) - (a[key] ?? -1));
  el("model-count").textContent = (date || "累计") + " · 显示 " + rows.length + " / " + current.rows.length + " 个模型";
  if (!rows.length) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.colSpan = 7;
    cell.textContent = "没有符合当前搜索或筛选条件的模型。";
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
      money(row.readLow, row.readHigh), money(row.otherLow, row.otherHigh), money(row.low, row.high), row.basis];
    values.forEach((value, i) => {
      const cell = document.createElement(i ? "td" : "th");
      if (!i) cell.scope = "row";
      cell.textContent = value;
      if (!i && row.total>0) {
        const cost = key === "low", sum = cost ? row.low : row.total, cached = cost ? row.readLow : row.read;
        if (sum > 0) cell.append(splitBar(cached / widest, (sum - cached) / widest, "缓存占 " + pct.format(cached / sum)));
        if (row.undetailed>0) cell.append(part("small","quiet","含 "+number.format(row.undetailed)+" tokens 无明细，未计费用"));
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
  current = snapshot;
  if (el("rate-rows")) renderRates(snapshot);
  if (el("plot")) homeStage.update(snapshot);
  if (el("plain")) renderCodexLogs(snapshot);
  if (el("calendar")) renderCalendar(snapshot);
  if (scope) {
    scope.options[0].textContent="全部 "+snapshot.rows.length+" 个";
    fillTable();
  }
  if (el("client-rows")) renderClients(snapshot);
  if (el("audit-results")) refreshAudit();
  if (el("trend-model")) tokenTrend.update(snapshot);
  el("stamp").textContent = "采样于 " + localTime.format(new Date(snapshot.stamp)) + (grown > 0 ? "，新增 " + compact(grown) : "");
  slideMarks();
}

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
    const response = await fetch("/api/snapshot", {signal: AbortSignal.timeout(30000)});
    if (!response.ok) throw new Error("Snapshot unavailable");
    const {snapshot, phase, lastAttempt} = await response.json();
    if (snapshot && snapshot.stamp !== current?.stamp) {
      render(snapshot);
      try { sessionStorage.setItem("monitor-last", JSON.stringify(snapshot)); } catch {}
    }
    if (phase === "error") {
      status("采样失败 · 自动重试", "error");
      const time = lastAttempt ? "上次尝试 " + localTime.format(new Date(lastAttempt)) + "。" : "";
      notice(time + (current ? "下方显示上次成功采样的数据。" : "等待首次成功采样。"));
    } else {
      notice("");
      if (phase === "live") status("自动监测中", "live");
      else status(current ? "正在刷新" : "正在读取本机日志", "loading");
    }
  } catch {
    status("本机服务连接中断", "error");
    notice(current ? "下方显示上次成功采样的数据，连接恢复后会自动刷新。" : "正在重新连接本机服务。");
  } finally {
    setTimeout(poll, 5000);
  }
}
if (scope) {
  const query=params();
  el("model-date").value=query.get("date")||"";
  el("model-date").addEventListener("change",fillTable);
  search.value=query.get("q")||"";
  for(const select of [scope,sort]) if ([...select.options].some(o=>o.value===query.get(select.id))) select.value=query.get(select.id);
}
scope?.addEventListener("change", fillTable);
sort?.addEventListener("change", fillTable);
search?.addEventListener("input", fillTable);
/* Paint the previous sample at once when moving between pages. The poll replaces it. */
document.addEventListener("DOMContentLoaded", () => {
  try { const kept = JSON.parse(sessionStorage.getItem("monitor-last")); if (kept && !current) render(kept); } catch { current = null; }
  poll();
});

function renderClients(snapshot) {
  const body = el("client-rows");
  const clients = Object.entries(snapshot.clients).sort(([,a],[,b])=>b.read+b.other-a.read-a.other);
  renderClientMix(clients,snapshot.total);
  const expanded = new Set([...body.querySelectorAll("button[aria-expanded=true]")].map(button=>button.dataset.client));
  body.replaceChildren();
  el("client-summary").textContent = clients.length+" 个来源 · "+snapshot.rows.length+" 个模型及代号 · 合计 "+number.format(snapshot.total)+" tokens";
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
    button.textContent=name+" · "+client.files+" 个文件";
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
    notes.push(client+" · "+path+" · "+(count==null?"没有这个目录":count+" 个日志文件"));
  }
  for (const [name,why] of [
    ["Qoder CN","项目会话暂未检出非零 token 明细"],
    ["Antigravity IDE","按会话和记录序号去重，暂无额外计数"],
    ["Antigravity CLI","暂未检出独立的生成用量"]
  ]) if (!snapshot.clients[name]) notes.push(name+" · "+why);
  const via = Object.entries(snapshot.via||{}).filter(([,n])=>n>0);
  notes.push("T3 Code · 它调用 Codex、Claude Code 等客户端，用量计入对应客户端，不重复计算"+
    (via.length ? "。其中经 T3 Code 启动："+via.map(([c,n])=>c+" "+number.format(n)+" tokens").join("，") : ""));
  notes.push("Kiro · "+(snapshot.detected?.Kiro?"已检测到，":"")+"暂不支持。它的本机记录只有 credits，没有真实 token 数");
  const skipped = snapshot.skipped||{};
  if (skipped.records) notes.push("已跳过 "+number.format(skipped.records)+" 条无法读取的记录");
  if (skipped.files) notes.push("有 "+number.format(skipped.files)+" 个文件未能完整读取");
  if (skipped.zstd) notes.push("缺少 zstd，"+number.format(skipped.zstd)+" 个压缩日志未计入");
  el("source-notes").replaceChildren(...notes.map(text=>part("p","",text)));
}

function renderRates(snapshot) {
  const filter = el("rate-filter").value;
  const query = el("rate-search").value.trim().toLowerCase();
  const rates = snapshot.rates || [];
  const rows = rates.filter(row=>row.model.toLowerCase().includes(query) &&
    (filter==="all" || Boolean(row.values)===(filter==="rated")));
  const unpriced = snapshot.rows.reduce((n,r)=>n+(r.low==null?r.total:r.undetailed||0),0);
  el("rate-summary").textContent = "官方价格核对于 12 月 16 日 · 用量覆盖 "+(snapshot.coverage==null?"—":pct.format(snapshot.coverage))+" · 未定价 "+number.format(unpriced)+" tokens";
  el("rate-note").textContent = "显示 "+rows.length+" 项 · 色条按当前最高单价缩放。峰谷区间从低到高排列。点击定价依据查看来源。";
  const fmt = new Intl.NumberFormat("en-US",{maximumFractionDigits:6});
  const maxRate = Math.max(0,...rows.flatMap(row=>Object.values(row.values||{}).map(v=>v*(row.peak?2:1))));
  el("rate-rows").replaceChildren(...rows.map(row=>{
    const tr = document.createElement("tr");
    const name = document.createElement("th");
    name.scope="row";
    name.textContent=row.model;
    tr.append(name);
    for(const key of ["input","read","write5","write60","output"]){
      const value=row.values?.[key];
      const cell=tr.insertCell();
      cell.textContent=value==null?"—":fmt.format(value)+(row.peak?" – "+fmt.format(value*2):"");
      if(value!=null && maxRate) cell.append(meterBar(value*(row.peak?2:1)/maxRate,"相对筛选结果最高单价","rate"));
    }
    const cell=tr.insertCell();
    if(row.url){
      const link=document.createElement("a");
      link.href=row.url;
      link.target="_blank";
      link.rel="noopener noreferrer";
      link.textContent=row.basis;
      if(row.checked) link.title="核对日期 "+row.checked;
      cell.append(link);
    } else cell.textContent=row.basis;
    return tr;
  }));
  if(!rows.length) {
    const cell=el("rate-rows").insertRow().insertCell();
    cell.colSpan=7;
    cell.textContent="没有匹配的模型";
  }
}
for(const id of ["rate-search","rate-filter"]) {
  el(id)?.addEventListener("input",()=>{if(current) renderRates(current);});
}
