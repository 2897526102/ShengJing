import {$,icon,esc,click,all,txt,show,dialog,confirmBox,submit,toast,taskCtx,Aborted} from "./ui.js";
import {watchClient,updateHeader,checkLogin,getReport,getProof,setProof,forgetProof,card} from "./codex-status.js";
export const config={provider:"local",model:"",base:"",protocol:"chat",stt:"",key:"",online:false};
let info,refresh;
export const providers={local:"仅本地",codex:"本机 Codex",openai:"OpenAI",compatible:"兼容 API"};
export function initPrefs(system,onChange){
 info=system;refresh=onChange;
 config.provider=info.codex?"codex":"local";
 config.stt=info.defaultStt;
 watchClient(config,info);
 click("settings",settings);click("privacy",privacy);click("help",help);
}
export function destination(c=config){
 if(c.provider==="compatible"){try{return new URL(c.base).host}catch{return "自定义接口"}}
 return c.provider==="openai"?"OpenAI API":c.provider==="codex"?"Codex 当前模型服务":"本机";
}
export async function consent(kind,detail){
 if(config.provider==="local")return false;
 const title={vision:"发送口部图像用于分析？",review:"发送文字用于核对？",transcribe:"发送声音用于转写？"}[kind];
 const who=destination();
 const notes=config.provider==="codex"?"调用本机已登录的 Codex CLI，通常需要联网并使用该账号额度。":"可能产生 API 费用，数据由你配置的服务处理。";
 return await confirmBox(title,`目的地为 ${who}。\n\n${detail}\n\n${notes}请确认有权处理这段素材。`,"确认发送");
}
export function settings(){
 const old={...config},saved={};let mode=config.provider,pending=null,finished=false;
 const labels={codex:"Codex",openai:"OpenAI",compatible:"兼容 API",local:"仅本地"};
 const desc={
  codex:"使用当前 Codex 登录，无需另填 API 密钥。语音转写和降噪在本机完成。",
  local:"使用本机模型转写、降噪、追踪口部和比对中文候选。个人研究还可在读唇页启用普通话专用模型。",
  openai:"图像与文字通过 OpenAI Responses API 处理。语音默认使用本机模型，也可切换至云端。",
  compatible:"可连接支持 Chat Completions 或 Responses 的多模态服务。模型需要支持多图输入。本地服务可不填密钥。"
 };
 const body=`<div class="stack"><div class="mount" id="providers">${Object.entries(labels).map(([key,val])=>`<button data-provider="${key}">${val}</button>`).join("")}</div>
 <div id="configFields" class="stack"></div>
 <div class="line" id="verifyRow"><span id="testStatus" role="status" aria-live="polite" class="secondary grow">不会自动发送素材</span><button id="testProvider" class="button ghost small">测试连接</button></div>
 <div class="note" id="modelNote">${icon("lock-keyhole")} 密钥只在本次运行中使用，不写入配置文件或复核记录。调用外部服务前，会列明所需数据。</div></div>`;
 const read=()=>{
  if(mode==="local")return {provider:mode,model:"",key:"",online:false,base:"",protocol:"chat",stt:info.defaultStt};
  const c={provider:mode,model:$("visionModel").value.trim(),base:$("baseURL")?.value.trim()||"",
   key:$("apiKey")?.value.trim()||"",protocol:$("protocol")?.value||"responses",
   stt:$("sttModel")?.value.trim()||info.defaultStt,online:!!$("useOnline")?.checked};
  return c;
 };
 function draw(){
  const c=saved[mode]||(mode===old.provider?old:{});
  const api=["openai","compatible"].includes(mode);
  all("#providers button").forEach(n=>n.classList.toggle("on",n.dataset.provider===mode));
  $("configFields").innerHTML=`${mode==="codex"?'<div id="clientCard"></div>':""}<p class="desc">${esc(desc[mode])}</p>`;
  if(mode==="compatible"){
   $("configFields").innerHTML+=`<label class="field"><span>接口根地址</span><input id="baseURL" type="url" spellcheck="false" autocomplete="off" placeholder="https://example.com/v1" value="${esc(c.base)}"></label>
    <label class="field"><span>接口协议</span><select id="protocol"><option value="chat">Chat Completions</option><option value="responses">Responses</option></select></label>`
  }
  if(api){
   $("configFields").innerHTML+=`<label class="field"><span>API 密钥</span><input id="apiKey" autocomplete="off" type="password" spellcheck="false" placeholder="${mode==="openai"&&info.openaiEnv?"留空使用 OPENAI_API_KEY":"仅保留至关闭程序"}"></label>`;
  }
  if(mode==="codex"){
   $("configFields").innerHTML+=`<details class="model-extra" ${c.model?"open":""}><summary>${c.model?"自定义模型":"使用默认模型"}<small>高级设置</small></summary>
    <label class="field"><span>Codex 模型名（可留空）</span><input type="text" id="visionModel" value="${esc(c.model||"")}" spellcheck="false" maxlength="101" autocomplete="off" placeholder="留空使用当前账号默认模型"></label></details>`;
  }else if(api){
   $("configFields").innerHTML+=`<label class="field"><span>多模态模型名称</span><input type="text" id="visionModel" value="${esc(c.model||(mode==="openai"?info.defaultModel:""))}" spellcheck="false" placeholder="填写服务商提供的模型 ID"></label>`;
  }
  if(api){
   $("configFields").innerHTML+=`<label class="checkline"><input type="checkbox" id="useOnline" ${c.online?"checked":""}>通过 API 转写语音（需支持 /audio/transcriptions）</label><label id="sttField" class="field" ${c.online?"":"hidden"}><span>语音模型名称</span><input type="text" id="sttModel" value="${esc(c.stt||info.defaultStt)}"><small class="quiet">语音分段发送。接口只返回正文时，字幕时间为估计值。</small></label>`;
   $("apiKey").value=c.key||"";
   if($("protocol"))$("protocol").value=c.protocol||"chat";
   $("useOnline").onchange=()=>show("sttField",$("useOnline").checked);
   if(mode==="compatible"){
    let prev=c.base||"";
    $("baseURL").addEventListener("input",e=>{
     if(prev!==e.target.value&&$("apiKey").value){$("apiKey").value="";txt("testStatus","接口地址已改，请为新地址填写密钥。")}
     prev=e.target.value;
    });
   }
  }
  const linked=mode==="codex";
  $("verifyRow").classList.toggle("client-verify",linked);
  $("testProvider").className=linked?"button primary small":"button ghost small";
  $("testProvider").disabled=false;$("applyPrefs").disabled=false;
  $("testStatus").className="secondary grow";
  show("modelNote",!linked);show("testProvider",mode!=="local");
  show("discardPrefs",true);txt("applyPrefs",linked?"直接使用":"应用设置");
  $("applyPrefs").className=linked?"button soft":"button primary";
  finished=false;
  if(linked){
   const field=$("visionModel");
   field.oninput=()=>{
    field.closest("details").querySelector("summary").firstChild.textContent=field.value.trim()?"自定义模型":"使用默认模型";
    finished=false;drawClient();
   };
   drawClient();loadLogin(false);
  }else{
   txt("testStatus",mode==="local"?(info.offline?"离线引擎可用":"离线引擎缺失"):"测试只发送一条简短文字");
   txt("testProvider","测试连接");
  }
 }
 function message(s,tone=""){
  txt("testStatus",s);$("testStatus").className=("secondary grow "+tone).trim();
 }
 function drawClient(keepMessage=false){
  if(mode!=="codex"||!$("clientCard"))return;
  const model=$("visionModel").value.trim(),result=getProof(model),r=getReport();
  $("clientCard").innerHTML=card(model);
  click("redetect",()=>loadLogin(true));
  $("redetect").disabled=!!pending;
  const unavailable=["missing","incompatible","signed_out"].includes(r?.state);
  $("applyPrefs").disabled=!!pending||unavailable;
  show("discardPrefs",!finished);
  txt("applyPrefs",finished?"完成":"直接使用");
  $("applyPrefs").className=finished?"button primary":"button soft";
  if(pending)return;
  txt("testProvider",unavailable?"重新检测":result?"重新验证":"连接并验证");
  $("testProvider").className=result?"button soft small":"button primary small";
  if(keepMessage)return;
  if(unavailable)message("处理好上面的提示后，重新检测即可。");
  else if(result?.vision)message(finished?"已切换到 Codex。打开「读唇」或「核对」即可分析。":"文字和图像已验证。再次验证会使用账号额度。","positive");
  else if(result)message("文字已连接，可通过色块验证图片输入。");
  else message("只发送随机色块图，使用少量额度。验证通过后自动启用。");
 }
 async function loadLogin(force){
  const target=$("clientCard");if(!target||pending)return;
  const btn=$("redetect");btn.disabled=true;btn.textContent="检测中…";
  const r=await checkLogin(force);
  if(!target.isConnected||mode!=="codex")return;
  if(["missing","incompatible","signed_out"].includes(r.state))finished=false;
  info.codex=r.state!=="missing";drawClient(!!pending);
 }
 const validate=c=>{
  if(c.provider==="compatible"){
   let u;try{u=new URL(c.base)}catch{throw Error("请填写完整的接口根地址。")}
   if(!(u.protocol==="https:"||u.protocol==="http:"&&["localhost","127.0.0.1","[::1]"].includes(u.hostname))||u.username||u.password||u.search||u.hash)
    throw Error("请使用 HTTPS 根地址或本机 HTTP 接口，不要附带密钥或查询参数。");
   if(!c.model)throw Error("请填写有视觉能力的模型名称。");
  }
  if(c.provider==="openai"&&!info.openaiEnv&&!c.key)throw Error("请填写 OpenAI API 密钥。");
  if(c.provider==="codex"&&c.model&&!/^[\w][\w./:+-]{0,100}$/.test(c.model))throw Error("请填写模型标识，或留空使用默认模型。");
 };
 function commit(c){Object.assign(config,c);updateHeader();refresh(c.provider)}
 function lock(on){
  for(const el of all("#providers button,#configFields input,#configFields select,#redetect,#applyPrefs"))el.disabled=on;
 }
 async function testConnection(){
  if(pending){pending.cancel();return}
  const c=read(),isCodex=c.provider==="codex",stat=$("testStatus"),btn=$("testProvider");
  if(isCodex&&["missing","incompatible","signed_out"].includes(getReport()?.state))return loadLogin(true);
  try{validate(c)}catch(err){message(err.message,"error");return}
  const start=performance.now();let stage=isCodex?"正在连接 Codex":"正在连接 "+destination(c);
  const ctx=taskCtx(label=>{if(label&&label!=="正在准备")stage=label});
  pending=ctx;lock(true);btn.textContent="取消验证";btn.className="button soft small";
  const tick=()=>{
   if(stat.isConnected&&pending===ctx){
    const sec=Math.floor((performance.now()-start)/1000);
    message(`${stage}… ${sec} 秒${isCodex&&sec>=18?"，仍在等待服务响应":""}`);
   }
  };
  tick();const timer=setInterval(tick,1000);
  try{
   const res=await submit("test",{config:c,vision:isCodex},ctx);
   if(!stat.isConnected||pending!==ctx)return;
   if(isCodex){
    if(getReport()?.version!==res.version||getReport()?.state!=="signed_in")await checkLogin(true);
    if(!stat.isConnected||pending!==ctx)return;
    setProof(c.model,res.vision,res.version,true);
    if(res.vision){commit(c);finished=true}
    message(res.vision?"已连接。打开「读唇」识别口型，或用「核对」检查文字。":res.note,res.vision?"positive":"");
   }else message(res.note,"positive");
  }catch(err){
   if(!stat.isConnected||pending!==ctx)return;
   if(isCodex&&!(err instanceof Aborted)){forgetProof(c.model);finished=false}
   message(err instanceof Aborted?"验证已取消。":err.message,err instanceof Aborted?"":"error");
  }finally{
   clearInterval(timer);
   if(pending===ctx){
    pending=null;
    if(stat.isConnected){
     lock(false);
     if(isCodex)drawClient(true);
     else{btn.textContent="测试连接";btn.className="button ghost small"}
    }
   }
  }
 }
 const view=dialog({title:"模型设置",size:"large",body,ready:()=>{
  draw();
  all("#providers button").forEach(n=>n.onclick=()=>{
   if(mode===n.dataset.provider||pending)return;
   saved[mode]=read();mode=n.dataset.provider;draw();$("dialogMsg")?.remove();
  });
  click("testProvider",testConnection);
 },buttons:[{id:"discardPrefs",label:"取消"},{id:"applyPrefs",label:"应用设置",style:"primary",run:()=>{
  if(pending)return false;
  const c=read();validate(c);commit(c);return true;
 }}]});
 return view.finally(()=>{pending?.cancel()});
}
export function privacy(){
 return dialog({title:"数据与隐私",body:`<div class="stack">
 <p class="desc">原文件保持不变。播放、降噪、离线语音识别、口部定位和候选句比对在电脑上处理。只有点击「开始录音」后才会请求访问麦克风，停止时释放。可选的普通话研究模型需单独确认许可，未安装时从 GitHub 获取。</p>
 <div class="note">${icon("monitor")} 当前分析方式为 ${esc(providers[config.provider])}。${config.online?"云端转写已启用。":"语音默认离线转写。"}选定外部分析后，每次发送前都会再次说明内容。</div>
 <p class="desc">通过 Codex 或 API 送出的数据遵循对应服务的处理规则。口型分析只提交选区的口部图像和帧信息。陈述核对只提交文本与对照材料。云端转写只提交选中的声音。</p>
 <p class="desc">临时媒体在正常关闭程序时清理。导出的文件由你保管，应用意外退出时系统临时目录可能有残留。仅处理有权使用的录音和影像。</p>
 </div>`,buttons:[{label:"完成",style:"primary"}]});
}
export function help(){
 const keys=[["空格","播放 / 暂停"],["← →","逐帧后退 / 前进"],["J · L","后退 / 前进 5 秒"],["I · O","设置选区起点 / 终点"],["R","循环选区"],["K","抓取当前帧或时间标记"],["T","打开 / 关闭口部特写"],["C · M","字幕 / 静音"],["F · Esc","进入 / 退出全屏"],["Ctrl + O","导入视频或录音"],["Ctrl + F","查找转写文本"],["滚轮","缩放画面，放大后可拖动"],["Ctrl + 滚轮","缩放时间轴，滚轮平移"]];
 return dialog({title:"声镜操作指南",size:"large",body:`<div class="stack">
 <p class="desc">选择右上角的「导入」，或把视频、录音拖到窗口里。点击「录音」可直接使用麦克风。用左上角的文件名切换素材。关闭前请导出现场录音和复核记录，下次打开同一份原始文件后可从文件菜单载入记录。</p>
 <p class="desc">接入 Codex 时，打开「模型设置」，选择「Codex」和「连接并验证」。看到文字与图像两项已验证即可使用。「重新检测」只检查本机的安装和登录状态，不发送素材。重新打开声镜后，无需每次重复验证。</p>
 <div class="inset stack gap-sm">${keys.map(k=>`<div class="between desc"><b>${k[0]}</b><span>${k[1]}</span></div>`).join("")}</div>
 <p class="desc">在时间轴拖动选区，或点击字幕时间跳回原片。双击画面局部放大，双击口部小窗聚焦嘴部。点击关键帧数量可查看、标记并保存原图。画面扫描完成后按原帧时间戳步进，超过 60 万帧或缺失时间戳时按标称帧率估算。</p>
 <p class="desc">若系统声音设备长时间不响应，播放器会转为静音预览。请检查系统声音输出或连接耳机，再点音量图标。播放器静音不影响增强和导出。</p>
 <p class="note">口型候选只作参考。人声增强无法重建完全缺失的声音。停顿、表情与口型不是测谎证据，陈述核对只列出需要回查的内容。</p>
 <div class="secondary">声镜 ${esc(info.version)} · 离线语音使用阿里巴巴 FunAudioLLM 的 SenseVoice Small（sherpa-onnx 量化版），口部定位使用 MediaPipe。<br>示例摘自 Wikitongues 与 Ying Li 的《Ying speaking Henan Chinese》6.56–26.40 秒，已截取、转码并生成示例字幕。示例及其改编内容按 CC BY-SA 4.0 提供。来源和组件许可见随附说明。</div>
 </div>`,buttons:[{label:"看操作演示",style:"soft",icon:"play",id:"watchGuide",run:()=>{
   $("movie").pause();
   dialog({title:"声镜操作演示",size:"wide",body:'<video muted playsinline autoplay controls style="display:block;width:100%;border-radius:10px;max-height:62vh" src="help/quick.mp4"></video><p class="quiet" style="margin-top:10px">实机录屏，已调整演示节奏。视频无声，降噪前后试听请打开程序旁的 guide.html。</p>',
    buttons:[{label:"返回指南",style:"soft",run:()=>{help();return false}},{label:"完成",style:"primary"}]});
   return false;
  }},{label:"知道了",style:"primary"}]});
}
