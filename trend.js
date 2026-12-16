"use strict";
const tokenTrend = (() => {
  const byId = id => document.getElementById(id);
  const selector = byId("trend-point");
  const modelSelect = byId("trend-model");
  const compareSelect = byId("trend-compare");
  const compareControl = byId("trend-compare-control");
  const comparisonList = byId("trend-comparisons");
  const modelLegend = byId("trend-model-legend");
  const buttons = [...document.querySelectorAll("[data-range]")];
  const charts = [byId("trend-usage"), byId("trend-cost")];
  const ns = "http://www.w3.org/2000/svg";
  const short = new Intl.NumberFormat("zh-CN", {notation:"compact", maximumFractionDigits:1});
  const count = new Intl.NumberFormat("zh-SG");
  const usd = new Intl.NumberFormat("en-US", {style:"currency", currency:"USD"});
  const zero = () => [0,0,0,0,0];
  const hourMs = 3600000, dayMs = 24 * hourMs;
  const palette = Array.from({length:8},(_,i)=>"var(--series"+i+")");
  let blend = 1, frame = 0, about = "";
  const before = [new Map(),new Map()], drawn = [new Map(),new Map()];
  let snapshot, range = "today", points = [], frames = [], selected = [], comparisons = [];

  function colorFor(index) {
    return palette[index] || "hsl(" + Math.round((index - palette.length) * 137.508 % 360) + " 65% var(--tone))";
  }

  function compareOptions() {
    const base = modelSelect.value;
    compareControl.hidden = !base;
    comparisonList.hidden = !base || !comparisons.length;
    const options = [...modelSelect.options]
      .filter(option=>option.value && option.value!==base && !comparisons.includes(option.value));
    compareSelect.replaceChildren(new Option("选择具体版本",""),
      ...options.map(option=>new Option(option.text,option.value)));
    compareSelect.disabled = !options.length;
  }

  function showComparisons() {
    comparisonList.replaceChildren(...comparisons.map(name=>{
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = name + " ×";
      button.setAttribute("aria-label","移除 " + name);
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
      item.append(mark, name + (!available ? "（暂无记录）" : priced ? "" : "（未定价）"));
      return item;
    }));
  }

  function buckets(data, interval, series) {
    const local = new Date(Date.parse(data.stamp) + 8 * hourMs);
    const iso = local.toISOString();
    const midnight = Date.parse(iso.slice(0,10) + "T00:00:00Z");
    const today = interval === "today";
    const length = today ? local.getUTCHours() + 1 : Number(interval);
    return Array.from({length}, (_,i) => {
      const at = new Date(midnight + (today ? i * hourMs : (i + 1 - length) * dayMs)).toISOString();
      const date = at.slice(0,10);
      const hour = at.slice(11,13);
      const values = today ? (series[date + "T" + hour + "+08:00"] || zero()) :
        Array.from({length:24}, (_,h) => series[date + "T" + String(h).padStart(2,"0") + "+08:00"])
          .filter(Boolean).reduce((sum, row) => sum.map((v,j) => v + row[j]), zero());
      return {label: today ? hour + ":00" : date.slice(5).replace("-","/"), values};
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
      chart.append(node("text",{x:width/2,y:height/2,"text-anchor":"middle"},selected.every(model=>!model.available) ? "所选模型暂无本机记录" : "所选模型暂无 API 参考估价"));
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
    const {label} = points[active];
    selector.setAttribute("aria-valuetext",label);
    const output = byId("trend-values");
    output.replaceChildren();
    for (const model of selected) {
      const [cache,other,cacheUSD,otherUSD] = model.points[active].values;
      const detail = document.createElement("span");
      const title = label + (selected.length>1 ? " · " + model.name : "");
      detail.textContent = !model.available ? title + " · 暂无本机记录" : title +
        " · 缓存 " + count.format(cache) + " tokens" + (model.priced ? " / " + usd.format(cacheUSD) : "") +
        " · 其余 " + count.format(other) + " tokens" + (model.priced ? " / " + usd.format(otherUSD) : " · 未定价");
      output.append(detail);
    }
  }

  function refresh(reset) {
    if (!snapshot?.series) return;
    const priorLabel = points[Number(selector.value)]?.label;
    const wasLast = Number(selector.value) === points.length - 1;
    const model = modelSelect.value;
    if (model && !snapshot.modelSeries?.[model]) return;
    const names = model ? [model,...comparisons] : [""];
    selected = names.map((name,index)=>({
      name, color: colorFor(index),
      available: name ? snapshot.rows.find(row=>row.model===name)?.hasData !== false :
        snapshot.rows.some(row=>row.hasData !== false),
      priced: !name || snapshot.rows.find(row=>row.model===name)?.low != null,
      points:buckets(snapshot,range,name ? snapshot.modelSeries[name] : snapshot.series)
    }));
    points = selected[0].points;
    compareOptions();
    showComparisons();
    showLegend();
    const priorIndex = points.findIndex(p=>p.label===priorLabel);
    selector.max=points.length-1;
    selector.value=reset || wasLast || priorIndex<0 ? points.length-1 : priorIndex;
    selector.disabled=points.length<=1;
    byId("trend-period").textContent = range === "today"
      ? "UTC+8 · 按小时 · 包含当前未结束时段"
      : "UTC+8 · 按日 · 含今天未结束时段";
    const unpriced = selected.reduce((sum,m)=>m.points.reduce((subtotal,p)=>subtotal+p.values[4],sum),0);
    const notes = ["无日志记录的时段按 0 显示。费用按当前参考费率回算，DeepSeek 按谷价。"];
    const undated = model ? names.reduce((sum,name)=>sum+(snapshot.modelUndated?.[name] || 0),0) : snapshot.undated;
    const total = model ? snapshot.rows.filter(row=>names.includes(row.model)).reduce((s,r)=>s+r.total,0) : snapshot.total;
    notes.push(coverageText(total,undated,unpriced));
    saveParams({model,compare:comparisons,range});
    renderRhythm(snapshot,range,model?names:[]);
    renderChange(snapshot,range==="today"?"1":range,model?names:[]);
    byId("trend-note").textContent = notes.join("");
    const next = [range,...names].join()+snapshot.stamp;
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
  buttons.forEach(button=>button.addEventListener("click",()=>{
    range=button.dataset.range;
    buttons.forEach(b=>b.setAttribute("aria-pressed",String(b===button)));
    slideMarks();
    refresh(true);
  }));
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
    snapshot=data;
    const changed = data.rows.length !== modelSelect.options.length-1 ||
      [...modelSelect.options].slice(1).some(option=>!Object.hasOwn(data.modelSeries,option.value));
    if (data.modelSeries && (modelSelect.disabled || changed)) {
      const aliases = data.rows.map(row=>row.model).sort((a,b)=>a.localeCompare(b));
      modelSelect.replaceChildren(new Option("全部 "+aliases.length+" 个模型",""));
      aliases.forEach(name=>modelSelect.add(new Option(name,name)));
      const query = params();
      modelSelect.value = aliases.includes(query.get("model")) ? query.get("model") : "";
      comparisons = modelSelect.value ? [...new Set(query.getAll("compare"))].filter(n=>aliases.includes(n)&&n!==modelSelect.value) : [];
      range = ["7","30"].includes(query.get("range")) ? query.get("range") : "today";
      buttons.forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.range===range)));
      modelSelect.disabled=false;
    }
    refresh(false);
  }};
})();
