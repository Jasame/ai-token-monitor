"use strict";
const compactCount = new Intl.NumberFormat("zh-CN", {notation:"compact", maximumFractionDigits:1});
function element(tag, value) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  return node;
}

function renderRanking(snapshot) {
  const metric = document.getElementById("rank-metric").value;
  const cost = metric === "low";
  const rows = snapshot.rows.filter(row => row.hasData && row[metric] != null)
    .sort((a,b) => b[metric] - a[metric]).slice(0,6);
  const maximum = rows[0]?.[metric] || 1;
  const items = rows.map(row => {
    const item = element("li");
    const amount = cost ? row.readLow : row.read;
    const rest = cost ? row.otherLow : row.other;
    const format = v => cost ? money(v,v) : number.format(v);
    const heading = element("div");
    heading.append(siteLink("/trends",{model:row.model},row.model),element("span",format(row[metric])));
    const ns = "http://www.w3.org/2000/svg";
    const bar = document.createElementNS(ns,"svg");
    bar.setAttribute("viewBox","0 0 100 1");
    bar.setAttribute("preserveAspectRatio","none");
    bar.setAttribute("aria-hidden","true");
    for (const [start, value, name] of [[0,amount,"cache"],[amount,rest,"rest"]]) {
      const block = document.createElementNS(ns,"rect");
      for (const [key,attr] of Object.entries({x:start/maximum*100,width:value/maximum*100,height:1,class:name})) block.setAttribute(key,attr);
      bar.append(block);
    }
    item.append(heading,bar,element("small","缓存 "+format(amount)+" · 其余 "+format(rest)));
    return item;
  });
  document.getElementById("rank-list").replaceChildren(...(items.length ? items : [element("li","暂无可排行的记录")]));
}
let activeDate = params().get("date") || "";
if (params().get("metric")==="cost" && document.getElementById("day-metric")) document.getElementById("day-metric").value="cost";
function renderCalendar(snapshot) {
  const grid = document.getElementById("calendar");
  const metric = document.getElementById("day-metric").value;
  const localDay = new Date(Date.parse(snapshot.stamp)+8*3600000).toISOString().slice(0,10);
  const end = Date.parse(localDay+"T00:00:00Z");
  const days = Array.from({length:30},(_,i) => {
    const date = new Date(end-(29-i)*86400000);
    return {date:date.toISOString().slice(0,10), weekday:(date.getUTCDay()+6)%7, values:[0,0,0,0,0], logged:false};
  });
  const byDate = new Map(days.map(day=>[day.date,day]));
  for (const [hour,values] of Object.entries(snapshot.series)) {
    const day = byDate.get(hour.slice(0,10));
    if (!day) continue;
    day.logged = true;
    values.forEach((value,i)=>day.values[i]+=value);
  }
  const cost = metric === "cost";
  const amount = d => cost ? d.values[2]+d.values[3] : d.values[0]+d.values[1];
  const maximum = Math.max(1,...days.map(amount));
  if (!byDate.has(activeDate)) activeDate = localDay;
  function select(day) {
    activeDate = day.date;
    for (const button of grid.querySelectorAll("button")) button.setAttribute("aria-pressed",String(button.dataset.date===activeDate));
    const [read,other,readUSD,otherUSD,unpriced] = day.values;
    el("day-title").textContent = day.date + (day.date===localDay ? " · 今天" : "");
    const priced = day.logged && (!unpriced || read+other>unpriced);
    const cards = [["缓存读取",number.format(read)+" tokens",priced ? money(readUSD,readUSD) : "—"],
      ["其余 tokens",number.format(other)+" tokens",priced ? money(otherUSD,otherUSD) : "—"]];
    el("day-values").replaceChildren(...(day.logged ? cards.map(([title,value,price])=>{
      const card = element("div");
      card.append(element("span",title),element("strong",value),element("small","参考估价 "+price));
      return card;
    }) : [element("p","当天暂无带时间戳的本机记录。")]));
    const leaders=dayRows(snapshot,activeDate).filter(r=>r.hasData && (!cost || r.low!=null));
    const key=cost?"low":"total";
    renderLeaders(el("day-mix"),leaders.map(r=>[r.model,r[key]]),cost);
    saveParams({date:activeDate,metric});
    el("day-models").replaceChildren(siteLink("/models",{date:activeDate,sort:cost?"low":"total"},"查看当天模型排行"));
    el("day-coverage").textContent=coverageText(snapshot.total,snapshot.undated,unpriced);
  }
  const focused = grid.contains(document.activeElement) ? document.activeElement.dataset.date : null;
  const cells = Array.from({length:days[0].weekday},()=>element("span"));
  for (const day of days) {
    const button = element("button");
    button.type = "button";
    button.dataset.date = day.date;
    const value = amount(day);
    const unpricedOnly = cost && day.values[4]>0 && day.values[4]===day.values[0]+day.values[1];
    const label = !day.logged ? "无记录" : unpricedOnly ? "未定价" : cost ? money(value,value) : compactCount.format(value);
    button.dataset.level = value ? String(Math.ceil(4*Math.sqrt(value/maximum))) : "0";
    button.setAttribute("aria-label",day.date+" "+label+(day.logged && !cost ? " tokens" : ""));
    button.append(element("strong",day.date.slice(5).replace("-","/")),element("small",label));
    button.addEventListener("click",()=>select(day));
    cells.push(button);
  }
  grid.replaceChildren(...cells);
  select(byDate.get(activeDate));
  if (focused) grid.querySelector('[data-date="'+focused+'"]')?.focus({preventScroll:true});
}
for (const [id,renderPage] of [["day-metric",renderCalendar],["rank-metric",renderRanking]]) {
  document.getElementById(id)?.addEventListener("change",()=>{if (current) renderPage(current);});
}

