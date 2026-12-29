import {$,all,icon,esc,click,set,txt,show,empty,dialog,menu,task,submit,toast,fmt,stamp,point,safe,baseName,clamp,confirmBox,api,upload,initUI,fail,busy,Aborted,taskCtx,sleep,disabled,cancelTask} from "./ui.js";
import {Player} from "./player.js";
import {initRecorder} from "./recorder.js";
import {config,initPrefs,providers,settings,help} from "./preferences.js";
import {Transcript} from "./transcript.js";
import {Insights} from "./insights.js";
import {Frames,exportSrt,exportDialog,restore,levels,noticeSaved} from "./reports.js";

initUI();
const system=await api("info");
const library=[];
let current="speech",lastTab="speech",switching=false,importQueue=Promise.resolve(),closed=false;
const player=new Player({
 row:i=>transcript?.focusRow(i),
 range:()=>{transcript?.controls();if(current==="lips")insights.renderLips()},
 target:()=>{if(current==="lips")insights.renderLips()},
 sound:audioControls,
 fallback:item=>task("准备兼容预览",c=>submit("preview",{id:item.id},c))
});
const transcript=new Transcript(player,{
 tab,srt:()=>exportSrt(player.item),changed:()=>{if(current==="review")insights.renderReview()}
});
const insights=new Insights(player,{tab},system);
const frames=new Frames(player,{tab,back:()=>tab(lastTab)});
const microphone=initRecorder(player,file=>importMedia({file,captured:true}));
initPrefs(system,refreshSettings);

function tab(name){
 if(name==="frames"&&current!=="frames")lastTab=current;
 current=name;
 for(const id of ["speech","lips","review","frames"])show(id,id===name);
 for(const n of all("[data-tab]")){
  n.classList.toggle("on",n.dataset.tab===name);n.setAttribute("aria-pressed",String(n.dataset.tab===name))
 }
 if(name==="speech"){transcript.render();transcript.focusRow(player.activeRow)}
 if(name==="lips"){
  if(player.item?.video){
   if(!player.selected){const [a,b]=insights.range;player.setSpan(a,b,true)}
   player.pause();if(!player.tracking)player.toggleTrack(true);
  }
  insights.renderLips();
 }
 if(name==="review")insights.renderReview();
 if(name==="frames")frames.render();
}
function refreshSettings(provider){
 if(provider==="codex")insights.study=false;
 txt("privacyText",config.online?"API 转写 · 发送前确认":config.provider==="local"?"仅本地处理":"本地优先 · 发送前确认");
 transcript.controls();
 if(current==="lips")insights.renderLips();if(current==="review")insights.renderReview();
}
function audioControls(){
 const m=player.item,ok=!!m?.audio;
 disabled("enhance intensity",!ok);
 const on=ok&&m.level!=="original";
 $("enhance").setAttribute("aria-checked",String(on));
 txt("soundHint",!m?"等待导入":!ok?"无音轨":player.outputBlocked?"输出无响应 · 点音量重试":on?"正在播放增强音轨":"原声音轨");
 set("intensity",esc(levels[m?.strength||"normal"])+icon("chevron-down"));
 $("enhancer").style.opacity=ok?"1":".61";
}
async function useSound(level){
 const m=player.item;if(!m?.audio)return;
 if(busy())throw Error("请先等待当前任务完成。");
 if(level!=="original"){
  if(!m.enhanced.has(level)){
   const result=await task("本机人声增强",ctx=>submit("enhance",{id:m.id,level},ctx));
   m.enhanced.add(result.level);
  }
  m.strength=level;
 }
 if(player.item===m){await player.useLevel(level);audioControls()}
}
click("intensity",()=>menu($("intensity"),[
 ["轻度",()=>useSound("light"),{on:player.item.strength==="light",key:"保留环境声"}],
 ["标准",()=>useSound("normal"),{on:player.item.strength==="normal",key:"日常对话"}],
 ["强力",()=>useSound("strong"),{on:player.item.strength==="strong",key:"明显噪声"}],
 null,["切换至原声",()=>useSound("original"),{icon:"volume-2",disabled:player.item.level==="original"}]
],"选择并试听增强音轨"));
click("enhance",()=>safe(()=>useSound(player.enhanced?"original":player.item.strength)));
for(const n of all("[data-tab]"))n.onclick=()=>tab(n.dataset.tab);

