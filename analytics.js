"use strict";
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const whole = new Intl.NumberFormat("zh-CN", {style:"percent", maximumFractionDigits:0});
const ease = t => 1 - (1 - t) ** 4;
function compact(n) {
  const [size,unit] = n >= 1e8 ? [1e8," 亿"] : n >= 1e4 ? [1e4," 万"] : [1,""];
  const v = n / size;
  return (size === 1 ? number.format(Math.round(v)) : v >= 100 ? number.format(Math.round(v)) : v.toFixed(v >= 10 ? 1 : 2)) + unit;
}
/* Count a number up or down to its new value. */
const rolling = new WeakMap();
function roll(node, value, format, jump) {
  const last = rolling.get(node) || {shown:0, frame:0};
  cancelAnimationFrame(last.frame);
  const put = v => { last.shown = v; const text = format(v); if (node.textContent !== text) node.textContent = text; };
  rolling.set(node, last);
  if (jump || calm.matches || document.hidden || last.shown === value) return put(value);
  const start = last.shown, began = performance.now();
  const tick = now => {
    const t = Math.min(1, (now - began) / 750);
    put(t < 1 ? start + (value - start) * ease(t) : value);
    if (t < 1) last.frame = requestAnimationFrame(tick);
  };
  last.frame = requestAnimationFrame(tick);
}
/* Slide the highlight of every segmented control to its pressed button. */
function slideMarks() {
  for (const group of document.querySelectorAll(".seg")) {
    let mark = group.querySelector(":scope > i");
    if (!mark) { mark = part("i",""); mark.setAttribute("aria-hidden","true"); group.prepend(mark); }
    const on = group.querySelector("[aria-pressed=true]");
    mark.style.opacity = on ? 1 : 0;
    if (!on) continue;
    mark.style.width = on.offsetWidth + "px";
    mark.style.transform = "translateX(" + on.offsetLeft + "px)";
  }
}
addEventListener("resize", slideMarks);
addEventListener("load", () => { slideMarks(); requestAnimationFrame(() => document.documentElement.classList.add("ready")); });
function params() {return new URLSearchParams(location.search);}
function saveParams(values) {
  const url = new URL(location.href);
  for (const [key,value] of Object.entries(values)) {
    url.searchParams.delete(key);
    for (const item of [].concat(value || [])) if (item) url.searchParams.append(key,item);
  }
  if (url.href!==location.href) history.replaceState(null,"",url);
}
function siteLink(path, values, label) {
  const link = document.createElement("a");
  link.href = path+"?"+new URLSearchParams(values);
  link.textContent = label;
  return link;
}
function coverageText(total,undated,unpriced) {
  const dated = total-undated;
  return "累计可定位日期 "+number.format(dated)+" tokens"+(total ? "（"+pct.format(dated/total)+"）" : "")+
    " · 仅计入累计 "+number.format(undated)+" tokens · 所选区间未定价 "+number.format(unpriced)+" tokens";
}
function dayRows(snapshot,date) {
  return snapshot.rows.map(row=>{
    const points = Object.entries(snapshot.modelSeries[row.model]).filter(([hour])=>hour.startsWith(date+"T"));
    const sums = points.reduce((s,[,p])=>s.map((v,i)=>v+p[i]),[0,0,0,0,0]);
    const [read,other,cache,rest] = sums;
    const priced = points.length>0 && row.low!=null && (!sums[4] || read+other>sums[4]);
    const multiplier = row.basis==="峰谷价" ? 2 : 1;
    return {...row,read,other,total:read+other,hasData:points.length>0,
      undetailed:row.low!=null?sums[4]:0,
      readLow:priced?cache:null,readHigh:priced?cache*multiplier:null,
      otherLow:priced?rest:null,otherHigh:priced?rest*multiplier:null,
      low:priced?cache+rest:null,high:priced?(cache+rest)*multiplier:null,
      basis:!points.length?"当天无记录":row.low!=null&&!priced?"无明细 · 未定价":row.basis};
  });
}
function renderChange(snapshot,range,names) {
  const section = el("period-change");
  if (!snapshot.periods?.[range]) return;
  const [now,prior] = snapshot.periods[range];
  const models = snapshot.rows.filter(r=>!names.length || names.includes(r.model));
  const empty = [0,0,0,0,0];
  const rows = models.map(row=>{
    const a = now[row.model] || empty, b = prior[row.model] || empty;
    return {name:row.model,priced:row.low!=null,active:a!==empty||b!==empty,
      current:a[2]+a[3],prior:b[2]+b[3],cache:a[2]-b[2],rest:a[3]-b[3],unpriced:a[4],oldUnpriced:b[4]};
  }).filter(r=>r.active).sort((a,b)=>Math.abs(b.cache+b.rest)-Math.abs(a.cache+a.rest));
  const sum = key=>rows.reduce((v,r)=>v+r[key],0);
  const signed = v=>(v>0?"+":v<0?"−":"")+money(Math.abs(v),Math.abs(v));
  const currentUSD = sum("current"), priorUSD = sum("prior");
  const cutoff = new Date(snapshot.cutoff);
  const days = range==="today"?1:Number(range);
  const dateLabel = offset=>new Date(+cutoff+8*3600000-offset*86400000).toISOString().slice(0,10);
  const clock = new Intl.DateTimeFormat("en-GB",{timeZone:"Etc/GMT-8",hour:"2-digit",minute:"2-digit",second:"2-digit"}).format(cutoff);
  el("period-bounds").textContent = dateLabel(days-1)+" 至 "+dateLabel(0)+"，对比 "+dateLabel(2*days-1)+" 至 "+dateLabel(days)+"，两期均截至末日 "+clock+"。仅精确到小时的记录在末个未满小时内不参与环比。";
  const valued = rows.some(r=>r.priced);
  el("period-summary").textContent = valued ? "本期 "+money(currentUSD,currentUSD)+" · 上期 "+money(priorUSD,priorUSD)+" · 差额 "+signed(currentUSD-priorUSD)+(priorUSD?"（"+pct.format((currentUSD-priorUSD)/priorUSD)+"）":"（上期为零）") : "所选范围暂无可估价记录";
  el("period-unpriced").textContent = "未定价用量 · 本期 "+number.format(sum("unpriced"))+" tokens · 上期 "+number.format(sum("oldUnpriced"))+" tokens";
  const body = section.querySelector("tbody");
  body.replaceChildren(...rows.map(r=>{
    const tr = document.createElement("tr");
    for(const value of [r.name,...[r.current,r.prior].map(v=>r.priced?money(v,v):"—"),...[r.cache,r.rest,r.cache+r.rest].map(v=>r.priced?signed(v):"—")]){
      const cell = document.createElement("td"); cell.textContent=value; tr.append(cell);
    }
    return tr;
  }));
}