let dailyCost = false;
function renderDaily(snapshot) {
  const end = Date.parse(snapshot.stamp.slice(0,10)+"T00:00:00Z");
  const days = Array.from({length:14},(_,index)=>{
    const date = new Date(end-(13-index)*86400000).toISOString().slice(0,10);
    const entries = Object.entries(snapshot.series).filter(([hour])=>hour.startsWith(date));
    const values = entries.reduce((sum,[,point])=>sum.map((v,i)=>v+point[i]),[0,0,0,0,0]);
    const [read,other] = dailyCost ? values.slice(2) : values;
    const missing = !entries.length ? "无记录" : dailyCost && values[4] && values[4]===values[0]+values[1] ? "未定价" : "";
    const format = n=>dailyCost ? money(n,n) : number.format(n);
    const text = missing || "缓存 "+format(read)+" · 其余 "+format(other)+(dailyCost?"（谷价）":" tokens");
    return {date,read,other,label:date.slice(5).replace("-","/")+" · "+text};
  });
  const peak = Math.max(...days.map(day=>day.read+day.other),0.000001);
  const detail=el("daily-detail");
  detail.textContent=days[13].label;
  el("daily-bars").replaceChildren(...days.map((day,i)=>{
    const link=siteLink("/models",{date:day.date,sort:dailyCost?"low":"total"},"");
    link.setAttribute("aria-label",day.label);
    const bar=element("span");
    for (const n of [day.other,day.read]) {
      const segment=element("i");
      segment.style.height=(100*n/peak)+"%";
      bar.append(segment);
    }
    link.append(bar,element("small",i%3===0?day.date.slice(5).replace("-","/"):""));
    link.onmouseenter=link.onfocus=()=>detail.textContent=day.label;
    return link;
  }));
}
for (const id of ["daily-count","daily-cost"]) {
  document.getElementById(id)?.addEventListener("click",()=>{
    dailyCost=id==="daily-cost";
    el("daily-count").setAttribute("aria-pressed",String(!dailyCost));
    el("daily-cost").setAttribute("aria-pressed",String(dailyCost));
    if(current) renderDaily(current);
  });
}
