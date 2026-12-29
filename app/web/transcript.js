import {$,all,icon,esc,click,set,txt,show,empty,dialog,menu,task,submit,toast,fmt,stamp,safe,baseName,clamp,parseTime,copy,disabled,confirmBox} from "./ui.js";
import {config,consent,settings} from "./preferences.js";

export class Transcript{
 constructor(player,hooks){
  this.p=player;this.hooks=hooks;this.lang="auto";this.scope="all";this.scrollLock=0;this.search="";
  $("transcript").addEventListener("wheel",()=>{this.scrollLock=Date.now()+2600},{passive:true});
  click("language",()=>{
   const opts={auto:"自动检测",zh:"普通话",yue:"粤语",en:"英语",ja:"日语",ko:"韩语"};
   menu($("language"),Object.entries(opts).map(([key,v])=>[v,()=>{this.lang=key;$("language").querySelector("span").textContent=v},{on:this.lang===key}]),"语音语言")
  });
  click("asrRange",()=>{
   menu($("asrRange"),[["全部素材",()=>{this.scope="all";this.controls()},{on:this.scope==="all"}],
    ["仅选中片段",()=>{this.scope="selection";this.controls()},{on:this.scope==="selection",disabled:!this.p.selected}]])
  });
  click("transcribe",()=>safe(()=>this.run()));
  click("find",()=>this.searchBar($("searchbar").hidden));click("endSearch",()=>this.searchBar(false));
  $("query").oninput=e=>{this.search=e.target.value;this.render()};
  $("query").onkeydown=e=>{if(e.key==="Escape")this.searchBar(false)};
  click("moreText",()=>this.options());
 }
 get item(){return this.p.item}
 reset(){
  this.scope="all";this.search="";this.scrollLock=0;$("query").value="";show("searchbar",false);this.render();
  $("transcript").scrollTop=0;
 }
 controls(){
  const m=this.item,has=!!m?.rows.length;
  if(!this.p.selected)this.scope="all";
  disabled("find",!has);disabled("moreText",!m);disabled("transcribe language asrRange",!m?.audio);
  $("asrRange").querySelector("span").textContent=this.scope==="all"?"全部素材":"仅选中片段";
  $("transcribe").querySelector("span").textContent=!m?.audio&&m?"此视频没有音轨":(has?"重新转写":"开始转写")+(config.online?" · API":"");
  txt("rowCount",has?m.rows.length+" 句":"");
  let attribution="";
  if(m?.audio){
   if(has)attribution=`${m.engine||"手动添加"}${m.approximate?" · 估计时间":""}${m.asrLevel?" · "+(m.asrLevel==="original"?"原声":"增强音轨"):""}`;
   else attribution=config.online?"使用 API 转写 · 发送前确认":"在本机运行 · SenseVoice Small";
  }else if(has)attribution="手动字幕";
  txt("asrSource",attribution);
 }
 searchBar(on){
  show("searchbar",on);this.search="";$("query").value="";this.render();
  if(on)$("query").focus()
 }
 options(){
  if(!this.item)return;
  const has=!!this.item.rows.length;
  menu($("moreText"),[
   ["添加一句字幕",()=>this.edit(-1),{icon:"plus"}],
   ["复制全部文字",()=>copy(this.item.rows.map(r=>r.text).join("\n")),{icon:"copy",disabled:!has}],
   ["导出 SRT 字幕",()=>this.hooks.srt(),{icon:"download",disabled:!has}],
   ["导入 SRT 或 VTT",$("subFile")?()=>$("subFile").click():()=>{},{icon:"file-up"}],
   null,["模型设置",settings,{icon:"settings-2"}]
  ]);
 }
 render(){
  const m=this.item;this.controls();
  if(!m||!m.rows.length){
   const version=m&&m.audio;
   const title=!m?"等待导入素材":version?"还没有转写内容":"这段视频没有音轨";
   const desc=!m?"打开一段视频或录音。":version?"点击下方开始转写。完成后可点选任一句回听、编辑或导出字幕。":"可以从画面中提取嘴部序列，或手动添加字幕。";
   set("transcript",empty(version?"audio-lines":"file-text",title,desc,m&&!version?'<button class="button small light" id="toLip">查看口型</button>':""));
   if($("toLip"))click("toLip",()=>this.hooks.tab("lips"));
   return
  }
  const query=this.search.trim(),holder=$("transcript"),old=holder.scrollTop;
  let n=0;
  const highlight=s=>{
   if(!query)return esc(s);
   const re=new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g,"\\$&"),"gi");
   return s.split(new RegExp("("+re.source+")","gi")).map((s,i)=>i%2?"<mark>"+esc(s)+"</mark>":esc(s)).join("");
  };
  const html=m.rows.map((row,i)=>{
   if(query&&!row.text.toLowerCase().includes(query.toLowerCase()))return "";
   n++;
   return `<article data-i="${i}" class="sentence ${this.p.activeRow===i?'current':''}" tabindex="0" title="点击回听 · 双击文字可编辑"><button class="stamp" data-seek="${i}" title="定位到 ${fmt(row.start)}">${fmt(row.start,2)}</button>
    <div class="inline-tools"><button title="将这句设为选区" aria-label="选中这句" data-range="${i}">${icon("brackets")}</button><button title="编辑原文或时间" aria-label="编辑字幕" data-edit="${i}">${icon("pencil")}</button></div>
    <p>${highlight(row.text)}</p></article>`
  }).join("");
  txt("hits",query?n+" 句":"");
  holder.innerHTML=html||empty("search-x","未找到匹配的文字","试试缩短关键词。");
  holder.scrollTop=query?0:old;
  holder.onclick=e=>{
   const node=e.target.closest(".sentence");if(!node)return;
   const i=Number(node.dataset.i),r=m.rows[i];
   if(e.target.closest("[data-edit]")){this.edit(i);return}
   if(e.target.closest("[data-range]")){this.p.pause();this.p.seek(r.start);this.p.setSpan(r.start,r.end);return}
   if(getSelection()?.toString())return;
   this.scrollLock=Date.now()+700;this.p.pause();this.p.seek(r.start);this.p.setSpan(r.start,r.end);
   if(!e.target.closest("[data-seek]"))safe(()=>this.p.play());
  };
  holder.ondblclick=e=>{if(e.target.matches("p"))this.edit(+e.target.parentNode.dataset.i)};
  holder.onkeydown=e=>{if(e.key==="Enter"&&e.target.matches("article"))e.target.click()};
 }
 focusRow(idx){
  const pane=$("transcript");
  for(let el of all(".sentence.current",pane))el.classList.remove("current");
  const el=pane.querySelector(`[data-i="${idx}"]`);if(!el)return;
  el.classList.add("current");
  if(this.scrollLock>Date.now()||$("speech").hidden||this.search)return;
  const box=el.getBoundingClientRect(),r=pane.getBoundingClientRect();
  if(box.bottom>r.bottom-5||box.top<r.top+2)pane.scrollTo({top:Math.max(0,el.offsetTop-22),behavior:"smooth"});
 }
 change(rows,engine){
  const m=this.item;m.rows=rows.slice().sort((a,b)=>a.start-b.start);m.review=null;m.dirty=true;
  if(engine)m.engine=engine;
  this.p.activeRow=-2;this.render();this.p.update();this.hooks.changed();
 }
 async edit(i){
  const m=this.item,p=this.p;
  p.pause();const row=m.rows[i];
  const ini=row?.start??(p.selected?p.span[0]:Math.min(p.time,Math.max(0,p.duration-.25)));
  const end=row?.end??(p.selected?p.span[1]:Math.min(p.duration,ini+2.8));
  const buttons=[];
  if(row)buttons.push({label:"删除",style:"danger",run:()=>this.change(m.rows.filter((_,k)=>k!==i))});
  buttons.push({label:"取消"},{label:"保存",style:"primary",run:()=>{
   const a=parseTime($("rowA").value),b=parseTime($("rowB").value),text=$("rowText").value.trim();
   if(!text)throw Error("字幕内容不能为空。");
   if(!Number.isFinite(a+b)||b>p.duration+.015||a<0||b-a<.03)throw Error("请检查这句字幕的起止时间。");
   const rows=m.rows.filter((_,k)=>k!==i);
   if(rows.some(r=>r.start<b-.01&&r.end>a+.01))throw Error("时间与已有字幕重叠，请先调整起止时间。");
   rows.push({start:a,end:Math.min(b,p.duration),text,edited:true});
   this.change(rows,m.engine?m.engine:"手动字幕");p.seek(a);
  }});
  await dialog({title:row?"编辑字幕":"添加字幕",body:`<div class="stack">
   <div class="form-grid"><label class="field"><span>起点</span><input type="text" id="rowA" value="${fmt(ini,3)}"></label><label class="field"><span>终点</span><input type="text" id="rowB" value="${fmt(end,3)}"></label></div>
   <label class="field"><span>字幕原文</span><textarea rows="4" maxlength="2000" id="rowText">${esc(row?.text||"")}</textarea></label></div>`,buttons,
   ready:()=>setTimeout(()=>$("rowText")?.focus(),60)});
 }
 async run(){
  const p=this.p,m=this.item;if(!m?.audio)return;
  p.pause();const [start,end]=this.scope==="selection"?p.span:[0,m.duration];
  const toReplace=m.rows.filter(r=>r.start<end&&r.end>start);
  if(toReplace.some(r=>r.edited)&&!await confirmBox("替换已编辑的字幕？","这个范围包含你修改或导入的原文，重新转写后会替换相交的整句。","重新转写",true))return;
  const online=config.online,language=this.lang,level=m.level;
  if(online&&!await consent("transcribe",`将发送 ${fmt(start)}–${fmt(end)} 的${level==="original"?"原声":"增强音轨"}，不发送视频画面。按片段估算的字幕时间可能存在偏差。`))return;
  const res=await task(online?"准备在线语音转写":"准备离线语音转写",ctx=>submit("transcribe",{
   id:m.id,start,end,level,language,online,config:online?config:undefined,pauses:m.wave?.pauses||[]
  },ctx));
  if(m!==this.item)return;
  if(!res.rows.length){toast("没有识别出有效语音，原有字幕已保留。");return}
  const kept=m.rows.filter(r=>r.end<=start||r.start>=end);
  m.approximate=res.approximate||!!(kept.length&&m.approximate);
  m.asrLevel=kept.length&&m.asrLevel!==level?"":level;
  this.searchBar(false);this.change([...kept,...res.rows],kept.length&&m.engine!==res.engine?"混合转写":res.engine);
  toast(`已生成 ${res.rows.length} 句字幕${res.approximate?"，时间为估计值":""}。`);
 }
 async importSubs(file){
  const m=this.item;if(!m||!file)return;
  if(file.size>6e6)throw Error("字幕文件过大。");
  const data=(await file.text()).replace(/\r/g,"");
  let rows=[];
  for(let section of data.split(/\n\s*\n/)){
   const lines=section.trim().split("\n"),i=lines.findIndex(l=>l.includes("-->"));
   if(i<0)continue;
   const [a,b]=lines[i].split("-->").map(t=>parseTime(t.trim().split(" ")[0]));
   const text=lines.slice(i+1).join("\n").replace(/<[^>]*>/g,"").trim();
   if(text&&Number.isFinite(a+b)&&b>a&&a<m.duration)rows.push({start:a,end:Math.min(b,m.duration),text,edited:true});
  }
  if(!rows.length)throw Error("没有读到有效字幕。请选择 UTF-8 编码的 SRT 或 VTT 文件。");
  if(m.rows.length&&!await confirmBox("载入字幕？","将替换当前字幕，现有原文核对结果也会清除。","载入"))return;
  m.asrLevel="";m.approximate=false;this.change(rows,"导入字幕");toast("字幕已导入。");
 }
}
