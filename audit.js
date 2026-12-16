"use strict";
let auditRequest = 0;
const firstSample = document.getElementById("audit-from");
const lastSample = document.getElementById("audit-to");
const auditStatus = document.getElementById("audit-status");
const auditResults = document.getElementById("audit-results");
function changeCount(n) {return (n>0?"+":"")+number.format(n);}
async function showAudit() {
  const request = ++auditRequest;
  const first = firstSample.value, last = lastSample.value;
  saveParams({from:first,to:last});
  if (!first || Number(first)>=Number(last)) {
    auditResults.replaceChildren();document.getElementById("audit-chart").replaceChildren();
    auditStatus.textContent=t("请选择先后两次不同的成功采样。");
    return;
  }
  try {
    const response=await fetch("/api/compare?"+new URLSearchParams({from:first,to:last}));
    if (!response.ok) throw Error();
    const data=await response.json();
    if(request!==auditRequest) return;
    const opened = new Set([...auditResults.querySelectorAll("details[open]")].map(d=>d.dataset.model));
    const entries = Object.entries(data).sort((a,b)=>Number(Boolean(b[1].files.length))-Number(Boolean(a[1].files.length)) ||
      Math.abs(b[1].read+b[1].other)-Math.abs(a[1].read+a[1].other));
    const read=entries.reduce((s,[,m])=>s+m.read,0), other=entries.reduce((s,[,m])=>s+m.other,0);
    auditStatus.textContent=(entries.some(([,m])=>m.scope)?t("两次模型范围不同，差额包含统计范围变化。"):"")+t("缓存读取 {0} · 其余 tokens {1} · {2} / {3} 个模型的文件贡献有变化", changeCount(read), changeCount(other), entries.filter(([,m])=>m.files.length).length, entries.length);
    renderDelta(entries);
    auditResults.replaceChildren(...entries.map(([name,model])=>{
      const detail=document.createElement("details"),summary=document.createElement("summary");
      detail.dataset.model=name;
      detail.open=opened.has(name);
      summary.textContent=name+(model.scope?" · "+t(model.scope):"")+" · "+t("缓存 {0} · 其余 {1}", changeCount(model.read), changeCount(model.other))+" · "+t("{0} 项", model.files.length);
      detail.append(summary);
      if(!model.files.length) {
        const note=document.createElement("p");note.textContent=t("两次摘要的文件贡献相同。");detail.append(note);
      }
      for(const [kind,path,dest,r,o] of model.files){
        const line=document.createElement("p"),file=document.createElement("code");
        file.textContent=path===dest?path:path+" → "+dest;
        line.append(t(kind)+" · "+t("缓存 {0} · 其余 {1}", changeCount(r), changeCount(o)),document.createElement("br"),file);
        detail.append(line);
      }
      return detail;
    }));
  } catch {
    if(request===auditRequest){auditResults.replaceChildren();document.getElementById("audit-chart").replaceChildren();auditStatus.textContent=t("未能读取所选摘要，请重新选择或等待下次刷新。");}
  }
}
async function refreshAudit() {
  try {
    const response=await fetch("/api/history");
    if(!response.ok) throw Error();
    const samples=await response.json();
    const ids=new Set(samples.map(([id])=>String(id)));
    for(const [select,key,index] of [[firstSample,"from",1],[lastSample,"to",0]]) {
      const selection=select.value || params().get(key);
      select.replaceChildren(...samples.map(([id,stamp])=>new Option(stamp.replace("T"," ").slice(0,19),String(id))));
      select.value=ids.has(selection)?selection:String(samples[index]?.[0]||"");
    }
    if(samples.length<2) {auditStatus.textContent=t("已启用历史摘要，等待第二次成功采样。");return;}
    await showAudit();
  } catch {auditStatus.textContent=t("暂时无法读取采样列表。");}
}
firstSample.addEventListener("change",showAudit);
lastSample.addEventListener("change",showAudit);
