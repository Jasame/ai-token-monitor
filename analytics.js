"use strict";
const el = id => document.getElementById(id);
const locale = LANG === "en" ? "en-US" : "zh-CN";
const number = new Intl.NumberFormat("en-US");
const dollars = new Intl.NumberFormat("en-US", {style:"currency", currency:"USD"});
const pct = new Intl.NumberFormat("en-US", {style:"percent", maximumFractionDigits:2});
const whole = new Intl.NumberFormat("en-US", {style:"percent", maximumFractionDigits:0});
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const ease = t => 1 - (1 - t) ** 4;
const sizes = LANG === "en" ? [[1e9," B"],[1e6," M"],[1e3," K"]] : [[1e8," 亿"],[1e4," 万"]];
function compact(n) {
  const [size,unit] = sizes.find(([least]) => n >= least) || [1,""];
  const v = n / size;
  return (size === 1 || v >= 100 ? number.format(Math.round(v)) : v.toFixed(v >= 10 ? 1 : 2)) + unit;
}
function money(low, high = low) {
  if (low == null) return "—";
  const display = amount => amount > 0 && amount < 0.01 ? "< $0.01" : dollars.format(amount);
  return display(low) === display(high) ? display(low) : display(low) + "–" + display(high);
}
/* Large numbers turn like a counter. Screen readers get the plain text. */
function odometer(node, text) {
  if (node.dataset.text === text) return;
  node.dataset.text = text;
  let [plain, face] = node.children;
  if (!face) {
    plain = part("span","hide"); face = part("span","odo"); face.setAttribute("aria-hidden","true");
    node.replaceChildren(plain, face);
  }
  plain.textContent = text;
  const chars = [...text], have = [...face.children], list = [];
  /* Match from the right, so the last digit stays the last digit. */
  for (let i = 1; i <= chars.length; i++) {
    const c = chars[chars.length - i], digit = c >= "0" && c <= "9";
    let cell = have[have.length - i];
    if (!cell || cell.classList.contains("digit") !== digit) {
      cell = part("span", digit ? "digit" : "sign");
      if (digit) { const reel = part("i",""); for (let n = 0; n < 10; n++) reel.append(part("b","",String(n))); cell.append(reel); reel.getBoundingClientRect(); }
    }
    if (digit) { const reel = cell.firstChild; reel.style.transitionDelay = Math.min(i, 8) * 35 + "ms"; requestAnimationFrame(() => { reel.style.transform = "translateY(" + c * -10 + "%)"; }); }
    else cell.textContent = c;
    list.unshift(cell);
  }
  if (list.length !== have.length || list.some((n,i) => n !== have[i])) face.replaceChildren(...list);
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
function coverageText(snapshot,undated,unpriced) {
  return (undated ? t("另有 {0} tokens 没有时间，只计入累计。", number.format(undated)) : "") +
    (unpriced ? t("所选时间里 {0} tokens 未定价。", number.format(unpriced)) : "");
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
  const language = el("language");
  if (language) { language.textContent = LANG === "en" ? "中" : "EN"; language.onclick = () => switchLanguage(LANG === "en" ? "zh" : "en"); }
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
function renderDelta(entries) {
  const container=el("audit-chart");
  const changes=entries.map(([name,m])=>[name,m.read+m.other]).filter(([,n])=>n!==0)
    .sort((a,b)=>Math.abs(b[1])-Math.abs(a[1])).slice(0,6);
  container.replaceChildren();
  if(!changes.length) return;
  container.append(part("h3","",t("净变化最大的模型 · tokens")));
  for (const [name,value] of changes) {
    const row=part("div","leader");
    const bar=meterBar(Math.abs(value/changes[0][1])/2,name,"delta "+(value<0?"negative":"positive"));
    row.append(part("span","",name),bar,part("strong","",changeCount(value)));
    container.append(row);
  }
}
