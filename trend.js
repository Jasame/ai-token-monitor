"use strict";
const UNKNOWN = "(none)";
const tokenTrend = (() => {
  const byId = id => document.getElementById(id);
  const selector = byId("trend-point");
  const modelSelect = byId("trend-model");
  const compareSelect = byId("trend-compare");
  const compareControl = byId("trend-compare-control");
  const comparisonList = byId("trend-comparisons");
  const modelLegend = byId("trend-model-legend");
  const dimSelect = byId("trend-dim");
  const charts = [byId("trend-usage"), byId("trend-cost")];
  const ns = "http://www.w3.org/2000/svg";
  const short = new Intl.NumberFormat(locale, {notation:"compact", maximumFractionDigits:1});
  const palette = Array.from({length:8},(_,i)=>"var(--series"+i+")");
  let blend = 1, frame = 0, about = "";
  const before = [new Map(),new Map()], drawn = [new Map(),new Map()];
  let snapshot, range = null, filled = "", points = [], frames = [], selected = [], comparisons = [];

  function colorFor(index) {
    return palette[index] || "hsl(" + Math.round((index - palette.length) * 137.508 % 360) + " 65% var(--tone))";
  }

  function compareOptions() {
    const base = modelSelect.value;
    compareControl.hidden = !base;
    comparisonList.hidden = !base || !comparisons.length;
    const options = [...modelSelect.options]
      .filter(option=>option.value && option.value!==base && !comparisons.includes(option.value));
    compareSelect.replaceChildren(new Option(t("选择要对比的"),""),
      ...options.map(option=>new Option(option.text,option.value)));
    compareSelect.disabled = !options.length;
  }

  function showComparisons() {
    comparisonList.replaceChildren(...comparisons.map(name=>{
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = labelOf(dimSelect.value,name) + " ×";
      button.setAttribute("aria-label",t("移除 {0}", labelOf(dimSelect.value,name)));
      button.addEventListener("click",()=>{
        comparisons=comparisons.filter(model=>model!==name);
        refresh(false);
        compareSelect.focus();
      });
      return button;
    }));
  }

  function showLegend() {
    modelLegend.hidden = selected.length < 2;
    modelLegend.replaceChildren(...selected.map(({name,color,priced,available})=>{
      const item = document.createElement("li");
      const mark = node("svg",{width:11,height:11,"aria-hidden":"true"});
      mark.append(node("circle",{cx:5.5,cy:5.5,r:5,fill:color}));
      item.append(mark, labelOf(dimSelect.value,name) + (!available ? t("（暂无记录）") : priced ? "" : t("（未定价）")));
      return item;
    }));
  }

  function buckets(series) {
    const n = range.to-range.from+1, grain = n<=2 ? "hour" : n<=120 ? "day" : n<=750 ? "week" : "month";
    const list = slices(range.from,range.to,grain).filter(([start])=>start<=snapshot.today*24+snapshot.hour);
    let i = 0;
    const entries = [...series].sort((a,b)=>a[0]-b[0]).filter(([h])=>h>=range.from*24);
    return list.map(slice=>{
      const values = [0,0,0,0,0];
      while (i<entries.length && entries[i][0]<slice[1]) addUp(values,entries[i++][1]);
      return {label: grain==="hour" ? (n>1 ? tinyDay(Math.floor(slice[0]/24))+" " : "")+clock(slice[0]%24) : tinyDay(slice[0]/24), name:sliceName(slice), values};
    });
  }

  function node(name, attrs, content) {
    const n = document.createElementNS(ns,name);
    Object.entries(attrs).forEach(([k,v]) => n.setAttribute(k,v));
    if (content !== undefined) n.textContent = content;
    return n;
  }

  function draw(chart, cost, active) {
    const width = Math.max(240, chart.clientWidth);
    const height = 218, left = 58, right = 16, top = 13, bottom = 189;
    const plot = width - left - right;
    chart.setAttribute("viewBox", "0 0 " + width + " " + height);
    chart.replaceChildren();
    const tracks = selected.filter(model=>model.available && (!cost || model.priced));
    if (!tracks.length) {
      chart.append(node("text",{x:width/2,y:height/2,"text-anchor":"middle"},t(selected.every(model=>!model.available) ? "所选时间没有记录" : "所选模型没有参考价格")));
      return {left,plot,width};
    }
    const offset = cost ? 2 : 0;
    const peak = Math.max(0, ...tracks.flatMap(model =>
      model.points.flatMap(p=>p.values.slice(offset,offset+2))));
    const stepScale = 10 ** Math.floor(Math.log10(peak ? peak / 4 : 1));
    const step = [1,2,2.5,5,10].find(n=>n*stepScale >= peak/4) * stepScale;
    const max = step * 4;
    const past = before[cost?1:0], keep = drawn[cost?1:0];
    if (blend===1) keep.clear();
    const sample = (list,f) => { const at=f*(list.length-1), i=Math.floor(at); return list[i]+((list[i+1]??list[i])-list[i])*(at-i); };
    const heights = (key,values) => {
      const goal = values.map(v=>v/max);
      const old = past.get(key) || [0];
      const now = blend===1 ? goal : goal.map((v,i)=>{ const a=sample(old,goal.length>1?i/(goal.length-1):0); return a+(v-a)*blend; });
      keep.set(key,now);
      return now;
    };
    const x = i => left + (points.length === 1 ? plot / 2 : plot * i / (points.length - 1));
    const y = value => bottom - (bottom - top) * value / max;
    for (let i=0;i<=4;i++) {
      const py = y(step*i);
      chart.append(node("line",{x1:left,x2:width-right,y1:py,y2:py,class:"grid"}),
        node("text",{x:left-7,y:py+4,"text-anchor":"end"},(cost ? "$" : "") + short.format(step*i)));
    }
    const ticks = Math.min(points.length, width < 400 ? 4 : 6);
    const indices = Array.from({length:ticks},(_,k)=>ticks===1 ? 0 : Math.round(k*(points.length-1)/(ticks-1)));
    indices.forEach(i => {
      const align = points.length===1 ? "middle" : i===0 ? "start" : i===points.length-1 ? "end" : "middle";
      chart.append(node("text",{x:x(i),y:211,"text-anchor":align},points[i].label));
    });
    chart.append(node("line",{x1:x(active),x2:x(active),y1:top,y2:bottom,class:"selection"}));
    for (const model of tracks) {
      for (const [index, style] of [[offset,"cache"],[offset+1,"rest"]]) {
        const color = selected.length > 1 ? model.color : style === "cache" ? palette[0] : palette[3];
        const shape = heights(model.name+style,model.points.map(p=>p.values[index])).map(v=>v*max);
        const path = shape.map((v,i)=>x(i)+","+y(v)).join(" ");
        if (selected.length===1 && style==="cache" && points.length>1)
          chart.append(node("polygon",{points:x(0)+","+bottom+" "+path+" "+x(points.length-1)+","+bottom,class:"area",fill:color}));
        const line = node("polyline",{
          points:path,
          class:"series " + style,stroke:color
        });
        if (style === "rest") line.setAttribute("stroke-dasharray","6 3");
        const dot = node("circle",{
          cx:x(active),cy:y(shape[active]),r:4,fill:color
        });
        chart.append(line,dot);
      }
    }
    return {left,plot,width};
  }

  function showPoint() {
    if (!points.length) return;
    const active = Number(selector.value);
    frames = charts.map((chart,i)=>draw(chart,i===1,active));
    const label = points[active].name;
    selector.setAttribute("aria-valuetext",label);
    const output = byId("trend-values");
    output.replaceChildren();
    for (const model of selected) {
      const [cache,other,cacheUSD,otherUSD] = model.points[active].values;
      const detail = document.createElement("span");
      const title = label + (selected.length>1 ? " · " + labelOf(dimSelect.value,model.name) : "");
      detail.textContent = !model.available ? title + " · " + t("没有记录") : title +
        " · " + t("缓存 {0} · 其余 {1}", number.format(cache) + (model.priced ? " / " + money(cacheUSD) : ""),
          number.format(other) + (model.priced ? " / " + money(otherUSD) : "")) + (model.priced ? "" : " · " + t("未定价"));
      output.append(detail);
    }
  }

  function refresh(reset) {
    if (!snapshot || !range) return;
    const priorLabel = points[Number(selector.value)]?.name;
    const wasLast = Number(selector.value) === points.length - 1;
    const dim = dimSelect.value, model = modelSelect.value;
    const names = model ? [model,...comparisons] : [""];
    const real = name => name === UNKNOWN ? "" : name;
    selected = names.map((name,index)=>{
      const series = hourly(snapshot,name ? {[dim]:real(name)} : null), list = buckets(series);
      return {name:real(name), color:colorFor(index), points:list, available:list.some(p=>p.values.some(Boolean)),
        priced:!name || dim!=="model" || snapshot.rows.find(row=>row.model===name)?.low != null};
    });
    points = selected[0].points;
    if (!points.length) return;
    compareOptions();
    showComparisons();
    showLegend();
    const priorIndex = points.findIndex(p=>p.name===priorLabel);
    selector.max=points.length-1;
    selector.value=reset || wasLast || priorIndex<0 ? points.length-1 : priorIndex;
    selector.disabled=points.length<=1;
    const n = range.to-range.from+1;
    byId("trend-period").textContent = timeRange.label(range)+" · "+t(n<=2 ? "按小时" : n<=120 ? "按日" : n<=750 ? "按周" : "按月")+" · "+snapshot.zone;
    const unpriced = selected.reduce((sum,m)=>m.points.reduce((subtotal,p)=>subtotal+p.values[4],sum),0);
    const undated = snapshot.loose.filter(f=>!model || names.map(real).includes(f.k[DIMS[dim]])).reduce((sum,f)=>sum+f.v[0]+f.v[1],0);
    saveParams({model:"",project:"",client:"",[dim]:model,compare:comparisons});
    const chosen = model ? names.map(real) : [];
    renderRhythm(snapshot,range,dim,chosen);
    renderChange(snapshot,range,dim,chosen);
    byId("trend-note").textContent = t("没有记录的时段按 0 显示。费用按用量发生当天的价格计算，DeepSeek 按谷价。")+coverageText(snapshot,undated,unpriced);
    const next = [range.from,range.to,dim,...names].join()+snapshot.stamp;
    if (next===about || calm.matches || document.hidden) { blend=1; about=next; showPoint(); return; }
    about = next;
    cancelAnimationFrame(frame);
    drawn.forEach((m,i)=>before[i]=new Map(m));
    const began = performance.now();
    const tick = now => {
      const t = Math.min(1,(now-began)/650);
      blend = t<1 ? ease(Math.max(0,t)) : 1;
      showPoint();
      if (t<1) frame = requestAnimationFrame(tick);
    };
    tick(began);
  }

  byId("rhythm-metric").addEventListener("change",()=>refresh(false));
  selector.addEventListener("input",showPoint);
  modelSelect.addEventListener("change",()=>{
    comparisons=modelSelect.value ? comparisons.filter(name=>name!==modelSelect.value) : [];
    refresh(false);
  });
  compareSelect.addEventListener("change",()=>{
    if (!compareSelect.value) return;
    comparisons.push(compareSelect.value);
    refresh(false);
  });
  dimSelect.addEventListener("change",()=>{ comparisons=[]; fill(""); refresh(true); });
  timeRange.onChange(next=>{ range=next; refresh(true); });
  /* Names of the chosen dimension, most used first. */
  function fill(wanted) {
    const dim = dimSelect.value, totals = new Map();
    for (const f of [...snapshot.facts,...snapshot.loose]) totals.set(f.k[DIMS[dim]],(totals.get(f.k[DIMS[dim]])||0)+f.v[0]+f.v[1]);
    const names = [...totals].sort((a,b)=>b[1]-a[1]).map(([name])=>name);
    const label = {model:"全部 {0} 个模型",project:"全部 {0} 个项目",client:"全部 {0} 个工具"}[dim];
    modelSelect.replaceChildren(new Option(t(label,names.length),""),...names.map(name=>new Option(labelOf(dim,name),name||UNKNOWN)));
    const has = name => names.includes(name===UNKNOWN?"":name);
    modelSelect.value = wanted && has(wanted) ? wanted : "";
    comparisons = modelSelect.value ? comparisons.filter(name=>has(name) && name!==modelSelect.value) : [];
    modelSelect.disabled = false;
    filled = dim+names.length;
  }
  for (const type of ["pointerdown","pointermove"]) charts.forEach((chart,index)=>chart.addEventListener(type,e=>{
    if (points.length<2) return;
    const {left,plot,width}=frames[index];
    const box=chart.getBoundingClientRect();
    const fraction=((e.clientX-box.left)*width/box.width-left)/plot;
    const pick=String(Math.round(Math.max(0,Math.min(1,fraction))*(points.length-1)));
    if (pick===selector.value) return;
    selector.value=pick;
    showPoint();
  }));
  new ResizeObserver(showPoint).observe(byId("trend-usage"));
  return {update(data){
    const first = !snapshot;
    snapshot=data;
    range=timeRange.get();
    if (first) {
      const query = params();
      dimSelect.value = Object.keys(DIMS).find(d=>query.get(d)) || "model";
      comparisons = [...new Set(query.getAll("compare"))];
      fill(query.get(dimSelect.value));
    } else if (filled!==dimSelect.value+new Set([...data.facts,...data.loose].map(f=>f.k[DIMS[dimSelect.value]])).size) fill(modelSelect.value);
    refresh(false);
  }};
})();

