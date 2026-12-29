import {$,all,icon,esc,click,set,txt,show,empty,dialog,menu,task,submit,toast,fmt,stamp,point,safe,baseName,clamp,confirmBox,saveBlob,saveText,download,num} from "./ui.js";

export const levels={original:"原声",light:"轻度",normal:"标准",strong:"强力"};
const srtTime=t=>{
 const s=fmt(t,3);return (s.split(":").length===2?"00:":"")+s.replace(".",",");
};
const demoNotice="示例选自 Wikitongues、Ying Li《Ying speaking Henan Chinese》6.56–26.40 秒，截取、转码、自动转写。示例改编内容按 CC BY-SA 4.0 提供。https://commons.wikimedia.org/wiki/File:WIKITONGUES-_Ying_speaking_Henan_Chinese.webm · https://creativecommons.org/licenses/by-sa/4.0/";
export function exportSrt(m){
 if(!m?.rows.length){toast("请先生成或添加字幕。");return}
 const txt=m.rows.map((r,i)=>`${i+1}\r\n${srtTime(r.start)} --> ${srtTime(r.end)}\r\n${r.text}`).join("\r\n\r\n");
 saveText(txt+"\r\n",baseName(m.name)+".srt","application/x-subrip");
}
function projectData(m){
 const {rows,engine,approximate,asrLevel,picks,lips,phrases,notes,reference,review,span}=m;
 return {format:"shengjing/1",source:{name:m.name,duration:m.duration,size:m.size,signature:m.signature,width:m.width,height:m.height,
  ...(m.demo?{attribution:demoNotice}:{})},rows,engine,approximate,asrLevel,picks,lips,phrases,notes,reference,review,span,
  rankings:(m.rankings||[]).map(({key,...r})=>r),listening:m.listening||[],target:m.target,
  notice:"口型候选不能作为原话。陈述差异不代表主观故意或真假。"};
}
export function noticeSaved(m,uri){
 if(uri&&m.pendingAudio===uri){m.captured=false;m.pendingAudio=null}
 if(uri&&m.pendingJSON?.url===uri){
  if(JSON.stringify(projectData(m))===m.pendingJSON.contents)m.dirty=false;
  m.pendingJSON=null;
 }
}
function contentText(m){
 let lines=["声镜 · 影音复核记录",m.name+"  ·  "+fmt(m.duration),new Date().toLocaleString("zh-CN"),"",
 "语音原文",`${m.engine||"尚无转写"}${m.approximate?" · 时间为估计值":""}${m.asrLevel?" · "+(levels[m.asrLevel]||"")+"音轨":""}`,
 ...m.rows.map(q=>`[${fmt(q.start)} – ${fmt(q.end)}]  ${q.text}${q.edited?"（已编辑）":""}`)];
 if(m.lips.length){
  lines.push("","无声口型 · 待核实，未写入语音字幕");
  for(let l of m.lips){
   const r=l.reply;
   lines.push(`[${fmt(l.start)} – ${fmt(l.end)}]  ${l.language||""} · ${r.provider||""}`);
   for(let q of r.candidates||[])lines.push("候选  "+q.text,"依据  "+q.basis,"歧义  "+q.uncertain);
   if(!r.candidates?.length)lines.push("没有足够信息还原原话。");
   lines.push(r.observation,r.limits);
  }
 }
 if(m.listening?.length){
  lines.push("","音轨对照 · 各自离线转写，可能有误");
  for(let a of m.listening)lines.push(`[${fmt(a.start)} – ${fmt(a.end)}]`,
    "原声  "+(a.original||"未检测到语音"),levels[a.level]+"增强  "+(a.enhanced||"未检测到语音"));
 }
 if(m.rankings?.length){
  lines.push("","中文候选比对 · 只能比较给定说法，所有选项都可能有误");
  for(let r of m.rankings){
   lines.push(`[${fmt(r.start)} – ${fmt(r.end)}]  ${r.provider==="cmlr"?"普通话研究模型":"口型曲线"}  ${r.unclear?"难以区分":"按匹配程度排列"}`);
   for(let [i,v] of r.rank.entries())lines.push(`  ${i+1}. ${v.text}`);
  }
 }
 if(m.picks.length)lines.push("",m.video?"关键帧":"时间标记",...m.picks.map(f=>`[${fmt(f.time,3)}]  ${f.kind}  ${f.note||""}`));
 if(m.reference)lines.push("","对照材料",m.reference);
 if(m.review){
  lines.push("","陈述核对 · "+(m.review.local?"本机规则":"模型辅助"));
  if(!m.review.items.length)lines.push("本次未发现可供核对的明显差异。");
  for(let i of m.review.items){
   const showRow=n=>m.rows[n]?`[${fmt(m.rows[n].start)}]  ${m.rows[n].text}`:"[对照材料]  "+i.reference;
   lines.push(i.topic,showRow(i.a),showRow(i.b),i.detail,i.alternative,i.question,"");
  }
 }
 if(m.notes)lines.push("","我的笔记",m.notes);
 lines.push("","注意：口型候选和陈述差异无法证明某人是否说谎，请结合原片和独立材料核实。");
 if(m.demo)lines.push("",demoNotice);
 return lines.join("\r\n");
}
function toText(v,n=1200){return typeof v==="string"?v.slice(0,n):""}
function loadTarget(t){
 if(!t||![t.x,t.y].every(n=>Number.isFinite(n)&&n>=0&&n<=1))return null;
 const point={x:t.x,y:t.y};
 if(t.fixed&&Number.isFinite(t.width)&&t.width>0&&t.width<2)
  Object.assign(point,{width:t.width,angle:0,visible:clamp(num(t.visible),0,32000),fixed:true});
 return point;
}
export async function restore(file,p){
 const m=p.item;if(!m||!file)return;
 if(file.size>14*1024*1024)throw Error("复核记录文件过大。");
 let d;try{d=JSON.parse(await file.text())}catch{throw Error("无法读取这份 JSON 记录。")}
 if(d?.format!=="shengjing/1"||!Array.isArray(d.rows)||!Array.isArray(d.picks)||!Array.isArray(d.lips)||!Number.isFinite(d.source?.duration))
  throw Error("请选择声镜导出的复核记录。");
 if(Math.abs(d.source.duration-m.duration)>.15||d.source.size!==m.size||d.source.signature&&d.source.signature!==m.signature)
  throw Error("记录与当前素材不匹配。请先打开对应的原始媒体文件。");
 if(!await confirmBox("载入复核记录？",`将用「${file.name}」里的字幕、标记和笔记替换当前记录。`,"应用记录"))return;
 const good=r=>r&&Number.isFinite(r.start)&&Number.isFinite(r.end)&&r.start>=0&&r.end>r.start&&r.end<=m.duration+.1;
 const rows=d.rows.filter(good).map(r=>({start:r.start,end:r.end,text:toText(r.text,4000),edited:!!r.edited})).sort((a,b)=>a.start-b.start);
 const picks=d.picks.filter(f=>Number.isFinite(f?.time)&&f.time>=0&&f.time<=m.duration).map(f=>({time:f.time,kind:toText(f.kind,32),note:toText(f.note,500),manual:!!f.manual}));
 const lips=d.lips.filter(q=>good(q)&&Array.isArray(q?.reply?.candidates)).map(q=>({
  start:q.start,end:q.end,target:loadTarget(q.target),language:toText(q.language,60),reply:{provider:toText(q.reply.provider,35),observation:toText(q.reply.observation),raw:toText(q.reply.raw,250),
  limits:toText(q.reply.limits),candidates:q.reply.candidates.filter(Boolean).slice(0,5).map(c=>({text:toText(c.text),basis:toText(c.basis),uncertain:toText(c.uncertain)}))}
 }));
 const review=Array.isArray(d.review?.items)?{local:!!d.review.local,items:d.review.items.filter(i=>Number.isInteger(i?.a)&&i.a>=0&&i.a<rows.length&&Number.isInteger(i.b)&&i.b>=-1&&i.b<rows.length).slice(0,50).map(i=>({
  a:i.a,b:i.b,reference:toText(i.reference),topic:toText(i.topic),detail:toText(i.detail),alternative:toText(i.alternative),question:toText(i.question)
 }))}:null;
 const listening=(Array.isArray(d.listening)?d.listening:[]).filter(q=>good(q)&&["light","normal","strong"].includes(q.level)).map(q=>({
  start:q.start,end:q.end,level:q.level,original:toText(q.original,500),enhanced:toText(q.enhanced,500)}));
 const rankings=(Array.isArray(d.rankings)?d.rankings:[]).filter(q=>good(q)&&Array.isArray(q.rank)).map(q=>{
  const count=Number.isInteger(q.count)&&q.count>=10&&q.count<=200?q.count:null;
  const target=loadTarget(q.target);
  const rank=q.rank.filter(Boolean).slice(0,12).map(r=>({text:toText(r.text,1200),
   markers:count&&Array.isArray(r.markers)?r.markers.filter(t=>Number.isInteger(t?.at)&&t.at>=0&&t.at<count).slice(0,80).map(t=>({char:toText(t.char,3),at:t.at})):[]}));
  return {start:q.start,end:q.end,count,rank,target,phrases:toText(q.phrases),unclear:!!q.unclear,similar:!!q.similar,
   key:[m.id,q.start.toFixed(3),q.end.toFixed(3),JSON.stringify(target)].join("|"),provider:q.provider==="cmlr"?"cmlr":"local"};
 });
 p.anchor=null;p.target=loadTarget(d.target);
 Object.assign(m,{rows,picks,lips,listening,rankings,target:p.target,engine:toText(d.engine),approximate:!!d.approximate,asrLevel:toText(d.asrLevel,20),
     notes:toText(d.notes,12000),reference:toText(d.reference,4000),phrases:toText(d.phrases),review,dirty:false,rank:null});
 p.setSpan(...(Array.isArray(d.span)&&d.span.length===2&&d.span.every(Number.isFinite)?d.span:[0,m.duration]));
 p.timeline.syncFrames();p.activeRow=-2;p.seek(p.span[0]);
 toast("已载入复核记录。");return true;
}
export async function exportDialog(p){
 const m=p.item;if(!m)return;
 p.pause();const filename=baseName(m.name);
 const choices=[
  ...(m.recordRaw?[["raw","mic","原始录音","保留录制格式，可配合 JSON 再次载入",true]]:[]),
  ["wav","audio-lines","人声音轨","WAV 无损编码或 MP3 压缩音频",m.audio],
  ["mp4","film","视频片段","MP4 · 包含当前所选音轨",m.video],
  ["srt","captions","字幕","SRT · 带时间码，可导入剪辑软件",m.rows.length],
  ["txt","file-text","复核报告","TXT · 原话、口型候选、核对和笔记",true],
  ["json","file-json","可继续编辑的记录","JSON · 不包含原片或 API 密钥",true],
  ["png","camera","当前帧","PNG · 保存原分辨率画面",m.video]
 ];
 let format=choices.find(r=>r[4])[0];
 const body=`<div class="stack"><div class="form-grid" id="exportChoices">${choices.map(([k,ico,title,sub,ok])=>`<button data-kind="${k}" class="option" ${ok?"":"disabled"}>${icon(ico)}<div class="grow"><b>${title}</b><p>${sub}</p></div></button>`).join("")}</div>
 <div class="form-grid" id="spec"><label class="field"><span>导出范围</span><select id="expRange"><option value="all">全部素材（${fmt(m.duration)}）</option>${p.selected?`<option selected value="cut">仅选区（${fmt(p.span[1]-p.span[0])}）</option>`:""}</select></label>
 <label class="field" id="fmtLabel"><span>音频格式</span><select id="expFmt"><option value="wav">WAV · 48 kHz</option><option value="mp3">MP3 · 192 kbps</option></select></label></div>
 <div class="note" id="expInfo"></div></div>`;
 const select=k=>{
  format=k;const av=["mp4","wav"].includes(k);
  all("#exportChoices button").forEach(b=>b.classList.toggle("active",b.dataset.kind===k));
  show("spec",av);show("fmtLabel",k==="wav");
  if(k==="raw"){txt("expInfo","按原始格式保存未增强的完整录音。再次编辑时，先打开这份原始文件，再载入复核记录。");return}
  txt("expInfo",av?(m.audio?`当前导出${m.level==="original"?"原声":levels[m.level]+"增强音轨"}。如需更换，请先在主界面切换试听。`:"视频没有音轨，将导出无声画面。"):k==="png"?"保存 "+fmt(p.time,3)+" 的原始画面，不含字幕、特写窗或缩放效果。":"此格式导出完整素材的记录。口型候选与语音原文会分开保留。")
 };
 const result=await dialog({title:"导出",body,size:"large",ready:()=>{
   all("#exportChoices button").forEach(b=>b.onclick=()=>select(b.dataset.kind));select(format);
  },buttons:[{label:"取消"},{label:"导出文件",style:"primary",id:"saveExport",icon:"download",run:()=>({
   kind:format==="wav"?$("expFmt").value:format,span:$("expRange").value==="cut"?[...p.span]:[0,m.duration]
  })}]});
 if(!result)return;
 const {kind,span}=result;
 if(kind==="raw"){m.pendingAudio=saveBlob(m.recordRaw,m.recordRaw.name);return}
 if(kind==="srt"){exportSrt(m);return}
 if(kind==="txt"){saveText(contentText(m),filename+"_复核报告.txt");return}
 if(kind==="json"){
  const doc=projectData(m),url=saveText(JSON.stringify(doc,null,2),filename+"_复核记录.json","application/json",false);
  if(window.chrome?.webview)m.pendingJSON={url,contents:JSON.stringify(doc)};
  return
 }
 if(kind==="png"){saveFrame(p,p.time);return}
 const [start,end]=span;
 let dest=filename+(m.level==="original"?"_原片":"_"+levels[m.level]+"增强")+(start>0||end<m.duration?"_"+point(start):"")+"."+kind;
 const out=await task("正在导出",ctx=>submit("export",{id:m.id,level:m.level,start,end,format:kind},ctx));
 download("media/"+m.id+"/"+out.file+"?name="+encodeURIComponent(dest),dest)
}
export function saveFrame(p,t){
 t=p.frameTime(t);
 const name=baseName(p.item.name)+"_"+point(t)+".png";
 download(p.frameURL(t)+"&name="+encodeURIComponent(name),name);
}
export class Frames{
 constructor(p,callbacks){
  this.p=p;this.hooks=callbacks;
  click("mark",()=>this.capture());click("capture",()=>this.capture());
  click("shelf",()=>this.hooks.tab("frames"));click("closeFrames",()=>this.hooks.back());
 }
 capture(){
  const m=this.p.item;if(!m)return;
  this.p.pause();const t=this.p.frameTime();
  let f=m.picks.find(x=>x.manual&&Math.abs(x.time-t)<(m.video?.00002:.015));
  if(!f){f={time:t,manual:true,note:"",kind:m.video?"手动截帧":"手动标记"};m.picks.push(f);m.dirty=true}
  this.p.timeline.syncFrames();this.hooks.tab("frames");
  this.render();$("frameBody").scrollTop=0;
  toast(m.video?"已截取 "+fmt(t,3)+" 的原片画面。":"已标记 "+fmt(t,3)+"。");
 }
 async inspect(f){
  const p=this.p,m=p.item;p.pause();p.seek(f.time);
  const body=`<div class="stack">${m.video?`<img class="image-large" src="${p.frameURL(f.time)}" alt="原始画面">`:""}
  <div class="between"><strong>${fmt(f.time,3)}</strong><span class="tag">${esc(f.kind)}</span></div>
  <label class="field"><span>笔记</span><textarea id="frameNote" maxlength="500" placeholder="记录这处需要回看的细节。">${esc(f.note||"")}</textarea></label></div>`;
  const buttons=[{label:"移除",style:"danger",run:()=>{m.picks=m.picks.filter(v=>v!==f);m.dirty=true;p.timeline.syncFrames();this.render()}}];
  if(m.video)buttons.push({label:"保存 PNG",icon:"download",style:"soft",run:()=>{saveFrame(p,f.time);return false}});
  buttons.push({label:"完成",style:"primary",run:()=>{f.note=$("frameNote").value.trim();m.dirty=true;this.render()}});
  await dialog({title:m.video?"关键帧":"时间标记",size:m.video?"wide":"",body,buttons})
 }
 render(){
  const p=this.p,m=p.item;if(!m)return;
  txt("frameTitle",m.video?"关键帧":"时间标记");txt("frameCount",m.picks.length);
  set("capture",icon(m.video?"camera":"bookmark")+(m.video?"截取当前帧":"标记当前时间"));
  const list=m.picks.slice().sort((a,b)=>Number(!!b.manual)-Number(!!a.manual)||(a.manual?b.time-a.time:a.time-b.time));
  const count=list.filter(v=>v.manual).length;
  let html=m.video?'<p class="secondary">自动提取画面变化较大的时刻。点击缩略图可定位并添加笔记。</p>':'<p class="secondary">用 K 键标记需要回听的时刻，点击时间可添加笔记。</p>';
  for(let manual of [true,false]){
   const items=list.map((f,i)=>({...f,index:i})).filter(f=>!!f.manual===manual);
   if(!items.length)continue;
   html+=`<div class="section"><div class="between"><h3>${manual?"手动标记":"自动提取"}</h3><span class="quiet">${items.length} 项</span></div>`;
   if(m.video){
    html+=`<div class="frame-grid">${items.map(f=>`<div class="frame-card">
     <button class="frame-preview" data-shot="${f.index}" title="查看原片并编辑笔记"><img alt="原片截图" loading="lazy" src="${p.frameURL(f.time,true)}"><span>${fmt(f.time)}</span></button>
     <div class="between"><span title="${esc(f.note||f.kind)}">${esc(f.note||f.kind)}</span><button class="icon-btn" data-save="${f.index}" aria-label="保存 PNG" title="保存原始 PNG">${icon("download")}</button></div></div>`).join("")}</div>`
   }else html+=items.map(f=>`<button class="option" data-shot="${f.index}">${icon("bookmark")}<div class="grow"><b>${fmt(f.time,3)}</b><p>${esc(f.note||f.kind)}</p></div></button>`).join("");
   html+="</div>";
  }
  if(!list.length)html+=empty("bookmark","暂无标记","播放到需要的位置后，点击下方按钮。");
  set("frameBody",html);
  for(let n of all("[data-shot]",$("frameBody")))n.onclick=()=>this.inspect(list[+n.dataset.shot]);
  for(let n of all("[data-save]",$("frameBody")))n.onclick=()=>saveFrame(p,list[+n.dataset.save].time);
 }
}
