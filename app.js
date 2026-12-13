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
  el("models").replaceChildren(...rows.map(row => {
    const tr = document.createElement("tr");
    if (row.hasData === false) tr.className = "no-record";
    const showTokens = amount => row.hasData === false ? "—" : number.format(amount);
    const values = [row.model, showTokens(row.read), showTokens(row.other),
      money(row.readLow, row.readHigh), money(row.otherLow, row.otherHigh), money(row.low, row.high), row.basis];
    values.forEach((value, i) => {
      const cell = document.createElement(i ? "td" : "th");
      if (!i) cell.scope = "row";
      cell.textContent = value;
      if (!i && row.total>0) {
        const share = row.read/row.total;
        cell.append(meterBar(share,"缓存读取 "+pct.format(share)));
      }
      tr.append(cell);
    });
    return tr;
  }));
}

function renderOverview(snapshot) {
  el("total").textContent = number.format(snapshot.total);
  el("cache").textContent = number.format(snapshot.read);
  el("other").textContent = "其余 tokens " + number.format(snapshot.other);
  const observed = snapshot.rows.filter(row => row.hasData !== false).length;
  el("excluded").textContent = observed + " / " + snapshot.rows.length + " 个版本有本机记录 · " + Object.keys(snapshot.clients).length + " 个来源";
  el("cost").textContent = snapshot.covered ? money(snapshot.low, snapshot.high) : "—";
  el("covered").textContent = snapshot.coverage == null ? "暂无可计算的覆盖率" :
    snapshot.covered + " 个可估价版本 · 覆盖 " + pct.format(snapshot.coverage);
  const usageShare = snapshot.total ? snapshot.read / snapshot.total : 0;
  const costShare = snapshot.low ? snapshot.readCost / snapshot.low : 0;
  el("cache-rings").replaceChildren(
    ringChart("用量 · 缓存占比",snapshot.total ? usageShare : null),
    ringChart("费用 · 缓存占比（谷价）",snapshot.low ? costShare : null)
  );
  el("cost-split").textContent = snapshot.covered ? "缓存 " + money(snapshot.readCost, snapshot.readHigh) +
    " · 其余 " + money(snapshot.otherCost, snapshot.otherHigh) : "暂无可估价用量";
  const plain = snapshot.codex[".jsonl"];
  const compressed = snapshot.codex[".zst"];
  const max = Math.max(plain, compressed, 1);
  for (const [id, value] of [["plain", plain], ["compressed", compressed]]) {
    el(id).textContent = number.format(value);
    el(id + "-bar").max = max;
    el(id + "-bar").value = value;
  }
  renderRanking(snapshot);
  renderDaily(snapshot);
}

function render(snapshot) {
  current = snapshot;
  if (el("rate-rows")) renderRates(snapshot);
  if (el("total")) renderOverview(snapshot);
  if (el("calendar")) renderCalendar(snapshot);
  if (scope) {
    scope.options[0].textContent="全部 "+snapshot.rows.length+" 个";
    fillTable();
  }
  if (el("client-rows")) renderClients(snapshot);
  if (el("audit-results")) refreshAudit();
  if (el("trend-model")) tokenTrend.update(snapshot);
  el("stamp").textContent = "采样于 " + localTime.format(new Date(snapshot.stamp));
}

function status(message, kind) {
  if (el("phase").textContent !== message) el("phase").textContent = message;
  el("phase").dataset.state = kind;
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
    if (snapshot && snapshot.stamp !== current?.stamp) render(snapshot);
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
poll();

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
  const notes = [
    ["Qoder CN","项目会话暂未检出非零 token 明细"],
    ["Claude Desktop","常规桌面目录暂未检出独立的用量明细"],
    ["Antigravity IDE","按会话和记录序号去重，暂无额外计数"],
    ["Antigravity CLI","暂未检出独立的生成用量"]
  ];
  el("source-notes").replaceChildren(...notes.filter(([name])=>!snapshot.clients[name]).map(([name,why])=>{
    const p=document.createElement("p");
    p.textContent=name+" · "+why;
    return p;
  }));
}

function renderRates(snapshot) {
  const filter = el("rate-filter").value;
  const query = el("rate-search").value.trim().toLowerCase();
  const rates = snapshot.rates || [];
  const rows = rates.filter(row=>row.model.toLowerCase().includes(query) &&
    (filter==="all" || Boolean(row.values)===(filter==="rated")));
  const unpriced = snapshot.rows.filter(r=>r.low==null).reduce((n,r)=>n+r.total,0);
  el("rate-summary").textContent = "12 月 13 日更新 · 用量覆盖 "+(snapshot.coverage==null?"—":pct.format(snapshot.coverage))+" · 未定价 "+number.format(unpriced)+" tokens";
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