const preference = matchMedia("(prefers-color-scheme: dark)");
function applyAppearance(mode) {
  if (!["light","dark","system"].includes(mode)) mode="system";
  const root=document.documentElement;
  root.dataset.mode=mode;
  root.dataset.theme=mode==="system" ? (preference.matches?"dark":"light") : mode;
  for (const button of document.querySelectorAll("button[data-mode]")) {
    button.setAttribute("aria-pressed",String(button.dataset.mode===mode));
  }
}
function loadAppearance() {
  let mode="system";
  try { mode=localStorage.getItem("monitor-theme"); } catch {}
  applyAppearance(mode);
}
loadAppearance();
preference.addEventListener("change",()=>applyAppearance(document.documentElement.dataset.mode));
window.addEventListener("storage",event=>{
  if(event.key==="monitor-theme" || event.key===null) loadAppearance();
});
window.addEventListener("pageshow",loadAppearance);
document.addEventListener("DOMContentLoaded",()=>{
  applyAppearance(document.documentElement.dataset.mode);
  for(const button of document.querySelectorAll("button[data-mode]")){
    button.onclick=()=>{
      const change=()=>{applyAppearance(button.dataset.mode);slideMarks();};
      if(document.startViewTransition && !calm.matches) document.startViewTransition(change); else change();
      try {localStorage.setItem("monitor-theme",button.dataset.mode);} catch {}
    };
  }
});

