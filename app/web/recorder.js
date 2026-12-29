/* Explicit, foreground microphone capture. Never ask for a camera or start on load. */
import {$,click,fmt,icon,show,set,txt,saveBlob,busy,toast} from "./ui.js";
export function initRecorder(player,accept){
 const modal=$("recorder"),bridge=window.chrome?.webview;
 let stream=null,rec=null,chunks=[],started=0,time=0,timer=0,recording=null,mode="idle",session=0,confirming=false;
 const release=()=>{clearInterval(timer);for(let t of stream?.getTracks()||[])t.stop();stream=null;bridge?.postMessage("micOff")};
 const length=()=>time+(mode==="live"?performance.now()-started:0);
 const tick=()=>txt("recTime",fmt(length()/1000,1));
 function update(state,note=""){
  mode=state;modal.dataset.mode=state;
  const labels={idle:"准备录音",wait:"正在请求麦克风",live:"正在录音",paused:"已暂停",stop:"正在整理录音",done:"录音完成",lost:"无法开始录音"};
  txt("recStatus",labels[state]);tick();
  show("recBegin",["idle","lost"].includes(mode));show("recHold",["live","paused"].includes(mode));show("recStop",["live","paused"].includes(mode));
  show("recSave",mode==="done");show("recUse",mode==="done");
  set("recHold",icon(mode==="paused"?"play":"pause")+(mode==="paused"?"继续":"暂停"));
  txt("recCancel",["live","paused","done"].includes(mode)?"放弃":"取消");
  $("recCancel").disabled=state==="stop";
  txt("recNotice",note||({
   idle:"只在点击开始后使用麦克风。请先取得录音许可，录音保留在本机。",
   wait:"请允许访问麦克风后再说话。",live:"录音中，完成后请按停止。",paused:"已暂停录入，点击继续可接着录。",
   done:"可以另存原录音，或打开到工作台进行降噪和转写。关闭程序前请保存要保留的声音。"
  }[state]||""));
 }
 function end(){
  session++;
  if(rec){rec.onstop=null;rec.ondataavailable=null;rec.onerror=null;if(rec.state!=="inactive")rec.stop()}
  rec=null;release();chunks=[];recording=null;started=0;time=0;modal.close();confirming=false;
 }
 function cancel(){
  if(mode==="stop")return;
  if(["live","paused","done"].includes(mode)&&!confirming){
   if(mode==="live")hold();
   confirming=true;txt("recNotice","放弃后将清除这次未保存的录音。再点一次确认放弃，或继续录音和导出。");txt("recCancel","确认放弃");return;
  }
  end();
 }
 async function begin(){
  if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)return update("lost","当前网页组件不支持录音。请使用新版 Edge 或 Chrome，或导入已有的录音。");
  const id=++session;time=0;chunks=[];confirming=false;
  update("wait");
  try{
   bridge?.postMessage("micOnce");
   const s=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:false,noiseSuppression:false,autoGainControl:false},video:false});
   if(id!==session||!modal.open){s.getTracks().forEach(t=>t.stop());return}
   stream=s;
   const mime=["audio/webm;codecs=opus","audio/ogg;codecs=opus","audio/mp4"].find(t=>MediaRecorder.isTypeSupported(t));
   if(!mime)throw Error("format");
   rec=new MediaRecorder(s,{mimeType:mime,audioBitsPerSecond:128000});
   rec.ondataavailable=e=>{if(e.data.size&&id===session)chunks.push(e.data)};
   rec.onerror=()=>{if(id===session){release();update("lost","麦克风录制中断，请检查输入设备后重试。")}};
   rec.onstop=()=>{
    if(id!==session)return;
    if(mode==="live")time=length();
    release();
    if(!chunks.length||time<180){update("lost","没有录到足够的声音，请检查输入设备并重试。");return}
    const stamp=new Date().toLocaleString("sv-SE").replaceAll(":","-").replace(" ","_");
    const ext=mime.includes("ogg")?"ogg":mime.includes("mp4")?"m4a":"webm";
    recording=new File(chunks,`录音_${stamp}.${ext}`,{type:mime});chunks=[];update("done");
   };
   rec.start(1000);started=performance.now();update("live");timer=setInterval(tick,100);
  }catch(error){
   if(id!==session)return;
   release();
   update("lost",error?.name==="NotAllowedError"?"麦克风权限未开启。请在系统隐私设置中允许麦克风访问，或导入已有的录音。":"没有可用的麦克风或录制格式。请确认输入设备已连接且没有被独占。");
  }
 }
 function hold(){
  if(!rec)return;
  confirming=false;
  if(mode==="live"){time=length();rec.pause();update("paused")}
  else if(mode==="paused"){rec.resume();started=performance.now();update("live")}
 }
 click("record",()=>{
  if(busy()){toast("请先等待当前操作完成。");return}
  player.pause();time=0;update("idle");modal.showModal();
 });
 click("recBegin",begin);click("recHold",hold);click("recClose",cancel);click("recCancel",cancel);
 click("recStop",()=>{
  if(!rec||rec.state==="inactive")return;
  time=length();confirming=false;update("stop");rec.stop();
 });
 click("recSave",()=>{if(recording){saveBlob(recording,recording.name);confirming=false;txt("recCancel","放弃")}});
 click("recUse",async()=>{
  if(!recording)return;
  const file=recording;
  modal.close();
  try{await accept(file);end()}
  catch(e){modal.showModal();update("done",e.message+" 录音仍在，可另存原文件。")}
 });
 modal.oncancel=e=>{e.preventDefault();cancel()};
 window.addEventListener("pagehide",()=>{if(modal.open)end()});
 return {active:()=>modal.open,notify:msg=>txt("recNotice",msg)};
}
