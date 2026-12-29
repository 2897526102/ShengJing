import {$,fmt,stamp,show,txt,click,set,disabled,icon,menu,safe,toast,fail,clamp,baseName,sleep} from "./ui.js";
import {loadFace,chooseFace,faces,cropMouth,trackSmooth} from "./vision.js";
import {Timeline} from "./timeline.js";

export class Player{
 constructor(hooks){
  this.hooks=hooks;this.v=$("movie");this.alt=$("voice");this.stage=$("stage");
  this.item=null;this.span=[0,1];this.rate=1;this.vol=1;this.muted=false;this.loop=false;
  this.zoom=1;this.tx=0;this.ty=0;this.cc=false;this.tracking=false;this.engine=null;
  this.aim=null;this.anchor=null;this.target=null;this.mode=null;this.drag=null;this.lastFrame=-1;
  this.activeRow=-1;this.frameId=null;this.generation=0;
  this.outputBlocked=false;this.audioProbe=null;
  this.timeline=new Timeline(this);this.bind();this.showPlayFlag();
 }
 get time(){return this.item?clamp(this.v.currentTime||0,0,this.item.duration):0}
 get selected(){return !!this.item&&(this.span[0]>.001||this.span[1]<this.item.duration-.012)}
 get duration(){return this.item?.duration||0}
 get enhanced(){return this.item&&this.item.level!=="original"}
 frameURL(t,small=false){
  return "frame/"+this.item.id+"?t="+Number(t).toFixed(6)+(small?"&s=1":"")
 }
 currentRow(){return this.item?.rows.find(q=>q.start<=this.time&&q.end>this.time)}
 async ready(v,src){
  return new Promise((resolve,reject)=>{
   let done=false;
   const timer=setTimeout(()=>finish(false),45000);
   const finish=ok=>{
    if(done)return;done=true;clearTimeout(timer);
    v.removeEventListener("loadeddata",yes);v.removeEventListener("error",no);
    if(ok)resolve();else reject(Error("无法播放文件，请检查原片的编码格式。"));
   };
   const yes=()=>finish(true),no=()=>finish(false);
   v.addEventListener("loadeddata",yes);v.addEventListener("error",no);v.src=src;v.load();
  });
 }
 async load(item){
  this.pause();
  if(this.item){this.item.pos=this.time;this.item.span=this.span;this.item.target=this.target}
  const gen=++this.generation;
  this.stopTrack();this.mode=null;this.target=item?.target||null;
  this.item=item;this.activeRow=-1;this.alt.pause();this.alt.removeAttribute("src");this.alt.load();
  this.setZoom(1);this.loop=false;this.cc=false;this.zoom=1;this.rate=1;
  this.lastFrame=-1;this.anchor=null;
  $("loupe").style.cssText="";$("cc").classList.remove("active");txt("speed","1×");
  this.span=item?.span||[0,this.duration];this.timeline.reset();
  show("empty",!item);show("screen",!!item?.video);show("hud",!!item);show("audioArt",!!item&&!item.video);
  show("captions",false);show("zoomBox",!!item?.video);
  $("backdrop").hidden=!item?.video;
  disabled("play prev next mute back forward speed cc in out range loop resetRange tlMinus tlPlus tlZoom shelf mark export",!item);
  disabled("track",!item?.video);disabled("mute volume",!item?.audio);
  $("prev").title=item?.video?"上一帧（←）":"回退 0.1 秒（←）";
  $("next").title=item?.video?"下一帧（→）":"前进 0.1 秒（→）";
  set("mark",item?.video?icon("camera")+"<span>截取关键帧</span>":icon("bookmark-plus")+"<span>标记时间点</span>");
  txt("playTime","00:00.00");txt("duration",fmt(this.duration));
  if(!item){this.v.removeAttribute("src");this.v.load();this.timeline.draw();show("loading",false);return}
  txt("resolution",item.video?`${item.width} × ${item.height}   ·   ${Number((item.fps||25).toFixed(2))} fps`:`${item.acodec.toUpperCase()}   ·   ${item.hz/1000} kHz`);
  txt("audioTitle",baseName(item.name));txt("audioSubtitle",`${item.acodec.toUpperCase()}   ·   ${item.hz/1000} kHz   ·   ${fmt(item.duration)}`);
  show("loading",true);
  try{
   try{await this.ready(this.v,"media/"+item.id+"/play")}
   catch(error){
    if(item.converted||gen!==this.generation)throw error;
    await this.hooks.fallback(item);item.converted=true;
    await this.ready(this.v,"media/"+item.id+"/play?compatible=1");
   }
   if(gen!==this.generation)return;
   this.v.playbackRate=this.rate;
   if(this.enhanced)await this.ready(this.alt,"media/"+item.id+"/sound"+item.level);
   this.audioState();
   this.seek(item.pos??(item.demo?.46:0));this.timeline.labels();this.fit();
   this.update();this.background();
   if(item.video&&item.track!==false&&(item.demo||item.track===true))this.toggleTrack(true);
  }finally{if(gen===this.generation)show("loading",false)}
 }
 async useLevel(level){
  if(!this.item?.audio)return;
  const item=this.item;
  const was=!this.v.paused;this.pause();
  if(level!=="original"){
   const url="media/"+item.id+"/sound"+level;
   if(!this.alt.src.endsWith(url)||this.alt.readyState<2)await this.ready(this.alt,url);
  }
  if(item!==this.item)return;
  item.level=level;this.syncAlt(true);this.audioState();this.hooks.sound();if(was)await this.play();
 }
 audioState(){
  this.audioProbe=null;
  this.v.muted=this.muted||!!this.enhanced;
  this.alt.muted=this.muted||!this.enhanced;
  this.v.volume=this.vol;this.alt.volume=this.vol;this.alt.playbackRate=this.rate;
  $("volume").value=this.muted?0:this.vol;
  $("volume").style.setProperty("--pos",(this.muted?0:this.vol*100)+"%");
  set("mute",icon((this.muted||!this.vol)?"volume-x":this.vol<.5?"volume-1":"volume-2"));
  $("mute").title=this.outputBlocked?"系统音频未响应，点此重试（M）":this.muted?"恢复声音（M）":"静音（M）";
  $("mute").setAttribute("aria-label",$("mute").title);
  $("mute").classList.toggle("output-off",this.outputBlocked);
 }
 checkOutput(){
  const el=this.enhanced?this.alt:this.v;
  if(!this.item?.audio||this.muted||this.v.paused||el.paused||this.v.seeking||this.v.readyState<3||el.readyState<2){
   this.audioProbe=null;return;
  }
  // Some sound drivers report a successful start yet never drain a single
  // buffer. Keep the preview usable without changing any system settings.
  const now=performance.now(),t=el.currentTime;
  let q=this.audioProbe;
  if(!q||q.el!==el){this.audioProbe={el,wall:now,last:t,progress:0};return}
  if(!el.seeking&&t>q.last)q.progress+=t-q.last;
  q.last=t;
  if(q.progress>.22*this.rate){this.audioProbe=null;return}
  if(now-q.wall<1600)return;
  this.muted=true;this.outputBlocked=true;this.audioState();this.hooks.sound();
  toast("当前音频设备没有响应，已切到静音预览。请检查系统声音输出，再点音量图标重试。导出仍保留音轨。",9000);
 }
 syncAlt(force=false){
  if(!this.enhanced||!this.alt.src)return;
  if(force||Math.abs(this.alt.currentTime-this.time)>.092){
   this.alt.currentTime=Math.max(0,Math.min(this.alt.duration||this.time,this.time));
   if(this.audioProbe?.el===this.alt)this.audioProbe.last=this.alt.currentTime;
  }
  this.alt.playbackRate=this.rate;
 }
 setSpan(a,b,silent=false){
  if(!this.item)return;
  a=clamp(+a||0,0,Math.max(0,this.duration-.03));
  b=clamp(+b||this.duration,a+.03,this.duration);
  this.span=[a,b];this.item.span=this.span;
  this.timeline.labels();this.timeline.draw();
  if(!silent)this.hooks.range();
 }
 seek(t,follow=true){
  if(!this.item)return;
  this.audioProbe=null;
  this.v.currentTime=clamp(t,0,this.duration);
  this.syncAlt(true);this.update(follow);
 }
 pause(){this.v.pause();this.alt.pause();this.showPlayFlag()}
 async play(){
  if(!this.item)return;
  if(this.loop&&(this.time>=this.span[1]-.01||this.time<this.span[0]))this.seek(this.span[0]);
  else if(this.v.ended||this.time>=this.duration-.01)this.seek(0);
  try{
   this.v.playbackRate=this.rate;
   this.syncAlt(true);
   const tracks=[this.v.play()];
   if(this.enhanced)tracks.push(this.alt.play());
   await Promise.all(tracks);this.showPlayFlag();
  }catch(e){
   if(e.name==="AbortError")return;
   this.pause();throw Error("播放失败。请检查音轨，或切到原声重试。");
  }
 }
 toggle(){this.v.paused?safe(()=>this.play()):this.pause()}
 frameIndex(t=this.time){
  const pts=this.item?.pts;
  if(!pts?.length)return Math.max(0,Math.floor(t*(this.item?.fps||25)+.0001));
  let lo=0,hi=pts.length;
  while(lo<hi){const mid=(lo+hi)>>1;if(pts[mid]<=t+.000015)lo=mid+1;else hi=mid}
  return Math.max(0,lo-1);
 }
 frameTime(t=this.time){
  if(!this.item?.video)return t;
  const i=this.frameIndex(Math.min(t,this.duration-.002));
  return this.item.pts?.[i]??i/(this.item.fps||25);
 }
 step(direction){
  if(!this.item)return;
  this.pause();
  const pts=this.item.pts;
  if(pts?.length){
   const n=clamp(this.v.ended&&direction<0?pts.length-1:this.frameIndex()+direction,0,pts.length-1);
   this.seek(pts[n]+Math.min(.00016,((pts[n+1]??this.duration)-pts[n])*.1));
   return;
  }
  const fr=this.item.video?(this.item.fps||25):10;
  let idx=Math.floor(this.time*fr+.00001)+direction;
  if(direction<0&&this.v.ended)idx=Math.ceil(this.duration*fr)-1;
  this.seek((idx+.001)/fr);
 }
 showPlayFlag(){
  const playing=!this.v.paused;
  if($("play").dataset.playing!==String(playing)){
   $("play").dataset.playing=String(playing);set("play",icon(playing?"pause":"play"));
  }
 }
 loopFrame(){
  cancelAnimationFrame(this.frameId);this.frameId=null;
  const beat=()=>{
   this.checkOutput();
   this.update();
   if(!this.v.paused)this.frameId=requestAnimationFrame(beat);
  };beat();
 }
 update(follow=true){
  if(!this.item)return;
  if(this.loop&&!this.v.paused&&this.time>=this.span[1]-.01){this.v.currentTime=this.span[0];this.syncAlt(true)}
  if(!this.v.seeking&&!this.v.paused&&this.enhanced)this.syncAlt();
  txt("playTime",fmt(this.time));this.timeline.cursor(follow);
  const t=this.time,rows=this.item.rows;
  let left=0,right=rows.length;
  while(left<right){const mid=(left+right)>>1;if(rows[mid].start<=t)left=mid+1;else right=mid}
  const idx=left>0&&rows[left-1].end>t?left-1:-1;
  if(idx!==this.activeRow){this.activeRow=idx;this.updateCC();this.hooks.row(idx)}
  if(!this.item.video){this.drawAudio();return}
  if(this.tracking&&!this.v.seeking&&Math.abs(t-this.lastFrame)>1/17)this.renderFace();
 }
 updateCC(){
  const row=this.item?.rows[this.activeRow];
  show("captions",!!(this.cc&&row));$("captions").querySelector("span").textContent=row?.text||"";
  $("cc").classList.toggle("active",this.cc);
 }
 background(){
  if(!this.item?.video||this.v.readyState<2)return;
  const c=$("backdrop");c.width=72;c.height=42;
  c.getContext("2d").drawImage(this.v,0,0,72,42);
 }
 drawAudio(){
  const canvas=$("art"),w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w||!h)return;
  const ratio=clamp(window.devicePixelRatio,1,2);
  if(canvas.width!==Math.round(w*ratio)||canvas.height!==Math.round(h*ratio)){
   canvas.width=Math.round(w*ratio);canvas.height=Math.round(h*ratio);
  }
  const g=canvas.getContext("2d");g.setTransform(ratio,0,0,ratio,0,0);g.clearRect(0,0,w,h);
  const bars=this.item.wave?.bars||[];
  if(!bars.length)return;
  const width=.84*w,x=w*.08,y=h*.63,cols=Math.max(80,Math.round(width/4.3)),
       span=Math.min(this.duration,11),a=clamp(this.time-span/2,0,this.duration-span);
  const cursor=(this.time-a)/span;
  g.lineCap="round";g.lineWidth=2;
  for(let i=0;i<cols;i++){
   const q=i/cols,t=a+span*q,bh=bars[Math.min(bars.length-1,Math.floor(bars.length*t/this.duration))]*h*.20;
   g.strokeStyle=q<=cursor?"#6edbff":"#50789e";g.beginPath();
   g.moveTo(x+q*width,y-bh);g.lineTo(x+q*width,y+bh+1);g.stroke();
  }
  g.fillStyle="#b5eeff";g.fillRect(x+cursor*width,y-h*.235,1.5,h*.47);
 }
 fit(){
  const w=this.stage.clientWidth,h=this.stage.clientHeight;
  for(const id of ["tracking"]){
   const c=$(id);c.width=w;c.height=h;
  }
  this.transform();
  if(this.item?.video)this.renderFace();else if(this.item)this.drawAudio();
 }
 rect(){
  let w=this.stage.clientWidth,h=this.stage.clientHeight;
  const r=(this.v.videoWidth||this.item?.width||16)/(this.v.videoHeight||this.item?.height||9);
  const dw=Math.min(w,h*r),dh=Math.min(h,w/r);
  return {left:(w-dw)/2,top:(h-dh)/2,w:dw,h:dh};
 }
 transform(){
  const w=this.stage.clientWidth,h=this.stage.clientHeight;
  const r=this.rect(),mx=Math.max(0,(r.w*this.zoom-w)/2),my=Math.max(0,(r.h*this.zoom-h)/2);
  this.tx=clamp(this.tx,-mx,mx);this.ty=clamp(this.ty,-my,my);
  $("screen").style.transform=`translate(${this.tx}px, ${this.ty}px) scale(${this.zoom})`;
  $("screen").classList.toggle("drag-mode",this.zoom>1);
  txt("zoomReset",Math.round(this.zoom*100)+"%");$("minusZoom").disabled=this.zoom<=1;$("plusZoom").disabled=this.zoom>=8;
 }
 setZoom(z,ox=0,oy=0){
  const zoom=clamp(z,1,8);
  this.tx=ox-(ox-this.tx)*zoom/this.zoom;this.ty=oy-(oy-this.ty)*zoom/this.zoom;
  this.zoom=zoom;this.transform();this.paintTarget();
 }
 focusMouth(){
  if(!this.anchor)return;
  const r=this.rect();this.zoom=clamp(.55/this.anchor.width,1,8);
  this.tx=(.5-this.anchor.x)*r.w*this.zoom;this.ty=(.5-this.anchor.y)*r.h*this.zoom;
  this.transform();this.paintTarget();
 }
 point(e){
  const r=this.rect(),s=this.stage.getBoundingClientRect();
  const x=(e.clientX-s.left-s.width/2-this.tx)/this.zoom+s.width/2;
  const y=(e.clientY-s.top-s.height/2-this.ty)/this.zoom+s.height/2;
  return {x:clamp((x-r.left)/r.w,0,1),y:clamp((y-r.top)/r.h,0,1)};
 }
 stopTrack(){
  this.tracking=false;this.anchor=null;this.lastFrame=-1;this.mode=null;this.aim=null;
  show("loupe",false);show("reticleHint",false);
  $("screen").classList.remove("target-mode");$("track").classList.remove("active");this.paintTarget();
 }
 async toggleTrack(force=!this.tracking){
  if(!this.item?.video)return;
  this.item.track=force;
  if(!force){this.stopTrack();return}
  const id=this.item.id;this.tracking=true;$("track").classList.add("active");
  txt("lensText","正在定位");show("loupe",true);
  try{
   if(!this.target?.fixed)this.engine=await loadFace();
   if(id!==this.item?.id||!this.tracking)return;
   this.renderFace();
  }catch(e){this.stopTrack();fail(e)}
 }
 setMode(mode){
  if(!this.item?.video)return;
  this.pause();this.mode=mode;this.aim=null;
  $("screen").classList.toggle("target-mode",!!mode);
  txt("reticleHint",mode==="box"?"在嘴唇周围拖出一个框 · Esc 取消":"点选目标人物的嘴部 · Esc 取消");
  show("reticleHint",!!mode);this.paintTarget();
 }
 async resetTarget(){
  this.target=null;this.anchor=null;this.setMode(null);this.item.target=null;
  await this.toggleTrack(true);this.hooks.target();
 }
 renderFace(){
  if(!this.tracking||!this.item?.video||this.v.readyState<2)return;
  if(!this.engine&&!this.target?.fixed)return;
  this.lastFrame=this.time;
  try{
   let raw;
   if(this.target?.fixed)raw=this.target;
   else{
    const list=faces(this.engine,this.v);
    raw=chooseFace(list,this.anchor,this.target);this.faceCount=list.length;
    if(this.target&&!this.anchor&&raw&&Math.hypot(this.target.x-raw.x,this.target.y-raw.y)>.28)raw=null;
   }
   this.anchor=raw?trackSmooth(this.anchor,raw,.69):null;
   this.paintTarget();cropMouth(this.v,this.anchor,$("mouth"),2);
   if(!raw){
    const g=$("mouth").getContext("2d");g.fillStyle="#d2d6de";g.textAlign="center";g.font="30px sans-serif";g.fillText("暂未定位到嘴部",240,126);
   }
   txt("lensText",raw?.fixed?"固定特写":raw?"口部特写":"寻找口部");
  }catch(err){this.stopTrack();toast("口部跟踪暂停，可在读唇页手动框选嘴部。")}
 }
 paintTarget(){
  const c=$("tracking"),g=c.getContext("2d"),r=this.rect();
  g.clearRect(0,0,c.width,c.height);
  if(this.aim&&this.mode==="box"){
   const {a,b}=this.aim;
   g.fillStyle="#007aff39";g.strokeStyle="white";g.lineWidth=1.5/this.zoom;
   const rec=[r.left+a.x*r.w,r.top+a.y*r.h,(b.x-a.x)*r.w,(b.y-a.y)*r.h];
   g.fillRect(...rec);g.strokeRect(...rec);return;
  }
  if(!this.anchor||!this.tracking)return;
  const o=this.anchor;
  const w=o.width*r.w*(o.fixed?2:1.48),h=w*(o.fixed?.48:.61),s=Math.min(10/this.zoom,w*.13);
  g.save();g.translate(r.left+o.x*r.w,r.top+o.y*r.h);g.rotate(o.angle||0);
  g.shadowColor="#09203888";g.shadowBlur=3;g.strokeStyle="rgba(255,255,255,.95)";
  g.lineCap="round";g.lineWidth=1.65/this.zoom;
  for(let x of [-1,1])for(let y of [-1,1]){
   g.beginPath();g.moveTo(x*(w/2-s),y*h/2);g.arcTo(x*w/2,y*h/2,x*w/2,y*(h/2-s),s*.49);
   g.lineTo(x*w/2,y*(h/2-s));g.stroke();
  }
  g.restore();
 }
 bind(){
  this.v.onplay=()=>{this.showPlayFlag();this.loopFrame()};
  this.v.onplaying=()=>{
   if(this.enhanced){this.syncAlt(true);this.alt.play().catch(()=>{})}
   this.loopFrame();
  };
  this.v.onwaiting=()=>this.alt.pause();
  this.v.onpause=()=>{this.audioProbe=null;this.alt.pause();this.showPlayFlag();this.update()};
  this.v.onended=()=>{if(this.loop){this.seek(this.span[0]);safe(()=>this.play())}else{this.alt.pause();this.showPlayFlag()}};
  this.v.onseeked=()=>{this.syncAlt(true);this.update(false);this.background();if(this.tracking)this.renderFace()};
  this.v.onloadeddata=()=>{this.fit();this.background()};
  this.v.ontimeupdate=()=>{if(this.v.paused)this.update(false)};
  click("play",()=>this.toggle());click("prev",()=>this.step(-1));click("next",()=>this.step(1));
  click("back",()=>this.seek(this.time-5));click("forward",()=>this.seek(this.time+5));
  click("mute",()=>{this.outputBlocked=false;this.muted=!this.muted;if(!this.muted&&!this.vol)this.vol=.8;this.audioState();this.hooks.sound()});
  $("volume").oninput=e=>{this.outputBlocked=false;this.muted=false;this.vol=+e.target.value;this.audioState();this.hooks.sound()};
  click("cc",()=>{
   if(!this.item?.rows.length)return toast("请先生成或添加字幕。");
   this.cc=!this.cc;this.updateCC();
  });
  click("speed",()=>menu($("speed"),[.25,.5,.75,1,1.25,1.5,2,3].map(v=>[v+"×",()=>{
   this.rate=v;this.v.playbackRate=v;this.alt.playbackRate=v;txt("speed",v+"×")
  },{on:this.rate===v}]),"播放速度"));
  click("full",()=>safe(async()=>{
   if(document.fullscreenElement)await document.exitFullscreen();
   else await $("viewer").requestFullscreen();
  }));
  document.addEventListener("fullscreenchange",()=>set("full",icon(document.fullscreenElement?"minimize":"maximize")));
  click("zoomReset",()=>this.setZoom(1));click("plusZoom",()=>this.setZoom(this.zoom*1.25));click("minusZoom",()=>this.setZoom(this.zoom/1.25));
  click("track",()=>this.toggleTrack());click("lensClose",()=>this.toggleTrack(false));
  const frame=$("screen");
  frame.addEventListener("wheel",e=>{
   if(!this.item?.video)return;
   e.preventDefault();const r=this.stage.getBoundingClientRect();
   this.setZoom(this.zoom*Math.exp(-clamp(e.deltaY,-160,160)*.002),e.clientX-r.left-r.width/2,e.clientY-r.top-r.height/2);
  },{passive:false});
  frame.onpointerdown=e=>{
   if(e.button!==0)return;
   this.drag={x:e.clientX,y:e.clientY,tx:this.tx,ty:this.ty,a:this.point(e),moved:false};
   if(!this.mode&&this.zoom>1)frame.classList.add("grabbing");
   frame.setPointerCapture(e.pointerId);
  };
  frame.onpointermove=e=>{
   if(!this.drag)return;
   const dx=e.clientX-this.drag.x,dy=e.clientY-this.drag.y;
   if(Math.hypot(dx,dy)>3)this.drag.moved=true;
   if(this.mode==="box"){this.aim={a:this.drag.a,b:this.point(e)};this.paintTarget()}
   else if(!this.mode){this.tx=this.drag.tx+dx;this.ty=this.drag.ty+dy;this.transform()}
  };
  frame.onpointerup=e=>{
   if(!this.drag)return;
   const drag=this.drag;this.drag=null;frame.classList.remove("grabbing");
   if(this.mode){
    const a=drag.a,b=this.point(e);
    if(this.mode==="box"){
     const fw=Math.abs(b.x-a.x),fh=Math.abs(b.y-a.y)*this.v.videoHeight/this.v.videoWidth;
     if(fw<.012||fh<.005){toast("请按住拖动，框住整个嘴部。");return}
     const w=Math.max(fw,fh*2.06)/2;
     this.target={x:(a.x+b.x)/2,y:(a.y+b.y)/2,width:w,angle:0,visible:w*this.v.videoWidth,fixed:true};
    }else this.target={x:b.x,y:b.y};
    this.item.target=this.target;this.anchor=null;this.setMode(null);this.toggleTrack(true);this.hooks.target();return;
   }
   if(!drag.moved){
    clearTimeout(this.tap);this.tap=setTimeout(()=>this.toggle(),205);
   }
  };
  frame.onpointercancel=()=>{this.drag=null;frame.classList.remove("grabbing")};
  frame.ondblclick=e=>{
   clearTimeout(this.tap);if(this.mode)return;
   const r=this.stage.getBoundingClientRect();
   this.setZoom(this.zoom>1?1:2,e.clientX-r.left-r.width/2,e.clientY-r.top-r.height/2)
  };
  this.stage.onclick=e=>{if(e.target===this.stage&&!this.item?.video)this.toggle()};
  const lens=$("loupe");let dragLens;
  lens.onpointerdown=e=>{
   if(e.target.closest("button"))return;
   dragLens=[e.clientX-lens.offsetLeft,e.clientY-lens.offsetTop];lens.setPointerCapture(e.pointerId);
  };
  lens.onpointermove=e=>{
   if(!dragLens)return;
   lens.style.left=clamp(e.clientX-dragLens[0],4,this.stage.clientWidth-lens.offsetWidth-4)+"px";
   lens.style.top=clamp(e.clientY-dragLens[1],4,this.stage.clientHeight-lens.offsetHeight-4)+"px";
   lens.style.bottom=lens.style.right="auto";
  };
  lens.onpointerup=lens.onpointercancel=()=>dragLens=null;
  lens.ondblclick=()=>this.focusMouth();
  new ResizeObserver(()=>{this.fit();if(lens.offsetLeft+lens.offsetWidth>this.stage.clientWidth||lens.offsetTop+lens.offsetHeight>this.stage.clientHeight)lens.style.cssText=""}).observe(this.stage);
 }
}