function part(tag,className,text) {
  const node=document.createElement(tag);
  node.className=className;
  if(text!=null) node.textContent=text;
  return node;
}
function meterBar(fraction,label,type="share") {
  const track=part("span","meter "+type);
  track.title=label;
  const bar=part("i","");
  bar.style.width=Math.max(0,Math.min(100,fraction*100))+"%";
  track.append(bar);
  return track;
}
function splitBar(cache,rest,label) {
  const track=part("span","bar");
  track.title=label;
  for(const share of [cache,rest]) { const piece=part("i",""); piece.style.width=share*100+"%"; track.append(piece); }
  return track;
}
/* One strip for all sources. Elements stay, so widths glide when a new sample arrives. */
function renderClientMix(clients,total) {
  const container=el("client-mix");
  if(!total) { container.replaceChildren(); return; }
  if(container.children.length!==2) container.replaceChildren(part("div","strip"),part("ul","strip-key"));
  const [strip,key]=container.children;
  const have=new Map([...strip.children].map(n=>[n.dataset.name,n]));
  const pieces=clients.map(([name,row],index)=>{
    const piece=have.get(name)||part("i","");
    piece.dataset.name=name;
    piece.title=name;
    piece.style.flexGrow=(row.read+row.other)/total;
    piece.style.background="var(--series"+index%8+")";
    return piece;
  });
  if(pieces.length!==strip.children.length || pieces.some((p,i)=>strip.children[i]!==p)) strip.replaceChildren(...pieces);
  key.replaceChildren(...clients.map(([name,row],index)=>{
    const share=(row.read+row.other)/total, item=part("li",""), dot=part("i","");
    dot.style.background="var(--series"+index%8+")";
    item.append(dot,part("span","",name),part("strong","",share>0 && share<.0001?"<0.01%":pct.format(share)));
    return item;
  }));
}
function renderLeaders(container,items,cost) {
  const top=items.filter(([,value])=>value>0).sort((a,b)=>b[1]-a[1]).slice(0,3);
  container.replaceChildren();
  if(!top.length) return;
  container.append(part("h3","",cost?"当天费用排行 · 谷价":"当天用量排行"));
  for(const [model,value] of top){
    const row=part("div","leader");
    row.append(siteLink("/trends",{model,range:"30"},model),meterBar(value/top[0][1],model,"rate"),
      part("span","",cost?money(value,value):number.format(value)));
    container.append(row);
  }
}
function renderDelta(entries) {
  const container=el("audit-chart");
  const changes=entries.map(([name,m])=>[name,m.read+m.other]).filter(([,n])=>n!==0)
    .sort((a,b)=>Math.abs(b[1])-Math.abs(a[1])).slice(0,6);
  container.replaceChildren();
  if(!changes.length) return;
  container.append(part("h3","","净变化最大的模型 · tokens"));
  for (const [name,value] of changes) {
    const row=part("div","leader");
    const bar=meterBar(Math.abs(value/changes[0][1])/2,name,"delta "+(value<0?"negative":"positive"));
    row.append(part("span","",name),bar,part("strong","",changeCount(value)));
    container.append(row);
  }
}

function renderRhythm(snapshot,range,names) {
  const grid=el("rhythm");
  const offset=Number(el("rhythm-metric").value);
  const end=Date.parse(snapshot.stamp.slice(0,10)+"T00:00:00Z");
  const series=names.length?names.map(n=>snapshot.modelSeries[n]):[snapshot.series];
  const length=range==="today"?1:Number(range);
  const dates=Array.from({length},(_,i)=>new Date(end-(length-i-1)*86400000).toISOString().slice(0,10));
  const cells=dates.flatMap(date=>Array.from({length:24},(_,i)=>{
    const hour=String(i).padStart(2,"0");
    const key=date+"T"+hour+"+08:00";
    const points=series.map(s=>s[key]).filter(Boolean);
    const values=points.reduce((s,p)=>s.map((v,j)=>v+p[j]),[0,0,0,0,0]);
    const future=date===snapshot.stamp.slice(0,10) && hour>snapshot.stamp.slice(11,13);
    const unknown=offset && values[4]>0 && values[4]===values[0]+values[1];
    const amount=values[offset]+values[offset+1];
    const fmt=n=>offset?money(n,n):number.format(n);
    const note=future?"尚未到达":!points.length?"无记录":unknown?"未定价":
      "缓存 "+fmt(values[offset])+" · 其余 "+fmt(values[offset+1])+(offset?"":" tokens")+
      (offset&&values[4]?" · 未定价 "+number.format(values[4])+" tokens":"");
    return {date,hour,amount,future,label:date.slice(5)+" "+hour+":00 · "+note};
  }));
  const peak=cells.reduce((best,c)=>c.amount>best.amount?c:best);
  const detail=el("rhythm-detail");
  detail.textContent=peak.amount?"峰值 "+peak.label:"本区间暂无正值";
  const fragment=document.createDocumentFragment();
  fragment.append(part("span","",""));
  for(let i=0;i<24;i++) fragment.append(part("span","",i%3===0?String(i).padStart(2,"0"):""));
  for(const cell of cells){
    if(cell.hour==="00") fragment.append(part("span","",cell.date.slice(5)));
    const tile=part("button","tile");
    tile.type="button";
    tile.disabled=cell.future;
    tile.setAttribute("aria-label",cell.label);
    tile.title=cell.label;
    tile.style.animationDelay=(Number(cell.hour)*14+dates.indexOf(cell.date)*8)+"ms";
    if(cell.amount>0) tile.dataset.level=String(Math.ceil(Math.sqrt(cell.amount/peak.amount)*5));
    tile.onmouseenter=tile.onfocus=tile.onclick=()=>detail.textContent=cell.label;
    fragment.append(tile);
  }
  grid.replaceChildren(fragment);
  const about=[range,offset,...names].join();
  grid.classList.toggle("enter",grid.dataset.about!==about);
  grid.dataset.about=about;
}
