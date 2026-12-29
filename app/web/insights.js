import {$,all,icon,esc,click,set,txt,show,empty,dialog,menu,task,submit,toast,fmt,stamp,safe,saveBlob,baseName,point,clamp} from "./ui.js";
import {config,settings,consent,providers} from "./preferences.js";
import {extract,comparePhrases,localMouth,indistinguishable} from "./vision.js";

const zhNum="零〇一二两三四五六七八九十百千万亿0-9";
const measure=new RegExp(`([${zhNum}]+(?:[.点][零〇一二两三四五六七八九0-9]+)?)(万元|人民币|小时|分钟|公里|个月|个人|公斤|千米|元|块|点|时|名|人|次|份|位|个|岁|天|日|号|年|月|米|%)`,"g");
const aliases={块:["元",1],万元:["元",10000],小时:["分钟",60],公里:["米",1000],千米:["米",1000],时:["点",1],个人:["人",1]};
function numberValue(str){
 const value=str.replace(/[零〇一二两三四五六七八九]/g,ch=>String("零一二三四五六七八九".indexOf(ch==="两"?"二":ch==="〇"?"零":ch))).replace("点",".");
 if(/^\d+(\.\d+)?$/.test(value))return Number(value);
 let total=0,block=0,part="";
 for(const ch of value){
  const units={十:10,百:100,千:1000,万:1e4,亿:1e8},unit=units[ch];
  if(!unit){part+=ch;continue}
  if(unit>=10000){total+=(block+Number(part))*unit;block=0}
  else block+=Number(part||"1")*unit;
  part="";
 }
 return total+block+Number(part);
}
function facts(text){
 const list=[];
 for(const m of text.matchAll(measure)){
  const a=m.index,b=a+m[0].length;
  const context=text.slice(Math.max(0,a-9),a).split(/[，。；,;!?！?？]/).pop()+text.slice(b,b+8).split(/[，。；,;!?！?？]/)[0];
  const words=new Set([...context].filter(k=>!/[时我的了是在有和就也与第都个和这那吗呢啊，。！ 、]/.test(k)));
  const [unit,scale]=aliases[m[2]]||[m[2],1];
  let value=numberValue(m[1])*scale;
  const before=text.slice(Math.max(0,a-3),a);
  if(unit==="点"&&/下午|晚上|傍晚/.test(before)&&value<12)value+=12;
  if(unit==="点"&&/凌晨/.test(before)&&value===12)value=0;
  list.push({value,unit,context,words,raw:m[0]});
 }
 return list;
}
function polarity(text){
 if(/[?？]|(?:是否|可能|大概|假如|如果|也许|应该|没准|据说|并非|不一定|不是.*而是|从来都不)/.test(text))return null;
 const clean=text.replace(/[。！？；，,.!;、“”‘’\s]/g,"").replace(/(?:确实|真的|的确|已经|曾经|亲自|当时)/g,"");
 const match=clean.match(/^(.*?)(从来没有|从未|并没有|没有|未曾|没|并不|未|不)?(参加|在场|在|到过|去过|去|见过|见到|收到|支付|付款|签署|签过|签字|拿到|同意|知道|认识|确认|联系|看见|看过|听到|买过|负责|说过|出席|交付|提交|完成|办理|接触|发出|转账|发生|承认|借过|遇到|离开|进入|拥有|有)(.*)$/);
 if(!match||match[1].length>18||match[1].includes("说")||clean.length>68)return null;
 const key=match[1]+match[3]+match[4].replace(/^了|了$/g,"");
 if(key.length<4||/[没不未]/.test(key))return null;
 return {key,negative:!!match[2]};
}
export function localReview(rows,ref){
 const docs=rows.map((r,i)=>({text:r.text,id:i})).concat(ref.split(/[。\r\n；]/).map(x=>x.trim()).filter(Boolean).map(text=>({text,id:-1})));
 const groups=new Map(),out=[],seen=new Set(),claims=new Map();
 for(let d of docs){
  for(const s of d.text.split(/[。！；;!]/)){
   const claim=polarity(s);if(!claim)continue;
   const prev=claims.get(claim.key);
   if(prev&&prev.negative!==claim.negative&&d.id!==prev.id&&prev.id>=0){
    out.push({a:prev.id,b:d.id,reference:d.id===-1?d.text:"",topic:"肯定与否定表述待核对",
     detail:"两处对同一表述使用了不同的肯定或否定词。",alternative:"可能是转写漏字、说话人不同、随后的更正或场景改变。",
     question:"这两处说的是同一人、同一时间和同一件事吗？"});
    if(out.length>=20)return out;
   }
   if(d.id>=0)claims.set(claim.key,{...claim,id:d.id});
  }
  for(const f of facts(d.text)){
   const earlier=groups.get(f.unit)||[];
   for(let j=earlier.length-1;j>=Math.max(0,earlier.length-35);j--){
    const prev=earlier[j],k=prev.id+"_"+d.id+"_"+f.unit;
    if(d.id===prev.id||prev.id<0||Math.abs(f.value-prev.value)<1e-7||seen.has(k))continue;
    const shared=[...f.words].filter(x=>prev.words.has(x));
    if(shared.length<2)continue;
    seen.add(k);
    out.push({a:prev.id,b:d.id,reference:d.id<0?d.text:"",
     topic:"数字或时间待核对",detail:`相近表述中分别出现“${prev.raw}”和“${f.raw}”。`,
     alternative:"可能指不同对象、阶段或统计口径，也可能是转写偏差。",question:"两处数字对应的是同一件事、同一时间吗？"});
    if(out.length>=20)return out;
   }
   earlier.push({...f,id:d.id});groups.set(f.unit,earlier);
  }
 }
 return out;
}
const previewHtml=scan=>{
 if(!scan)return "";
 const c=scan.clip;
 const frames=scan.preview.filter((_,i,arr)=>arr.length<=4||[0,Math.floor(arr.length/3),Math.floor(arr.length*2/3),arr.length-1].includes(i)).slice(0,4);
 return `<div class="section"><div class="between"><h3>口部序列</h3><button class="text-btn" id="filmSheet">查看逐帧图</button></div>
 <div class="strip">${frames.map(p=>`<button data-seekt="${p.t}" title="跳至 ${fmt(p.t)}"><img alt="口部帧" src="${p.url}"></button>`).join("")}</div>
 <div class="mini-stats"><span><strong>${c.visible} / ${c.count}</strong>${c.manual?"框选帧":"定位帧"}</span><span><strong>${Math.round(c.median)} px</strong>${c.manual?"估计口宽":"口宽中位数"}</span><span><strong>${(c.end-c.start).toFixed(2)} s</strong>片段时长</span></div>
 ${scan.reason?`<div class="note warm" id="scanReason" role="status">${esc(scan.reason)}</div>`:c.manual?'<p class="quiet">固定框不会识别人物。请确认所有画面均是同一个人的口部。</p>':""}</div>`;
};
function lipResultHTML(result){
 const {reply}=result;
 if(!reply)return "";
 const hypothesis=(reply.candidates||[]).map((q,i)=>`<div class="inset stack gap-sm">
  <div class="between"><h3>候选 ${i+1}</h3><span class="tag">未核实</span></div>
  <p class="speech-line">${esc(q.text)}</p><p class="secondary">${esc(q.basis)}</p>
  ${q.uncertain?`<p class="quiet">歧义 · ${esc(q.uncertain)}</p>`:""}</div>`).join("");
 const limits=reply.limits||"相似口型对应多种发音，不能据此确定原话。";
 return `<div class="section">
  <div class="between"><h3>无声读唇结果</h3><span class="quiet">${esc(reply.provider==="cmlr"?"本机普通话 · 研究":providers[reply.provider]||"模型")}</span></div>
  ${hypothesis||'<div class="note warm">无法可靠还原原话，未生成候选句。</div>'}
  <p class="desc" style="margin-block:8px">${esc(reply.observation)}</p><p class="quiet">${esc(limits)}</p>
  ${reply.raw?`<details class="research-raw"><summary>查看未筛选的模型输出</summary><p class="note warm">这串字符可能完全错误，请勿当作原话。</p><p>${esc(reply.raw)}</p></details>`:""}</div>`;
}

