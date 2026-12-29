import {$,icon,fmt,clamp,txt,click,show,dialog,parseTime,esc,toast,num} from "./ui.js";

export class Timeline{
 constructor(player){
  this.p=player;this.canvas=$("timeline");this.box=$("scrub");
  this.g=this.canvas.getContext("2d");this.drag=null;this.win=0;this.zoom=1;this.raf=0;
  this.thumbs=[];this.owner=null;this.bind();
 }
 get item(){return this.p.item}
 get duration(){return this.item?.duration||1}
 get visible(){return this.duration/this.zoom}
 get width(){return this.box.clientWidth||600}
 get height(){return this.box.clientHeight||86}
 x(sec){return (sec-this.win)/this.visible*this.width}
 sec(event){return clamp((event.clientX-this.box.getBoundingClientRect().left)/this.width*this.visible+this.win,0,this.duration)}
 bind(){
  const box=this.box;
  box.onpointerdown=e=>{
   if(!this.item||e.button!==0)return;
   e.preventDefault();this.p.pause();
   const t=this.sec(e),q=this.p.span,dx=this.visible/this.width*8;
   let mode=this.p.selected&&Math.abs(q[0]-t)<dx?"start":this.p.selected&&Math.abs(q[1]-t)<dx?"end":e.shiftKey?"extend":"new";
   this.drag={mode,t,x:e.clientX,moved:false,old:[...q]};box.setPointerCapture(e.pointerId);
   if(mode==="new")this.p.seek(t);
   if(mode==="extend")this.p.setSpan(Math.min(q[0],t),Math.max(q[0],t));
  };
  box.onpointermove=e=>{
   if(!this.item)return;
   let t=this.sec(e);
   const tip=$("tip");tip.hidden=false;tip.textContent=fmt(t);tip.style.left=clamp(this.x(t),39,this.width-39)+"px";
   const range=this.p.span;
   if(!this.drag){
    box.style.cursor=this.p.selected&&range.some(a=>Math.abs(this.x(a)-this.x(t))<8)?"ew-resize":"crosshair";return;
   }
   if(Math.abs(e.clientX-this.drag.x)<3&&!this.drag.moved)return;
   this.drag.moved=true;
   let {mode,t:start,old}=this.drag;
   if(mode==="start")this.p.setSpan(Math.min(t,old[1]-.04),old[1],true);
   else if(mode==="end")this.p.setSpan(old[0],Math.max(old[0]+.04,t),true);
   else{
    if(mode==="extend")start=old[0];
    this.p.setSpan(Math.min(start,t),Math.max(start,t),true);
   }
   this.p.seek(t,false);
  };
  box.onpointerup=e=>{
   if(!this.drag)return;
   if(this.drag.moved){this.p.setSpan(...this.p.span);this.p.seek(this.p.span[0])}
   this.drag=null;show("tip",false);
  };
  box.onpointercancel=()=>{this.drag=null;show("tip",false)};
  box.onpointerleave=()=>{if(!this.drag)show("tip",false)};
  box.addEventListener("wheel",e=>{
   if(!this.item)return;
   if(e.ctrlKey||e.metaKey){e.preventDefault();this.zoomTo(num($("tlZoom").value)+(e.deltaY<0?7:-7),this.sec(e))}
   else if(this.zoom>1){e.preventDefault();this.win=clamp(this.win+(e.deltaX||e.deltaY)*this.visible/this.width,0,this.duration-this.visible);this.draw();this.cursor(false)}
  },{passive:false});
  $("tlZoom").oninput=e=>this.zoomTo(+e.target.value);
  click("tlMinus",()=>this.zoomTo(+$("tlZoom").value-12));
  click("tlPlus",()=>this.zoomTo(+$("tlZoom").value+12));
  click("in",()=>this.p.setSpan(Math.min(this.p.time,this.duration-.05),this.p.time>=this.p.span[1]-.05?this.duration:this.p.span[1]));
  click("out",()=>this.p.setSpan(this.p.time<=this.p.span[0]+.05?0:this.p.span[0],Math.max(.05,this.p.time)));
  click("range",()=>this.rangeDialog());
  click("resetRange",()=>{this.p.setSpan(0,this.duration);this.zoomTo(0)});
  click("loop",()=>{this.p.loop=!this.p.loop;this.labels();if(this.p.loop&&this.p.selected)this.p.seek(this.p.span[0])});
  new ResizeObserver(()=>{this.draw();this.cursor(false)}).observe(box);
 }
 zoomTo(value,center=this.p.time){
  value=clamp(value,0,100);
  const ratio=clamp((center-this.win)/this.visible,0,1);
  const z=Math.max(1,Math.min(500,this.duration/.4));
  this.zoom=Math.pow(z,value/100);
  this.win=clamp(center-this.visible*ratio,0,this.duration-this.visible);
  $("tlZoom").value=value;$("tlZoom").style.setProperty("--pos",value+"%");
  this.labels();this.cursor(false);this.draw();
 }
 async rangeDialog(){
  if(!this.item)return;
  let p=this.p;const [a,b]=p.span;
  p.pause();
  const body=`<div class="stack"><p class="desc">输入秒数或分:秒.毫秒。全部时长为 ${fmt(this.duration,3)}。</p><div class="form-grid">
  <label class="field"><span>起点</span><input id="editA" type="text" value="${fmt(a,3)}"></label><label class="field"><span>终点</span><input id="editB" type="text" value="${fmt(b,3)}"></label></div><div class="pillbar"><button id="useWhole">全部</button><button id="useRow">当前字幕</button><button id="useFour">从这里起 4 秒</button></div></div>`;
  await dialog({title:"编辑选区",body,ready:()=>{
   const fill=(a,b)=>{$("editA").value=fmt(a,3);$("editB").value=fmt(b,3)};
   click("useWhole",()=>fill(0,this.duration));
   click("useRow",()=>{const row=p.currentRow();if(row)fill(row.start,row.end);else toast("播放头位置没有字幕。")});
   click("useFour",()=>fill(Math.min(p.time,Math.max(0,this.duration-4)),Math.min(this.duration,p.time+4)));
  },buttons:[{label:"取消"},{label:"应用选区",style:"primary",run:()=>{
   const lo=parseTime($("editA").value),hi=parseTime($("editB").value);
   if(!Number.isFinite(lo+hi)||lo<0||hi>this.duration+.006||hi-lo<.03)throw Error("请检查起点、终点和素材总时长。");
   p.setSpan(lo,hi);p.seek(lo);
  }}]});
 }
 reset(){
  this.win=0;this.zoomTo(0);this.owner=null;this.syncFrames();this.labels();this.draw();
 }
 syncFrames(){
  const item=this.item;
  const frames=item?.video?item.picks.filter(f=>!f.remove):[];
  const old=this.owner===item?this.thumbs:[];
  this.owner=item;
  this.thumbs=frames.slice(0,80).map(f=>{
   const prev=old.find(t=>t.time===f.time);if(prev)return prev;
   const img=new Image();img.decoding="async";img.onload=()=>this.draw();
   img.src=this.p.frameURL(f.time,true);
   return {time:f.time,img};
  });
  this.labels();this.draw();
 }
 labels(){
  if(!this.item){txt("range","全部");txt("pickCount","0");return}
  const [a,b]=this.p.span;
  txt("range",this.p.selected?(b-a).toFixed(2)+" 秒":"全部");
  $("rangeOptions").classList.toggle("selected",this.p.selected);
  $("loop").classList.toggle("active",this.p.loop);
  $("loop").setAttribute("aria-pressed",String(this.p.loop));
  txt("pickCount",this.item.picks.length);
  txt("tlHint",this.p.selected?`${fmt(a)}  –  ${fmt(b)}${this.p.loop?"   ·   循环中":""}`:this.zoom>1?"滚轮平移时间轴 · Ctrl + 滚轮缩放":"拖动选择片段 · 点击定位");
  $("scrub").setAttribute("aria-valuemax",this.duration);
  $("scrub").setAttribute("aria-valuemin","0");
 }
 cursor(follow=true){
  const t=this.p.time;
  if(follow&&!this.drag&&(t<this.win||t>this.win+this.visible)){
   this.win=clamp(t-.18*this.visible,0,this.duration-this.visible);this.draw();
  }
  let x=this.x(t);
  $("playhead").hidden=!this.item||x<-.5||x>this.width+.5;
  $("playhead").style.left=clamp(x,0,this.width)+"px";
  this.box.setAttribute("aria-valuenow",t.toFixed(3));this.box.setAttribute("aria-valuetext",fmt(t,2));
 }
 draw(){
  if(this.raf)return;
  this.raf=requestAnimationFrame(()=>{this.raf=0;this.paint()});
 }
 paint(){
  const w=this.width,h=this.height,dpr=clamp(window.devicePixelRatio||1,1,3);
  const g=this.g,item=this.item;
  this.canvas.width=Math.round(w*dpr);this.canvas.height=Math.round(h*dpr);g.scale(dpr,dpr);
  if(!item)return;
  const d=this.duration,span=this.visible,ox=this.win;
  const films=item.video&&this.thumbs.length>0;
  const ruler=20,filmH=films?Math.floor((h-ruler)*.49):0;
  let rough=span/Math.max(2,Math.floor(w/92));
  const unit=[.01,.02,.05,.1,.2,.25,.5,1,2,3,5,10,15,20,30,60,120,180,300,600,900,1200,1800,3600,7200,14400,28800].find(k=>k>=rough)||86400;
  g.textBaseline="top";g.font='10.5px "Segoe UI",Arial';g.lineWidth=1;
  for(let t=Math.floor(ox/unit)*unit;t<ox+span+unit;t+=unit){
   let x=Math.round(this.x(t));
   if(x>=-1&&x<w-27){
    g.fillStyle="#848a95";g.fillText(fmt(t,unit>=1?0:unit>=.1&&unit!==.25?1:2),Math.max(0,x),0);
   }
   for(let k=0;k<5;k++){
    g.fillStyle=k?"#d6d9df":"#b1b6c0";const ht=k?3:5;
    g.fillRect(Math.floor(this.x(t+k*unit/5)),ruler-ht-2,1,ht);
   }
  }
  g.save();g.beginPath();g.roundRect(0,ruler,w,h-ruler,7);g.clip();g.fillStyle="#f1f6fd";g.fillRect(0,ruler,w,h-ruler);
  if(films){
   g.fillStyle="#d3d8e0";g.fillRect(0,ruler,w,filmH);
   const thumbs=this.thumbs.filter(f=>f.img.naturalWidth);
   const n=Math.max(1,Math.floor(w/(filmH*1.78))),fw=w/n;
   for(let i=0;i<n&&thumbs.length;i++){
    const t=ox+span*(i+.5)/n;
    const {img}=thumbs.reduce((a,b)=>Math.abs(a.time-t)<=Math.abs(b.time-t)?a:b);
    const z=Math.max(fw/img.naturalWidth,filmH/img.naturalHeight);
    const sw=fw/z,sh=filmH/z;
    g.drawImage(img,(img.naturalWidth-sw)*.5,(img.naturalHeight-sh)*.5,sw,sh,i*fw,ruler,fw+.2,filmH);
    g.fillStyle="#ffffff75";g.fillRect(Math.round(i*fw),ruler,1,filmH);
   }
  }
  let waveTop=ruler+filmH+(films?3:0),wh=h-waveTop,cy=waveTop+wh/2;
  const bars=item.audio?item.wave?.bars:item.motion;
  if(bars?.length){
   const nBars=Math.round(w/3.05),step=w/nBars;
   for(let i=0;i<nBars;i++){
    const a=clamp(Math.floor((ox+i/nBars*span)/d*bars.length),0,bars.length-1);
    const b=Math.min(bars.length,Math.ceil((ox+(i+1)/nBars*span)/d*bars.length));
    let value=bars[a]||0;for(let j=a+1;j<b;j++)value=Math.max(value,bars[j]);
    const bh=Math.max(1.6,(wh-4)*value);
    g.fillStyle=item.audio?"#4495f6":"#8197b0";
    g.beginPath();g.roundRect(i*step+.5,cy-bh/2,Math.max(1,step-1.04),bh,1);g.fill();
   }
  }else{
   g.fillStyle="#bdc9da";g.fillRect(0,cy,w,1);
  }
  for(const f of item.picks.filter(f=>f.manual)){
   const x=this.x(f.time);g.fillStyle="#ffb52e";g.fillRect(x-1,ruler,2,h);
   g.beginPath();g.moveTo(x-5,ruler);g.lineTo(x,ruler+7);g.lineTo(x+5,ruler);g.fill();
  }
  g.restore();
  if(this.p.selected){
   const x1=this.x(this.p.span[0]),x2=this.x(this.p.span[1]);
   g.fillStyle="rgba(248,250,253,.63)";g.fillRect(0,ruler,Math.max(0,x1),h);g.fillRect(Math.min(w,x2),ruler,w-x2,h);
   g.strokeStyle="#087df7";g.lineWidth=2;g.beginPath();g.roundRect(x1+1,ruler+1,Math.max(0,x2-x1-2),h-ruler-2,6);g.stroke();
   for(let x of [x1+3,x2-3]){
    g.fillStyle="#0b80fe";g.beginPath();g.roundRect(x-3.5,ruler,7,h-ruler,4);g.fill();
    g.fillStyle="white";g.fillRect(x-.6,(ruler+h)/2-6,1.2,12);
   }
  }
 }
}