function renderRhythm(snapshot,range,dim,names) {
  const grid=el("rhythm"), usd=el("rhythm-metric").value==="2", unit=usd?"usd":"tokens";
  const n=range.to-range.from+1, byWeek=n>31;
  const series=new Map();
  for(const f of snapshot.facts) if(f.h>=range.from*24 && f.h<(range.to+1)*24 && (!names.length || names.includes(f.k[DIMS[dim]]))) {
    const key=byWeek?weekdayOf(Math.floor(f.h/24))*24+f.h%24:f.h;
    series.set(key,addUp(series.get(key)||[0,0,0,0,0],f.v));
  }
  const rows=byWeek?Array.from({length:7},(_,i)=>i):Array.from({length:n},(_,i)=>range.from+i);
  const cells=rows.flatMap(row=>Array.from({length:24},(_,h)=>{
    const p=series.get(row*24+h), amount=p?useOf(p,unit):0, future=!byWeek && row*24+h>snapshot.today*24+snapshot.hour;
    const fmt=v=>usd?money(v):number.format(v), unknown=usd && p && p[4]>0 && p[4]===p[0]+p[1];
    const note=future?t("尚未到达"):!p?t("没有记录"):unknown?t("未定价"):t("缓存 {0} · 其余 {1}",fmt(p[usd?2:0]),fmt(p[usd?3:1]));
    return {row,h,amount,future,label:(byWeek?weekName(4+row):tinyDay(row))+" "+clock(h)+" · "+note};
  }));
  const peak=cells.reduce((best,c)=>c.amount>best.amount?c:best,cells[0]);
  const detail=el("rhythm-detail");
  detail.textContent=peak.amount?t("最忙的时段：{0}",peak.label):t("这段时间没有记录。");
  const fragment=document.createDocumentFragment();
  fragment.append(part("span","",""));
  for(let i=0;i<24;i++) fragment.append(part("span","",i%3===0?String(i).padStart(2,"0"):""));
  for(const cell of cells){
    if(!cell.h) fragment.append(part("span","",byWeek?weekName(4+cell.row):tinyDay(cell.row)));
    const tile=part("button","tile");
    tile.type="button";
    tile.disabled=cell.future;
    tile.setAttribute("aria-label",cell.label);
    tile.style.animationDelay=(cell.h*14+rows.indexOf(cell.row)*8)+"ms";
    if(cell.amount>0) tile.dataset.level=String(Math.ceil(Math.sqrt(cell.amount/peak.amount)*5));
    tile.onmouseenter=tile.onfocus=tile.onclick=()=>detail.textContent=cell.label;
    fragment.append(tile);
  }
  grid.replaceChildren(fragment);
  el("rhythm-about").textContent=t(byWeek?"超过 31 天时按星期合计，每格一小时，颜色越鲜明数值越高。":"每格一小时，颜色越鲜明数值越高。");
  const about=[range.from,range.to,unit,dim,...names].join();
  grid.classList.toggle("enter",grid.dataset.about!==about);
  grid.dataset.about=about;
}
function renderChange(snapshot,range,dim,names) {
  const n=range.to-range.from+1, {now,before,until}=versus(snapshot,range.from,range.to,dim,null), zero=[0,0,0,0,0];
  const keys=[...new Set([...now.keys(),...before.keys()])].filter(k=>!names.length || names.includes(k));
  const rows=keys.map(name=>{
    const a=now.get(name)||zero,b=before.get(name)||zero;
    return {name,priced:dim!=="model"||snapshot.rows.find(r=>r.model===name)?.low!=null,now:a[2]+a[3],before:b[2]+b[3],cache:a[2]-b[2],rest:a[3]-b[3],unpriced:a[4],old:b[4]};
  }).sort((a,b)=>Math.abs(b.cache+b.rest)-Math.abs(a.cache+a.rest));
  const sum=key=>rows.reduce((v,r)=>v+r[key],0), signed=v=>(v>0?"+":v<0?"−":"")+money(Math.abs(v));
  const a=sum("now"),b=sum("before"), span=(x,y)=>x===y?fullDay(x):fullDay(x)+" – "+fullDay(y);
  el("period-bounds").textContent=t("{0} 对比 {1}，两段都截至最后一天的 {2}。",span(range.from,range.to),span(range.from-n,range.to-n),until)+(range.from-n<snapshot.first?t("更早的时间没有记录，对比可能不完整。"):"");
  el("period-summary").textContent=rows.some(r=>r.priced)?t("这段 {0} · 之前 {1} · 相差 {2}",money(a),money(b),signed(a-b))+(b?" ("+pct.format((a-b)/b)+")":""):t("所选范围没有可估价的记录");
  el("period-unpriced").textContent=sum("unpriced")+sum("old")?t("未定价用量：这段 {0} tokens，之前 {1} tokens",number.format(sum("unpriced")),number.format(sum("old"))):"";
  el("period-change").querySelector("tbody").replaceChildren(...rows.slice(0,40).map(r=>{
    const tr=part("tr","");
    for(const value of [labelOf(dim,r.name),...[r.now,r.before].map(v=>r.priced?money(v):"—"),...[r.cache,r.rest,r.cache+r.rest].map(v=>r.priced?signed(v):"—")]) tr.append(part("td","",value));
    return tr;
  }));
}