export class Insights{
 constructor(p,hooks,system){
  this.p=p;this.hooks=hooks;this.lang="普通话";this.cached=null;this.system=system;
  this.study=false;this.accepted=false;this.history=null;
  click("lipSource",()=>this.study?menu($("lipSource"),[["普通话研究模型",()=>{},{on:true}],["切回 "+providers[config.provider],()=>{this.study=false;this.renderLips()}],["其他模型设置",()=>{this.study=false;this.renderLips();settings()}]],"当前读唇方式"):settings());
  click("lipLanguage",()=>menu($("lipLanguage"),["普通话","粤语","英语","日语","韩语","不指定"].map(s=>[s,()=>{
   this.lang=s;if(s!=="普通话")this.study=false;$("lipLanguage").querySelector("span").textContent=s;this.renderLips()
  },{on:s===this.lang}]),"口型语言提示"));
  click("lipHelp",()=>dialog({title:"如何识别口型",body:`<div class="stack">
    <p class="desc">先选 0.4 到 8 秒的一小句。正面、高清、少遮挡、单人说话的画面更合适。选区越短，越容易检查是哪几个音节。</p>
    <p class="desc">自动定位会逐帧提取嘴部。多人时点「指定人物」再点击该人物的嘴。没有完整人脸时，可手动框选口部，固定框只适合人物位置稳定的片段。</p>
    <p class="note">只看口型时，不同发音可能完全一样。多模态模型只能返回猜测。默认的中文比对使用发音规则与开合曲线，都会出错。结果不会写入语音字幕。</p>
    <p class="desc">仅做个人研究时，可启用本机普通话模型。它会以每秒 25 次的频率采样，分别分析不同视图，保留较稳定的候选字。也可输入已知的中文短句作逐帧比对。采样不能补回低帧率视频中缺失的动作。</p>
    <p class="desc">如有音轨，切回「转写」独立回听。可在「导出」里保存带时间的复核记录。</p>
   </div>`,buttons:[{label:"知道了",style:"primary"}]}));
  click("analyzeLip",()=>safe(()=>this.runLip()));
  click("reviewHelp",()=>dialog({title:"核对能说明什么",body:`<div class="stack"><p class="desc">本机规则检查相近句子里的数字、时间及简单的肯定与否定表述。连接模型后还可比较地点和事件。点原文时间可回到对应位置。</p>
   <p class="note">口型、停顿、眼神或声音变化无法可靠证明某人在说谎。前后表述不同也可能来自口误、转写误差、时间变化或不同说话人。请回听上下文，并对照独立材料。</p></div>`,buttons:[{label:"知道了",style:"primary"}]}));
  click("compare",()=>safe(()=>this.runReview(config.provider==="local")));
 }
 get item(){return this.p.item}
 get range(){
  const p=this.p;if(p.selected)return p.span;
  const cur=p.currentRow();if(cur&&cur.end-cur.start<=8)return [cur.start,cur.end];
  const a=Math.min(p.time,Math.max(0,p.duration-3));
  return [a,Math.min(a+4,p.duration)];
 }
 rangeKey(a,b){
  return [this.item.id,a.toFixed(3),b.toFixed(3),JSON.stringify(this.item.target||null)].join("|");
 }
 async toggleStudy(){
  this.history=null;
  if(this.study){this.study=false;this.item.rank=null;this.renderLips();return}
  this.p.pause();
  if(!this.accepted){
   const cached=this.system.research;
   const legal=await fetch("licenses/lip-research.txt").then(q=>q.ok?q.text():Promise.reject()).catch(()=>"");
   if(!legal)throw Error("研究模型许可文件缺失，请重新完整解压。");
   const yes=await dialog({title:"启用普通话读唇研究模型？",body:`<div class="stack">
    <p class="desc">该模型用连续的口部图像推测普通话字词，全程在本机运行。它可能把一句话几乎全部识别错，适合研究和候选复核。</p>
    <div class="note warm">此入口仅供个人研究与私人学习，不得商用。模型来自 Dantian777 / Lip_Reader，使用 CMLR 视觉语音模型。请确认你的用途符合许可。</div>
    <p class="desc">${cached?"本机已经有模型文件，启用时只在本机校验。":"启用后会从 GitHub 下载约 188 MB 的模型文件到程序目录，下载过程不发送素材。"}该选择仅对本次会话生效。</p>
    <details class="research-raw"><summary>查看模型许可原文</summary><pre>${esc(legal)}</pre></details></div>`,
    buttons:[{label:"取消"},{label:cached?"同意并启用":"同意并下载",value:true,style:"primary",id:"allowStudy"}]});
   if(!yes)return;
   try{
    await task("准备普通话模型",ctx=>submit("prepare-vsr",{privateStudy:true,download:!cached},ctx));
   }catch(e){if(cached)this.system.research=false;throw e}
   this.system.research=true;this.accepted=true;
  }
  this.study=true;this.item.rank=null;this.renderLips();
  toast("已切换为本机研究模型。可直接识别一小段口型，或输入候选比对。",5000);
 }
 async studyRequest(scan,lines=[]){
  if(!this.accepted||!this.study)throw Error("请先确认研究许可。");
  return task("普通话视觉语音分析",ctx=>submit("visual-speech",
    {id:this.item.id,...localMouth(scan),lines},ctx));
 }
 async listen(){
  const p=this.p,m=this.item,[a,b]=this.range;
  if(!m?.audio||b-a<.39||b-a>8.001)throw Error("请选择有声音的 0.4 至 8 秒片段。");
  p.pause();
  const strength=m.strength||"normal";
  const old=m.listening?.find(x=>Math.abs(x.start-a)<.001&&Math.abs(x.end-b)<.001&&x.level===strength);
  const pair=old||await task("在本机转写两条音轨",ctx=>submit("audio-reference",{id:m.id,start:a,end:b,level:strength},ctx));
  if(m!==this.item)return;
  if(!old){
   m.listening??=[];m.listening.unshift({...pair,start:a,end:b});m.dirty=true;
  }
  this.renderLips();
  $("listenPair")?.scrollIntoView({block:"nearest"});
 }
 async scan(){
  const m=this.item,[a,b]=this.range;
  if(b-a>8.001||b-a<.39)throw Error("请在时间轴选取 0.4 到 8 秒的一小段话。");
  const key=this.rangeKey(a,b);
  if(this.cached?.key===key){
   if(this.cached.result.reason)$("scanReason")?.scrollIntoView({block:"nearest"});
   return this.cached.result;
  }
  this.p.pause();this.p.setSpan(a,b);this.p.seek(a);
  const target=this.p.target||null;
  const result=await task("准备本地口部定位",async ctx=>{
   const was=this.p.tracking;this.p.tracking=false;
   try{return await extract(m,a,b,target,ctx)}finally{if(was&&this.item===m){this.p.tracking=true;this.p.renderFace()}}
  });
  if(this.item!==m)return;
  this.cached={key,result};this.renderLips();
  if(result.reason)$("scanReason")?.scrollIntoView({block:"nearest"});
  return result;
 }
 async runLip(){
  if(!this.item?.video)return;
  const m=this.item;
  const scan=await this.scan();
  if(!scan||scan.reason)return;
  if(!this.study&&config.provider==="local"){
   this.showSheets(scan);return;
  }
  const {clip,images}=scan;
  const [a,b]=[clip.start,clip.end];
  let reply;
  if(this.study)reply=await this.studyRequest(scan);
  else{
  const allowed=await consent("vision",`将发送 ${fmt(a)}–${fmt(b)} 的 ${clip.count} 帧口部特写、帧数和语言提示。不会发送音频、字幕或整段视频。${clip.manual?"使用的是手动框，请先确认框内没有其他敏感内容。":""}`);
  if(!allowed||this.item!==m)return;
  reply=await task("分析无声画面",ctx=>submit("vision",{id:m.id,config,images,clip:{...clip,language:this.lang,seconds:b-a}},ctx));
  }
  const entry={start:a,end:b,reply,source:"无声口部图像",language:this.lang,clip,target:m.target};
  this.history=null;
  m.lips=m.lips.filter(v=>Math.abs(v.start-a)>.001||Math.abs(v.end-b)>.001||v.reply.provider!==reply.provider
    ||JSON.stringify(m.target)!==JSON.stringify(v.target||null));m.lips.unshift(entry);m.dirty=true;
  this.renderLips();$("lipBody").querySelector(".result-block")?.scrollIntoView({block:"nearest"});
 }
 renderLips(){
  const m=this.item,p=this.p;
  show("lipBottom",!!m?.video);
  if(!m?.video){set("lipBody",empty("video-off","需要带画面的视频","录音没有口部画面。你仍可使用语音转写、人声增强与陈述核对。"));return}
  const [a,b]=this.range,key=this.rangeKey(a,b);
  const scan=key===this.cached?.key?this.cached.result:null;
  const sameSpan=r=>r&&Math.abs(r.start-a)<.003&&Math.abs(r.end-b)<.003;
  const result=m.lips.find(r=>sameSpan(r)&&JSON.stringify(r.target||null)===JSON.stringify(m.target||null)&&
    (this.history&&m.lips.includes(this.history)&&sameSpan(this.history)?r===this.history:this.study?r.reply.provider==="cmlr":r.reply.provider!=="cmlr"));
  const pair=m.listening?.find(r=>sameSpan(r)&&r.level===m.strength);
  const message=b-a>8.001||b-a<.39?"请将时间范围调整为 0.4–8 秒。":"只分析口部画面。不同的发音可能有相同口型，候选需回听或另行核实。";
  const provider=this.study?"本机普通话 · 研究":providers[config.provider];
  $("lipSource").querySelector("span").textContent=provider;
  $("analyzeLip").querySelector("span").textContent=this.study?"在本机识别口型":config.provider==="local"?"查看本地口部序列":"识别选区口型";
  set("lipBody",`<p class="secondary">${message}</p>
  <div class="clip-card"><div class="between"><b id="lipDuration">${fmt(a)} – ${fmt(b)}</b><button class="text-btn" id="selectClip">更改选区</button></div></div>
  <div class="pillbar"><button id="autoTarget" class="${!p.target?"on":""}">${icon("scan-face")}自动定位</button><button id="chooseTarget" class="${p.target&&!p.target.fixed?"on":""}">指定人物</button><button id="fixedTarget" class="${p.target?.fixed?"on":""}">手动框选</button></div>
  <div class="between section"><button class="text-btn" id="inspectMotion">${icon("film")}本地逐帧预览</button><button class="text-btn" id="focus">${icon("focus")}聚焦口部</button></div>
  ${this.lang==="普通话"?`<div class="research-line"><span>普通话专用模型 <small>仅个人研究</small></span><button class="text-btn" id="studyMode">${this.study?"已启用 · 关闭":"启用"}</button></div>`:""}
  ${previewHtml(scan)}
  ${result?`<div class="result-block">${lipResultHTML(result)}</div>`:""}
  ${m.audio?`<div class="section"><div class="between"><h3>音轨对照</h3><button class="text-btn" id="listenBoth">${icon("audio-lines")}本地转写两版</button></div>
   ${pair?`<div class="listen-pair" id="listenPair">
    <div><b>原声</b><p>${esc(pair.original||"未检测到语音")}</p></div>
    <div><b>${({strong:"强力",normal:"标准",light:"轻度"})[pair.level]}增强</b><p>${esc(pair.enhanced||"未检测到语音")}</p></div>
    <div class="between"><small>两版均为语音转写，可能有误。</small><button id="useTakes" class="text-btn" ${!pair.enhanced&&!pair.original?"disabled":""}>填入候选</button></div></div>`
     :'<p class="quiet">分别识别选区原声和增强音轨。与无声读唇独立，不修改已有字幕。</p>'}</div>`:""}
  <div class="section"><div class="between"><h3>中文候选比对</h3><span class="tag">离线</span></div>
   <p class="quiet">已知可能的说法时，可输入 2–12 句，${this.study?"按连续发音逐帧比对":"比对嘴部开合与圆唇顺序"}。仅供筛选。</p>
   <textarea id="phrases" maxlength="1200" placeholder="每行一句，例如&#10;我们明天见&#10;我们后天见" style="margin:9px 0 5px;height:83px">${esc(m.phrases)}</textarea>
   <button id="comparePhrases" class="button light small">${icon("list-checks")}比对候选</button>
   <div id="ranking"></div></div>
  ${m.lips.length?`<div class="section"><h3>已分析片段</h3><div class="pillbar">${m.lips.map((v,i)=>`<button class="jump" data-lip="${i}">${fmt(v.start)} – ${fmt(v.end)} · ${esc(providers[v.reply.provider]||"本机研究")}</button>`).join("")}</div></div>`:""}
  ${m.rankings?.length?`<div class="section"><h3>过往比对</h3><div class="pillbar">${m.rankings.map((v,i)=>`<button class="jump" data-rank="${i}">${fmt(v.start)} · ${v.rank.length} 句</button>`).join("")}</div></div>`:""}
  ${!this.study&&config.provider==="local"?'<p class="note">开放式读唇可连接本机 Codex 或支持图像的 API。个人学习可选普通话研究模型。</p>':""}`);
  if($("studyMode"))click("studyMode",()=>safe(()=>this.toggleStudy()));
  if(m.audio)click("listenBoth",()=>safe(()=>this.listen()));
  if($("useTakes"))click("useTakes",()=>{
   const lines=m.phrases.split("\n").map(s=>s.trim()).filter(Boolean);
   const simple=s=>s.replace(/[\s。！？,.!，、？]/g,"");
   for(const line of [pair.original,pair.enhanced]){
    if(line&&!lines.some(k=>simple(k)===simple(line))&&lines.length<12)lines.push(line);
   }
   m.phrases=lines.join("\n").slice(0,1200);m.rank=null;m.dirty=true;$("phrases").value=m.phrases;
   set("ranking","");$("phrases").focus();
   if(lines.length===1)toast("两版相同或仅有一版可用。可再加一句不同的中文候选。");
  });
  click("selectClip",()=>p.timeline.rangeDialog());click("autoTarget",()=>p.resetTarget());
  click("chooseTarget",()=>p.setMode("person"));click("fixedTarget",()=>p.setMode("box"));
  click("focus",()=>safe(async()=>{if(!p.tracking)await p.toggleTrack(true);if(p.anchor)p.focusMouth();else toast("暂未找到口部，可尝试手动框选。")}));
  click("inspectMotion",()=>safe(async()=>{const r=await this.scan();if(r&&!r.reason)this.showSheets(r)}));
  if(scan)click("filmSheet",()=>this.showSheets(scan));
  $("phrases").oninput=e=>{m.phrases=e.target.value;m.rank=null;m.dirty=true;set("ranking","")};
  click("comparePhrases",()=>safe(async()=>{
   const lines=m.phrases.split(/\n/).filter(v=>v.trim());
   if(lines.length<2||lines.length>12)throw Error("请每行输入一句，共 2–12 句中文。");
   const r=await this.scan();if(!r||r.reason)return;
   const rank=this.study?await this.studyRequest(r,lines):await comparePhrases(lines,r);
   if(await indistinguishable(rank.rank.map(q=>q.text))){rank.unclear=true;rank.similar=true}
   m.rank={...rank,start:r.clip.start,end:r.clip.end,target:m.target,phrases:m.phrases,key:this.rangeKey(r.clip.start,r.clip.end)};
   m.rankings=[m.rank,...(m.rankings||[]).filter(x=>x.key!==m.rank.key||x.phrases!==m.rank.phrases||x.provider!==m.rank.provider)];
   m.dirty=true;
   this.renderLips();$("ranking").scrollIntoView({block:"nearest"});
  }));
  this.renderRanking();
  for(let btn of all("[data-seekt]",$("lipBody")))btn.onclick=()=>p.seek(+btn.dataset.seekt);
  for(let btn of all("[data-lip]",$("lipBody")))btn.onclick=()=>{
   const v=m.lips[+btn.dataset.lip];this.history=v;this.revisit(v);
   $("lipBody").querySelector(".result-block")?.scrollIntoView({block:"nearest"});
  };
  for(let btn of all("[data-rank]",$("lipBody")))btn.onclick=()=>{
   const v=m.rankings[+btn.dataset.rank];m.rank=v;m.phrases=v.phrases;this.revisit(v);
   v.key=this.rangeKey(v.start,v.end);this.renderRanking();$("ranking")?.scrollIntoView({block:"nearest"});
  };
 }
 revisit(v){
  const p=this.p;p.pause();p.anchor=null;p.target=p.item.target=v.target||null;
  p.seek(v.start);p.setSpan(v.start,v.end);p.toggleTrack(true);
 }
 renderRanking(){
  const r=this.item?.rank;if(!r||!$("ranking")||r.key!==this.rangeKey(...this.range))return;
  set("ranking",`<div class="section stack gap-sm"><p class="note ${r.unclear?"warm":"blue"}">${r.similar?"存在同音或仅声调不同的候选，口型难以区分。":r.unclear?"差异很小或匹配较弱，无法区分。":r.provider==="cmlr"?"按普通话研究模型的逐帧匹配程度排列。":"按发音规则与口型曲线的相似程度排列。"}所有候选都可能有误。</p>
  ${r.rank.map((q,i)=>`<div class="desc">${i+1}. ${esc(q.text)}
   ${q.markers?.length?`<details class="research-raw alignment"><summary>逐字定位</summary><p class="quiet">点击汉字回看推测的发音位置。此对齐假定该句成立，不能证明原话。</p>
   <div class="pillbar">${q.markers.map(o=>`<button class="jump" title="采样第 ${o.at+1} 帧" data-vframe="${o.at}">${esc(o.char)}</button>`).join("")}</div></details>`:""}</div>`).join("")}</div>`);
  for(let b of all("[data-vframe]",$("ranking")))b.onclick=()=>{
   this.p.pause();this.p.seek(r.start+(r.end-r.start)*(+b.dataset.vframe+.45)/r.count);
   all("[data-vframe]",$("ranking")).forEach(x=>x.classList.toggle("active",x===b));
  };
 }
 showSheets(scan){
  let k=0;
  const showPage=()=>{
   $("sheet").src="data:image/jpeg;base64,"+scan.images[k];
   txt("sheetNo",`${k+1} / ${scan.images.length}`);
   $("prevSheet").disabled=k===0;$("nextSheet").disabled=k===scan.images.length-1;
  };
  return dialog({title:"口部逐帧图",size:"wide",body:`<div class="stack"><p class="secondary">${fmt(scan.clip.start)} – ${fmt(scan.clip.end)} · 从左到右，按行查看。× 表示该帧未定位。</p>
   <img class="image-large" id="sheet" alt="口部图像序列"><div class="between"><button id="prevSheet" class="button small ghost">上一页</button><span id="sheetNo" class="secondary"></span><button id="nextSheet" class="button small ghost">下一页</button></div></div>`,
   ready:()=>{click("prevSheet",()=>{k--;showPage()});click("nextSheet",()=>{k++;showPage()});showPage()},
   buttons:[{label:"保存当前页",icon:"download",style:"soft",run:async()=>{
    const bytes=Uint8Array.from(atob(scan.images[k]),c=>c.charCodeAt(0));
    saveBlob(new Blob([bytes],{type:"image/jpeg"}),baseName(this.item.name)+"_口部_"+point(scan.clip.start)+"_"+(k+1)+".jpg");return false;
   }},{label:"完成",style:"primary"}]});
 }
 async runReview(local){
  const m=this.item;
  if(!m?.rows.length)throw Error("请先转写声音或添加原文。");
  const payload=m.rows.map(r=>({text:r.text}));
  const ref=m.reference||"";
  let rows;
  if(local)rows=localReview(payload,ref);
  else{
   if(!(await consent("review",`将发送本素材的 ${payload.length} 句转写文本${ref?"和你输入的对照材料":""}。不会发送视频、音频、画面或口型推测结果。`)))return;
   const out=await task("核对陈述",ctx=>submit("review",{id:m.id,config,rows:payload,reference:ref},ctx));rows=out.items;
  }
  if(m!==this.item)return;
  if(ref!==m.reference||m.rows.length!==payload.length||payload.some((r,i)=>m.rows[i]?.text!==r.text))throw Error("文字在分析期间有修改，请按新内容重新核对。");
  m.review={local,items:rows};m.dirty=true;this.renderReview();
  $("compareResult")?.scrollIntoView({block:"nearest"});
 }
 renderReview(){
  const m=this.item;show("reviewBottom",!!m?.rows.length);
  if(!m?.rows.length){
   set("reviewBody",empty("file-search","先准备原文","使用语音转写，或在转写页手动添加带时间的文字。核对仅基于文字内容。",'<button id="toSpeech" class="button light small">前往转写</button>'));
   click("toSpeech",()=>this.hooks.tab("speech"));return;
  }
  const quotes=(i,ref="")=>i<0?`<div class="quoted"><b>对照材料</b>${esc(ref)}</div>`:m.rows[i]?`<button class="quoted" data-ref="${i}"><b>${fmt(m.rows[i].start)}</b>${esc(m.rows[i].text)}</button>`:"";
  const res=m.review;
  const html=res?`<div id="compareResult" class="section"><div class="between"><h3>待核对内容 · ${res.items.length}</h3><span class="quiet">${res.local?"本机规则":"模型辅助"}</span></div>
   ${res.items.length?res.items.map(r=>`<div class="inset review-item"><strong>${esc(r.topic)}</strong>
    ${quotes(r.a)}${quotes(r.b,r.reference)}
    <p>${esc(r.detail)}</p><p class="alternative">${esc(r.alternative)}</p><p class="ask">${esc(r.question)}</p></div>`).join(""):'<p class="note">没有找到可直接比较的明显差异。这不代表陈述已经证实。</p>'}</div>`:"";
  const pause=m.wave?.pauses||[];
  const cloud=config.provider!=="local";
  $("compare").querySelector("span").textContent=cloud?"使用模型核对":"在本机核对陈述";
  set("reviewBody",`<div class="note">逐句比对时间、数字和事件。表达差异需要回查，不能据此判断心理或是否说谎。</div>
   <div class="section"><div class="between"><h3>对照材料</h3><span class="quiet">可选</span></div>
   <textarea id="reference" maxlength="4000" placeholder="粘贴你已有的记录，例如会议时间、金额或另一段原文。">${esc(m.reference)}</textarea>
   ${cloud?'<button class="text-btn" id="localCheck">只在本机核对陈述</button>':'<p class="quiet">本机检查数字、时间与简单否定句。连接模型后还可比较事件描述。</p>'}</div>
   ${html}
   <div class="section"><h3>回听定位</h3>
    <p class="quiet">低音量区间可能包括换气、环境音或停顿，只用于定位。${!pause.length?"本段没有找到明显的内部静音区间。":""}</p>
    <div class="pillbar" style="margin-top:8px">${pause.slice(0,14).map(([a,b])=>`<button class="jump" data-pause="${a}">${icon("play")}${stamp(a)} · ${(b-a).toFixed(1)} s</button>`).join("")}</div>
   </div><div class="section"><h3>我的核对笔记</h3><textarea id="notes" placeholder="记录已核实的资料、原话或待追问的问题。" maxlength="12000">${esc(m.notes)}</textarea></div>`);
  $("reference").oninput=e=>{m.reference=e.target.value;m.review=null;m.dirty=true;$("compareResult")?.remove()};
  $("notes").oninput=e=>{m.notes=e.target.value;m.dirty=true};
  if(cloud)click("localCheck",()=>safe(()=>this.runReview(true)));
  for(let n of all("[data-ref]",$("reviewBody")))n.onclick=()=>{
   let r=m.rows[+n.dataset.ref];this.p.setSpan(r.start,r.end);this.p.seek(r.start);safe(()=>this.p.play());
  };
  for(let n of all("[data-pause]",$("reviewBody")))n.onclick=()=>{this.p.seek(+n.dataset.pause-1);safe(()=>this.p.play())};
 }
}
