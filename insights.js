"use strict";
function element(tag, value) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  return node;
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
    const label = !day.logged ? "无记录" : unpricedOnly ? "未定价" : cost ? money(value,value) : compact(value);
    button.dataset.level = value ? String(Math.ceil(4*Math.sqrt(value/maximum))) : "0";
    button.setAttribute("aria-label",day.date+" "+label+(day.logged && !cost ? " tokens" : ""));
    button.append(element("strong",day.date.slice(5).replace("-","/")),element("small",label));
    button.addEventListener("click",()=>select(day));
    button.style.animationDelay = cells.length*12+"ms";
    cells.push(button);
  }
  grid.replaceChildren(...cells);
  grid.classList.toggle("enter",grid.dataset.about!==metric);
  grid.dataset.about = metric;
  select(byDate.get(activeDate));
  if (focused) grid.querySelector('[data-date="'+focused+'"]')?.focus({preventScroll:true});
}
document.getElementById("day-metric")?.addEventListener("change",()=>{if (current) renderCalendar(current);});

