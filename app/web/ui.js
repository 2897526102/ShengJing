import {shapes} from "./icons.js";

export const $=id=>document.getElementById(id);
export const all=(selector,root=document)=>[...root.querySelectorAll(selector)];
export const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
export const num=(x,f=0)=>Number.isFinite(+x)?+x:f;
export const esc=t=>String(t??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
export const fmt=(seconds,dec=2)=>{
 let unit=10**dec,n=Math.round(Math.max(0,Number(seconds)||0)*unit);
 let pad=(v,z=2)=>String(v).padStart(z,"0");
 let h=Math.floor(n/(unit*3600)),m=Math.floor(n/(unit*60))%60,s=Math.floor(n/unit)%60;
 return (h?pad(h)+":":"")+pad(m)+":"+pad(s)+(dec?"."+pad(n%unit,dec):"");
};
export const stamp=t=>fmt(Math.floor(Math.max(0,t)),0);
export const baseName=s=>String(s||"声镜").replace(/\.[^.]+$/,"").replace(/[\\/:*?"<>|\x00-\x1f]/g,"_").slice(0,110);
export const point=t=>fmt(t,3).replace(/:/g,"-");
export function parseTime(value){
 const parts=String(value).trim().replaceAll("：",":").replaceAll(",",".").split(":");
 if(parts.length>3||parts.some(s=>!/^\d+(\.\d+)?$/.test(s)))return NaN;
 return parts.reduce((v,k)=>v*60+Number(k),0);
}
export function icon(name,extra=""){
 return `<svg class="ico ${extra}" aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round">${shapes[name]||shapes.circle}</svg>`;
}
export function icons(root=document){for(let n of all("[data-icon]",root))n.innerHTML=icon(n.dataset.icon)}
export function set(id,html){$(id).innerHTML=html}
export function show(id,v){$(id).hidden=!v}
export function txt(id,t){$(id).textContent=t??""}
export const click=(id,f)=>{$(id).onclick=f};
export function disabled(ids,v=true){for(let id of ids.split(" "))$(id).disabled=v}
export const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export function empty(iconName,title,desc,footer=""){
 return `<div class="panel-empty"><span class="placeholder">${icon(iconName)}</span><strong>${esc(title)}</strong><p>${esc(desc)}</p>${footer}</div>`
}
let toastTimer=0;
export function toast(message,delay=3500){
 if(!message)return;
 if($("dialog").open){
  let n=$("dialogMsg");
  if(!n){n=document.createElement("div");n.id="dialogMsg";n.className="note blue";n.style.marginTop="12px";$("modalBody").append(n)}
  n.textContent=message;n.scrollIntoView({block:"nearest"});return;
 }
 clearTimeout(toastTimer);txt("toast",message);show("toast",true);
 toastTimer=setTimeout(()=>show("toast",false),delay);
}
export class Aborted extends Error{constructor(){super("操作已取消。")}}
export function fail(error){
 if(error instanceof Aborted)return;
 console.warn(error?.message||"处理失败");
 toast(error?.message||"处理失败，请重试。",6200);
}
export async function safe(fn){try{return await fn()}catch(err){fail(err)}}
export function closePop(){show("pop",false);$("pop").replaceChildren()}
export function menu(anchor,entries,title=""){
 let pop=$("pop");closePop();
 if(title){const n=document.createElement("div");n.textContent=title;n.className="pop-title";pop.append(n)}
 for(let e of entries){
  if(!e){pop.append(document.createElement("hr"));continue}
  const [label,action,opts={}]=e,el=document.createElement("button");
  el.className=(opts.on?"selected ":"")+(opts.danger?"danger":"");
  el.disabled=!!opts.disabled;el.title=opts.desc||label;
  el.innerHTML=(opts.icon?icon(opts.icon):"")+`<span>${esc(label)}</span>`+(opts.key?`<kbd>${esc(opts.key)}</kbd>`:"")+(opts.on?`<i class="grow"></i>${icon("check")}`:"");
  el.onclick=()=>{closePop();safe(action)};pop.append(el);
 }
 pop.hidden=false;pop.style.left="0";pop.style.top="0";
 const r=anchor.getBoundingClientRect(),w=pop.offsetWidth,h=pop.offsetHeight;
 const x=r.left<innerWidth/2?r.left:r.right-w,y=(r.bottom+h+16<innerHeight||r.top<h)?r.bottom+7:r.top-h-7;
 pop.style.left=clamp(x,8,Math.max(8,innerWidth-w-8))+"px";pop.style.top=clamp(y,8,Math.max(8,innerHeight-h-8))+"px";
}
let modalRelease=null;
export function closeModal(value){
 const resolve=modalRelease;modalRelease=null;
 $("dialog").close();$("modalBody").replaceChildren();$("modalFoot").replaceChildren();
 resolve?.(value);
}
export function dialog({title,body="",buttons=[],size="",ready}){
 closePop();if($("dialog").open)closeModal();
 show("toast",false);
 const root=$("dialog");root.className="modal "+size;
 txt("dialogTitle",title);set("modalBody",body);$("modalBody").scrollTop=0;
 const pending=new Promise(resolve=>modalRelease=resolve);
 for(let b of buttons){
  const btn=document.createElement("button");btn.type="button";
  btn.className="button "+(b.style||"ghost");btn.disabled=!!b.disabled;
  if(b.id)btn.id=b.id;
  btn.innerHTML=(b.icon?icon(b.icon):"")+esc(b.label);
  btn.onclick=async()=>{
   if(btn.disabled)return;btn.disabled=true;
   try{
    let result=b.run?await b.run(btn):b.value;
    if(result!==false&&root.open&&btn.isConnected)closeModal(result);
   }catch(err){fail(err)}
   finally{btn.disabled=false}
  };
  $("modalFoot").append(btn);
 }
 root.showModal();if(ready)ready(root);
 return pending;
}
export function confirmBox(title,desc,label="继续",danger=false){
 return dialog({title,body:`<p class="desc">${esc(desc)}</p>`,
 buttons:[{label:"取消"},{label,style:danger?"danger":"primary",value:true}]});
}
export function download(url,name){
 const a=document.createElement("a");a.href=url;a.download=name;a.rel="noreferrer";document.body.append(a);a.click();a.remove();
}
export function saveBlob(blob,name){
 const url=URL.createObjectURL(blob);download(url,name);setTimeout(()=>URL.revokeObjectURL(url),90000);return url;
}
export function saveText(t,name,type="text/plain",bom=true){
 return saveBlob(new Blob([bom?"\ufeff":"",""+t],{type:type+";charset=utf-8"}),name);
}
export async function copy(text){
 try{await navigator.clipboard.writeText(text)}catch{
 const t=document.createElement("textarea");t.value=text;t.style.position="fixed";t.style.opacity="0";($("dialog").open?$("dialog"):document.body).append(t);
 t.focus();t.select();const ok=document.execCommand("copy");t.remove();if(!ok)throw Error("复制失败，请选中文本后按 Ctrl + C。");
 }
 toast("已复制");
}
export async function api(name,data){
 let r;
 try{
  const opt=data===undefined?{}:{method:"POST",headers:{"X-ShengJing":"1","Content-Type":"application/json"},body:JSON.stringify(data)};
  r=await fetch("api/"+name,{cache:"no-store",...opt})
 }catch{throw Error("没有连接到本机处理服务。请重新打开声镜。")}
 const obj=await r.json();
 if(!r.ok)throw Error(obj.error||"处理服务暂不可用。");
 return obj;
}
export async function submit(kind,data,ctx){
 ctx?.check?.();
 const {job}=await api("start/"+kind,data);
 let stop=()=>{api("cancel",{job}).catch(()=>{})};
 if(ctx)ctx.stop=stop;
 try{
  if(ctx?.cancelled){stop();throw new Aborted()}
  let delay=80;
  for(;;){
   await sleep(delay);ctx?.check?.();
   const state=await api("job/"+job);
   if(state.status==="done"){
    if((kind==="vision"||kind==="review")&&data.config?.provider==="codex")
      window.dispatchEvent(new CustomEvent("sj-model-reply",{detail:{kind,provider:"codex",model:data.config.model||""}}));
    return state.result;
   }
   if(state.status==="error")throw Error(state.error);
   if(state.status==="cancelled")throw new Aborted();
   ctx?.progress?.(state.label,state.progress);delay=Math.min(520,delay*1.35);
  }
 }finally{if(ctx)ctx.stop=null}
}
let active=null;
export function busy(){return !!active}
export function cancelTask(){
 if(active){active.cancelled=true;active.stop?.();txt("cancel","取消中");$("cancel").disabled=true}
}
export function taskCtx(update=()=>{}){
 return {stop:null,cancelled:false,check(){if(this.cancelled)throw new Aborted()},progress:update,
  cancel(){this.cancelled=true;this.stop?.()}};
}
export async function task(title,run){
 if(active)throw Error("请等待当前任务完成，或先取消。");
 const box=$("job");
 const ctx=taskCtx((label,v)=>{
  box.querySelector("b").textContent=label;
  box.querySelector(".meter i").style.width=clamp(v*100,3,100)+"%";
 });
 active=ctx;ctx.progress(title,.025);txt("cancel","取消");$("cancel").disabled=false;box.hidden=false;
 try{
  const out=await run(ctx);
  ctx.check();return out;
 }catch(e){
  if(e instanceof Aborted||ctx.cancelled){toast("已取消");throw new Aborted()}
  throw e
 }finally{if(active===ctx){active=null;box.hidden=true}}
}
export function upload(file,ctx){
 return new Promise((resolve,reject)=>{
  const x=new XMLHttpRequest();
  ctx.stop=()=>x.abort();
  x.open("POST","api/upload?name="+encodeURIComponent(file.name));x.setRequestHeader("X-ShengJing","1");
  x.upload.onprogress=e=>ctx.progress("正在导入到本机",e.lengthComputable?e.loaded/e.total:.15);
  x.onload=()=>{let val;try{val=JSON.parse(x.responseText)}catch{}
   if(x.status===200&&val?.token)resolve(val.token);else reject(Error(val?.error||"导入失败。"))};
  x.onerror=()=>reject(Error("导入中断，请检查文件和磁盘空间。"));
  x.onabort=()=>reject(new Aborted());x.send(file);
 })
}
export function initUI(){
 icons();click("toast",()=>show("toast",false));click("cancel",cancelTask);click("dismiss",()=>closeModal());
 $("dialog").oncancel=e=>{e.preventDefault();closeModal()};
 $("dialog").onclick=e=>{
  if(e.target!==$("dialog"))return;
  const r=e.target.getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)closeModal();
 };
 document.addEventListener("pointerdown",e=>{if(!$("pop").contains(e.target))closePop()});
 window.addEventListener("resize",closePop);
 document.addEventListener("keydown",e=>{
  if(!$("pop").hidden&&["Escape","ArrowUp","ArrowDown"].includes(e.key)){
   e.preventDefault();
   if(e.key==="Escape"){closePop();return}
   const items=all("button:not(:disabled)",$("pop"));
   items[(items.indexOf(document.activeElement)+(e.key==="ArrowUp"?-1:1)+items.length)%items.length]?.focus();
  }
 });
 window.addEventListener("unhandledrejection",e=>{e.preventDefault();fail(e.reason)});
}