function updateHeader(m){
 txt("filename",m?m.name:"影音工作台");show("demoTag",!!m?.demo);
 const parts=m?[m.video?m.vcodec.toUpperCase():"",m.audio?m.acodec.toUpperCase():"",m.converted?"已生成兼容预览":"",m.demo?"Wikitongues / Ying Li · CC BY-SA 4.0":""].filter(Boolean):[];
 txt("sourceInfo",parts.join("  ·  "));
 document.title=(m?m.name+" · ":"")+"声镜";
}
async function activate(item){
 if(switching||busy())throw Error("请先等待当前处理完成。");
 switching=true;const prior=player.item;
 try{
  insights.cached=null;
  await player.load(item);
  updateHeader(item);transcript.reset();tab(item&&!item.audio&&item.video?"lips":"speech");
  audioControls();refreshSettings();player.activeRow=-2;player.update();player.timeline.syncFrames();
 }catch(e){
  if(item!==prior&&prior){
   await player.load(prior);updateHeader(prior);transcript.reset();tab("speech");audioControls();
  }else await player.load(null);
  throw e;
 }finally{switching=false}
}
function background(item,kind){
 const context=taskCtx();
 item.jobs.push(context);
 submit(kind,{id:item.id},context).then(data=>{
  if(!library.includes(item))return;
  if(kind==="wave"){item.wave=data;if(player.item===item){player.timeline.draw();player.update();if(current==="review"&&!$("reference")?.matches(":focus"))insights.renderReview()}}
  else{
   if(data.ptsUs?.length){
    let total=0;
    item.pts=Float64Array.from(data.ptsUs,v=>(total+=v)/1e6);
    $("prev").title="上一帧 · 原片时间戳（←）";$("next").title="下一帧 · 原片时间戳（→）";
   }
   item.picks=[...item.picks.filter(f=>f.manual),...data.frames];item.motion=data.motion;
   if(player.item===item){player.timeline.syncFrames();if(current==="frames")frames.render()}
  }
 }).catch(e=>{if(library.includes(item)&&!(e instanceof Aborted))toast((kind==="wave"?"波形":"关键帧")+"生成失败。"+e.message,5700)});
}
async function importMedia(input){
 if(input.demo&&library.some(m=>m.demo))return activate(library.find(m=>m.demo));
 if(input.file){
  const ext=input.file.name.split(".").pop().toLowerCase();
  if(!system.extensions.includes(ext))throw Error("暂不支持此文件类型。请选择视频或录音。")
 }
 if(busy()||switching)throw Error("请等待当前任务完成后再导入。");
 player.pause();
 const read=async ctx=>{
  const token=input.file?await upload(input.file,ctx):input.token;
  return submit("import",{demo:!!input.demo,token},ctx);
 };
 const meta=input.demo?await read(taskCtx()):await task("正在打开素材",read);
 const {sampleData:demo,...props}=meta;
 const item={...props,level:"original",strength:"normal",enhanced:new Set(),
  picks:demo?.picks?.frames||[],motion:demo?.picks?.motion||[],wave:demo?.wave||null,
  rows:demo?.transcript?.rows||[],asrLevel:demo?"original":"",engine:demo?.transcript?.engine||"",
  approximate:false,target:null,rank:null,notes:"",review:null,reference:"",lips:[],phrases:"",dirty:false,captured:!!input.captured,jobs:[]};
 if(input.captured)item.recordRaw=input.file;
 library.push(item);
 try{await activate(item)}catch(e){
  library.splice(library.indexOf(item),1);await api("close",{id:item.id});throw e
 }
 if(!demo){
  if(item.audio)background(item,"wave");
  if(item.video)background(item,"keyframes");
  toast(item.video?"已打开视频，拖动时间轴可选择片段。":"录音已就绪，可以增强人声或转写。");
 }
}
function enqueue(input){
 importQueue=importQueue.then(()=>importMedia(input)).catch(fail);
 return importQueue;
}
const native=system.native&&window.chrome?.webview;
function openFile(){
 if(busy()||switching){toast("请等待当前任务完成或先取消。");return}
 player.pause();
 if(native)native.postMessage("open");else $("file").click()
}
if(native){
 native.addEventListener("message",e=>{
  let d=e.data;
  try{if(typeof d==="string")d=JSON.parse(d)}catch{return}
  if(d?.nativeToken)enqueue({token:d.nativeToken});
  if(d?.saved){
   library.forEach(m=>noticeSaved(m,d.blob));
   if(microphone.active())microphone.notify("已保存 "+d.saved);
   else toast("已保存 "+d.saved);
  }
  if(d?.action==="requestClose"){
   if(microphone.active()){
    microphone.notify("请先停止并保存录音，或选择放弃后再退出。");
    native.postMessage("cancelExit");return;
   }
   player.pause();
   let ask=busy()?"当前操作还未结束，退出后会停止处理。":library.some(m=>m.captured)?"本次会话中有现场录音。退出将清除临时文件，请先导出想保留的声音和记录。":library.some(m=>m.dirty)?"本次会话中有新生成或编辑的内容。请先导出想保留的复核记录。":"";
   if(!ask)native.postMessage("allowExit");
   else confirmBox("退出声镜？",ask,"退出",true).then(answer=>native.postMessage(answer?"allowExit":"cancelExit"));
  }
  if(d?.error)toast(d.error);
  if(d?.action==="open")openFile();
 });
}
async function closeFile(item){
 if(!item)return;
 if(busy()||switching)throw Error("请先等待当前任务完成。");
 if((item.dirty||item.captured)&&!await confirmBox("关闭这份素材？",item.captured?"本次录音的临时文件将被清除。请先导出需要的声音和记录。":"未导出的文字、标记和笔记将被清除。原始媒体文件保持不变。","关闭素材",true))return;
 library.splice(library.indexOf(item),1);for(const j of item.jobs)j.cancel();
 if(item===player.item)await activate(library[library.length-1]||null);
 await api("close",{id:item.id});
}
function libraryMenu(){
 const m=player.item,list=library.map(v=>[v.name,()=>activate(v),{icon:v.video?"film":"file-audio",on:v===m}]);
 if(list.length)list.push(null);
 list.push(["导入视频或录音",openFile,{icon:"plus",key:"Ctrl O"}],
 ["新建麦克风录音",()=>$("record").click(),{icon:"mic"}],
 ["打开示例",()=>enqueue({demo:true}),{icon:"monitor-play"}],
 ["载入复核记录",()=>$("project").click(),{icon:"file-json",disabled:!m}]);
 if(m)list.push(null,["关闭当前素材",()=>closeFile(m),{icon:"x",danger:true}]);
 menu($("library"),list,"本次打开的素材");
}
click("library",libraryMenu);click("import",openFile);click("emptyImport",openFile);click("demoOpen",()=>enqueue({demo:true}));
click("export",()=>safe(()=>exportDialog(player)));
$("file").onchange=e=>{for(const f of e.target.files)enqueue({file:f});e.target.value=""};
$("project").onchange=e=>{
 const file=e.target.files[0];e.target.value="";
 safe(async()=>{if(await restore(file,player)){transcript.reset();player.updateCC();tab("speech")}});
};
const sf=document.createElement("input");sf.id="subFile";sf.type="file";sf.hidden=true;sf.accept=".srt,.vtt";document.body.append(sf);
sf.onchange=e=>{const file=e.target.files[0];e.target.value="";safe(()=>transcript.importSubs(file))};
document.addEventListener("dragover",e=>{e.preventDefault();if(e.dataTransfer.types.includes("Files")&&!$("dialog").open&&!microphone.active())show("drop",true)});
document.addEventListener("dragleave",e=>{if(!e.relatedTarget)show("drop",false)});
document.addEventListener("drop",e=>{
 e.preventDefault();show("drop",false);if($("dialog").open||microphone.active())return;
 for(const file of e.dataTransfer.files){
  if(/\.(srt|vtt)$/i.test(file.name))safe(()=>transcript.importSubs(file));
  else if(/\.json$/i.test(file.name))safe(async()=>{if(await restore(file,player)){transcript.reset();tab("speech")}});
  else enqueue({file});
 }
});
document.addEventListener("keydown",e=>{
 if(e.defaultPrevented||$("dialog").open||microphone.active()||!$("pop").hidden||e.isComposing||e.target.closest("input,textarea,select,[contenteditable=true]"))return;
 const k=e.key.toLowerCase();
 if(e.ctrlKey||e.metaKey){
  if(k==="o"){e.preventDefault();openFile()}
  if(k==="f"&&player.item){e.preventDefault();tab("speech");transcript.searchBar(true)}
  return;
 }
 if(!player.item||e.altKey)return;
 if(k==="escape"&&player.mode){e.preventDefault();player.setMode(null);return}
 if(k==="escape"&&busy()){cancelTask();return}
 const commands={" ":()=>player.toggle(),arrowleft:()=>player.step(-1),arrowright:()=>player.step(1),
  j:()=>player.seek(player.time-5),l:()=>player.seek(player.time+5),k:()=>frames.capture(),
  t:()=>$("track").click(),c:()=>$("cc").click(),m:()=>$("mute").click(),f:()=>$("full").click(),
  r:()=>$("loop").click(),i:()=>$("in").click(),o:()=>$("out").click(),
  "+":()=>$("plusZoom").click(),"=":()=>$("plusZoom").click(),"-":()=>$("minusZoom").click(),"0":()=>player.setZoom(1)};
 if(commands[k]){e.preventDefault();commands[k]()}
});
if(!native){
 setInterval(()=>api("heartbeat",{}).catch(()=>{}),30000);
 window.addEventListener("beforeunload",e=>{
  if(microphone.active()||library.some(m=>m.captured||m.dirty)||busy()){
   e.preventDefault();e.returnValue=true;
  }
 });
}
window.addEventListener("pagehide",()=>{closed=true;player.pause()});
try{
 if(!system.ffmpeg)throw Error("未找到 FFmpeg，请重新运行启动脚本安装依赖。");
 await importMedia({demo:true});
}catch(e){await activate(null);fail(e)}
document.documentElement.dataset.ready="true";
if(native)native.postMessage("ready");
