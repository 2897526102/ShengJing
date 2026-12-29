import {$,icon,esc,submit} from "./ui.js";

// Keep the local login check separate from intentional, chargeable remote calls.
// Connection evidence lives only for the open session and the tested model.
let report=null,proof=null,pending=null,settings=null;
let generation=0;
export function watchClient(config,info){
 settings=config;
 window.addEventListener("sj-model-reply",e=>{
  if(e.detail?.provider!=="codex"||settings.provider!=="codex"||e.detail.model!==settings.model)return;
  setProof(settings.model,e.detail.kind==="vision",report?.version);
 });
 updateHeader();
 if(info.codex)checkLogin();
}
export function getReport(){return report}
export function getProof(model){
 if(!proof||proof.model!==model||report?.state==="signed_out"||report?.state==="missing")return null;
 if(proof.version&&report?.version&&proof.version!==report.version)return null;
 return proof;
}
export function setProof(model,vision,version,replace=false){
 const old=getProof(model);
 proof={model,vision:!!(vision||(!replace&&old?.vision)),version};
 updateHeader();
}
export function forgetProof(model){
 if(proof?.model===model)proof=null;
 updateHeader();
}
export function checkLogin(fresh=false){
 if(pending&&!fresh)return pending;
 if(report&&!fresh)return Promise.resolve(report);
 const token=++generation;
 pending=submit("codex-status",{}).catch(()=>({state:"unknown",message:"暂时无法检查，请重新检测。"})).then(info=>{
  if(token===generation){
   if(report?.version!==info.version||info.state!=="signed_in")proof=null;
   report=info;pending=null;updateHeader();
  }
  return info;
 });
 return pending;
}
export function updateHeader(){
 const btn=$("settings");if(!settings||!btn)return;
 const p=settings.provider;
 const result=getProof(settings.model);
 let state="",label="";
 if(p==="codex"){
  if(result?.vision){state="good";label="Codex 已连接"}
  else if(result){state="partial";label="Codex 文字可用"}
  else if(!report){state="waiting";label="正在检测 Codex"}
  else if(report.state==="signed_in"){state="ready";label="Codex 已登录"}
  else{state="partial";label=report.state==="signed_out"?"Codex 待登录":"检查 Codex"}
 }else if(p==="openai")label="OpenAI API";
 else if(p==="compatible")label="兼容 API";
 btn.dataset.link=state;
 $("clientBadge").textContent=label;
 $("clientBadge").hidden=!label;
 btn.title=p==="codex"?(result?.vision?"Codex 已通过文字和图像验证":"查看 Codex 登录状态与连接测试"):"模型与隐私设置";
 btn.setAttribute("aria-label","模型设置"+(label?"，"+label:""));
}
export function card(model){
 const r=getReport(),p=getProof(model);
 const status=(name,value,kind="")=>`<div class="client-step ${kind}"><span>${name}</span><b>${icon(kind==="ok"?"circle-check":kind==="warn"?"circle-alert":"circle-dashed")}${esc(value)}</b></div>`;
 const local=r?.state==="signed_in";
 const logged=local?(r.auth==="ChatGPT"?"ChatGPT":r.auth):r?.state==="signed_out"?"未登录":!r?"检测中":"待检查";
 const v=r?.version?.split("-")[0];
 return `<section class="client-status" aria-label="Codex 连接状态">
   <div class="client-head">
    <div class="client-mark">${icon("link-2")}</div>
    <div class="grow"><b>本机 Codex</b><span title="${esc(r?.version||"")}">${v?`CLI ${esc(v)}${r.multiple?" · 已自动选用兼容版本":""}`:r?"未检测到兼容版本":"正在查找可用版本"}</span></div>
    <button type="button" class="text-btn" id="redetect">${icon("refresh-cw")}重新检测</button>
   </div>
   <div class="client-steps">${status("登录",logged,local?"ok":r?"warn":"")}
    ${status("文字连接",p?"已验证":"待验证",p?"ok":"")}
    ${status("图像识别",p?.vision?"已验证":p?"未通过":"待验证",p?.vision?"ok":p?"warn":"")}</div>
   ${r&&!local?`<p class="client-warn">${esc(r.message)}</p>`:""}
 </section>`;
}
