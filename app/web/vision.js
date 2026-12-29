/* All face landmark inference, tracking, clipping and candidate ranking run on this computer.
   No raw video, acoustic data or transcript enters the visual model request. */
import {clamp,sleep,Aborted} from "./ui.js";
let loader=null;
const cv=(w,h)=>Object.assign(document.createElement("canvas"),{width:w,height:h});
const down=cv(1,1),ctx=down.getContext("2d",{alpha:false,willReadFrequently:true});
export function loadFace(){
 if(!loader)loader=(async()=>{
  const {FilesetResolver,FaceLandmarker}=await import("./lib/vision_bundle.mjs");
  const wasm=await FilesetResolver.forVisionTasks(new URL("lib/wasm",document.baseURI).href);
  return await FaceLandmarker.createFromOptions(wasm,{
   baseOptions:{modelAssetPath:new URL("lib/face_landmarker.task",document.baseURI).href,delegate:"CPU"},
   runningMode:"IMAGE",numFaces:4,minFaceDetectionConfidence:.4,minFacePresenceConfidence:.45,
   outputFaceBlendshapes:false,outputFacialTransformationMatrixes:false});
 })().catch(err=>{loader=null;console.warn("FaceLandmarker",err);throw Error("口部定位引擎启动失败。可在读唇页面手动框选，或重新解压完整程序包。")});
 return loader;
}
export function faces(engine,video){
 const w=video.videoWidth,h=video.videoHeight;if(!w||!h||video.readyState<2)return [];
 const scale=Math.min(1,900/Math.max(w,h));
 const tw=Math.round(w*scale),th=Math.round(h*scale);
 if(down.width!==tw||down.height!==th){down.width=tw;down.height=th}
 ctx.drawImage(video,0,0,tw,th);
 const result=engine.detect(down);
 return result.faceLandmarks.map(p=>{
  const X=i=>p[i].x*w,Y=i=>p[i].y*h;
  const dist=(a,b)=>Math.hypot(X(a)-X(b),Y(a)-Y(b));
  const width=dist(61,291),inter=dist(33,263),open=dist(13,14);
  const x=(X(61)+X(291)+X(13)+X(14))/4/w,y=(Y(61)+Y(291)+Y(13)+Y(14))/4/h;
  const yaw=Math.abs((X(1)-X(33))/Math.max(1,X(263)-X(33))-.5)*2;
  return {x,y,width:width/w,angle:Math.atan2(Y(291)-Y(61),X(291)-X(61)),
      eyeWidth:inter/w,eyeAngle:Math.atan2(Y(263)-Y(33),X(263)-X(33)),
      centerX:(X(61)+X(291)+X(0)+X(17))/4/w,centerY:(Y(61)+Y(291)+Y(0)+Y(17))/4/h,
      visible:width,open:open/Math.max(inter,1),spread:width/Math.max(1,inter),
      round:dist(0,17)/Math.max(1,width),yaw,face:{x:p[1].x,y:p[1].y,size:inter/w}}
 }).filter(o=>o.x>0&&o.x<1&&o.y>0&&o.y<1&&o.visible>=8);
}
export function chooseFace(list,anchor=null,manual=null){
 if(manual?.fixed)return {...manual,visible:manual.visible||0};
 if(!list.length)return null;
 if(manual&&!anchor){
  const nearest=list.slice().sort((a,b)=>Math.hypot(a.x-manual.x,a.y-manual.y)-Math.hypot(b.x-manual.x,b.y-manual.y))[0];
  return Math.hypot(nearest.x-manual.x,nearest.y-manual.y)<Math.min(.28,Math.max(.12,nearest.width*2.5))?nearest:null;
 }
 if(!anchor)return list.slice().sort((a,b)=>b.width-a.width)[0];
 const score=a=>{
  const delta=Math.hypot(a.x-anchor.x,(a.y-anchor.y)*.65);
  const ratio=Math.abs(Math.log(a.width/Math.max(.001,anchor.width)));
  return delta+ratio*Math.max(.07,anchor.width)*.48;
 };
 const sorted=list.slice().sort((a,b)=>score(a)-score(b));
 return score(sorted[0])<=Math.min(.28,Math.max(.105,anchor.width*2.2))?sorted[0]:null;
}
export function trackSmooth(last,raw,amount=.62){
 if(!raw||raw.fixed||!last||last.fixed)return raw;
 const out={...raw};
 for(let k of ["x","y","width","angle","eyeAngle","eyeWidth"])out[k]=last[k]*(1-amount)+raw[k]*amount;
 return out;
}
export function cropMouth(video,target,canvas,scale=1.98){
 const w=canvas.width,h=canvas.height,ctx=canvas.getContext("2d",{alpha:false});
 ctx.setTransform(1,0,0,1,0,0);ctx.fillStyle="#212329";ctx.fillRect(0,0,w,h);
 if(!target||video.readyState<2)return;
 const vw=video.videoWidth,vh=video.videoHeight;
 const ratio=w/(vw*target.width*scale);
 ctx.save();ctx.imageSmoothingQuality="high";ctx.translate(w/2,h/2);ctx.rotate(-target.angle);
 ctx.scale(ratio,ratio);ctx.translate(-target.x*vw,-target.y*vh);
 ctx.drawImage(video,0,0,vw,vh);ctx.restore();
}
function waitFor(v,event,launch,timeout=12000){
 return new Promise((resolve,reject)=>{
  let done=false;
  function finish(ok){if(done)return;done=true;clearTimeout(timer);v.removeEventListener(event,yes);v.removeEventListener("error",no);
    ok?resolve():reject(Error("无法解码选区画面，请尝试重新导入视频。"))}
  const yes=()=>finish(true),no=()=>finish(false),timer=setTimeout(no,timeout);
  v.addEventListener(event,yes);v.addEventListener("error",no);launch();
 });
}
function grayFrame(v,raw,anchor,canvas,g){
 const center=raw.fixed?raw:{x:raw.centerX,y:raw.centerY,angle:anchor.eyeAngle,width:anchor.eyeWidth};
 cropMouth(v,center,canvas,raw.fixed?2:1.16);
 const out=new Uint8Array(88*88),rgb=g.getImageData(0,0,88,88).data;
 for(let i=0,j=0;i<out.length;i++,j+=4)out[i]=(77*rgb[j]+150*rgb[j+1]+29*rgb[j+2]+128)>>8;
 return out;
}
export function localMouth(scan){
 if(scan.reason)throw Error(scan.reason);
 const {clip,gray}=scan;
 if(!gray?.length||clip.count<10||clip.coverage<.85)
  throw Error("请选取 0.4 秒以上、口部持续可见的正面画面。");
 // The research model consumes 88 by 88 grayscale pictures only. Never
 // include this buffer in a provider request or exported project.
 let chunks=[],last=null;
 const first=gray.find(Boolean);
 for(let f of gray){
  last=f||last||first;
  chunks.push(String.fromCharCode(...last));
 }
 return {mouth:btoa(chunks.join("")),count:gray.length,privateStudy:true};
}
// When a person is manually boxed there are no mouth landmarks. Reject
// nearly blank or still patches using central pixels, independent of the
// label on each preview tile. A change in exposure alone is not movement.
function inspectBox(frames){
 const contrast=[],motion=[];let previous=null;
 for(const frame of frames){
  if(!frame)continue;
  let sum=0,squares=0,shift=0,squaredShift=0,n=0;
  for(let y=28;y<60;y+=2)for(let x=16;x<72;x+=2){
   const i=y*88+x,p=frame[i],d=previous?p-previous[i]:0;
   n++;sum+=p;squares+=p*p;shift+=d;squaredShift+=d*d;
  }
  contrast.push(Math.sqrt(Math.max(0,squares/n-(sum/n)**2)));
  if(previous)motion.push(Math.sqrt(Math.max(0,squaredShift/n-(shift/n)**2)));
  previous=frame;
 }
 if(quantile(contrast,.8)<4)return "框中细节太少，无法分辨嘴唇。请重新框选清晰的口部。";
 if(quantile(motion,.92)<1.4)return "框选区域几乎静止，暂不推测文字。请确认嘴唇在选区内有动作。";
 return "";
}
export async function extract(item,a,b,target,ctx){
 const v=document.createElement("video");v.preload="auto";v.muted=true;v.playsInline=true;
 let engine;
 try{
  ctx.progress("正在准备逐帧口部定位",.02);
  if(!target?.fixed)engine=await loadFace();
  await waitFor(v,"loadeddata",()=>{v.src="media/"+item.id+"/play";v.load()});
  const count=Math.max(1,Math.min(200,Math.round((b-a)*25)));
  const width=180,height=106,cols=5,rows=5,cap=cols*rows;
  const images=[],preview=[],vectors=[],gray=[];
  let sheet,g,anchor=null,ambiguous=false;
  let widths=[],yaw=[],manual=target?.fixed;
  const face=cv(width,height);
  const square=cv(88,88),pixels=square.getContext("2d",{alpha:false,willReadFrequently:true});
  for(let i=0;i<count;i++){
   ctx.check();
   const t=Math.min(v.duration-.005,a+(b-a)*(i+.45)/count);
   if(Math.abs(v.currentTime-t)>.0001)await waitFor(v,"seeked",()=>v.currentTime=Math.max(0,t));
   if(i%cap===0){
    sheet=cv(cols*width,Math.min(rows,Math.ceil((count-i)/cols))*height);
    g=sheet.getContext("2d",{alpha:false});g.fillStyle="#161a20";g.fillRect(0,0,sheet.width,sheet.height);
   }
   const list=manual?[]:faces(engine,v);
   if(!target&&list.length>1)ambiguous=true;
   const raw=chooseFace(list,anchor,target);
   const x=(i%cols)*width,y=(Math.floor(i/cols)%rows)*height;
   if(raw){
    anchor=trackSmooth(anchor,raw,.68);
    const stable={...anchor,width:manual?raw.width:Math.max(anchor.width,raw.width)};
    cropMouth(v,stable,face,manual?2:2.12);
    g.drawImage(face,x,y);gray.push(grayFrame(v,raw,anchor,square,pixels));
    widths.push(manual?raw.width*v.videoWidth:raw.visible);
    if(!manual){vectors.push({i,t,open:raw.open,spread:raw.spread,round:raw.round});yaw.push(raw.yaw)}
    if(i%Math.max(1,Math.floor(count/10))===0||!preview.length){
     preview.push({t,url:face.toDataURL("image/jpeg",.86)});
    }
   }else{
    gray.push(null);g.fillStyle="#636c77";g.font="24px sans-serif";g.fillText("×",x+width/2-8,y+height/2+7);
   }
   g.fillStyle="#10131bc0";g.fillRect(x+2,y+2,29,15);g.fillStyle="#fff";g.font="11px Arial";g.fillText(String(i+1).padStart(3,"0"),x+7,y+13);
   g.strokeStyle="rgba(255,255,255,.18)";g.strokeRect(x+.5,y+.5,width-1,height-1);
   if((i+1)%cap===0||i===count-1)images.push(sheet.toDataURL("image/jpeg",.88).split(",")[1]);
   ctx.progress(`提取口部画面 · ${i+1} / ${count} 帧`,.06+.90*(i+1)/count);
   if(i%4===0)await sleep(0);
  }
  const visible=widths.length,coverage=visible/Math.max(1,count),median=quantile(widths,.5);
  const opens=vectors.map(q=>q.open),spread=vectors.map(q=>q.spread);
  const movement=quantile(opens,.92)-quantile(opens,.08),change=quantile(spread,.9)-quantile(spread,.1);
  const clip={count,visible,coverage,median,manual:!!manual,movement,change,ambiguous,profile:quantile(yaw,.65),start:a,end:b};
  const reason=!visible?"没有找到连续可见的口部。请让目标正对镜头，或手动框选口部。":
    ambiguous?"画面中有多人。请先点「指定人物」，再点击目标人物的嘴部。":
    visible<6||coverage<.68?"遮挡或跟踪中断较多，无法读唇。请缩短选区或手动框选。":
    median<22?"原片中嘴部像素太少，放大也无法恢复缺失细节。":
    manual?inspectBox(gray):
    !manual&&clip.profile>.69?"侧脸幅度较大，关键口型不可见。请另选一段正面画面。":
    movement<.027&&change<.04?"没有检测到足够的口部开合，暂不推测文字。":"";
  return {clip,images,preview:preview.slice(0,10),vectors,reason,gray};
 }finally{v.removeAttribute("src");v.load()}
}
function quantile(values,p){
 if(!values.length)return 0;
 const a=[...values].sort((x,y)=>x-y);return a[Math.min(a.length-1,Math.floor(p*a.length))];
}
function template(syllable){
 const s=syllable.toLowerCase().replace("ü","v");
 const head=s.match(/^(zh|ch|sh|[bpmfdtnlgkhjqxrzcswy])/)?.[0]||"";
 let v=s.slice(head.length)||"i";
 let lead=/^[bpm]$/.test(head)?[0,.5,.12]:head==="f"?[.16,.55,.2]:
   head==="w"?[.24,.12,.8]:head==="y"?[.25,.87,.27]:[.25,.52,.32];
 let center=v.includes("a")?[.94,.68,.76]:v.includes("o")?[.62,.16,.88]:/[uv]/.test(v)&&!v.includes("e")?[.27,.08,.82]:
    v.includes("e")?[.58,.65,.53]:[.25,.91,.26];
 let end=v.endsWith("i")?[.27,.97,.22]:v.endsWith("u")||v.endsWith("o")?[.29,.1,.73]:
     v.endsWith("n")||v.endsWith("ng")?[.32,.51,.31]:center;
 return [lead,center,center,end];
}
function features(list){
 const key=["open","spread","round"];
 const lo=key.map(k=>quantile(list.map(x=>x[k]),.06)),hi=key.map(k=>quantile(list.map(x=>x[k]),.94));
 return list.map((v,i)=>key.map((k,j)=>{
  const s=(v[k]*2+(list[i-1]||v)[k]+(list[i+1]||v)[k])/4;
  return clamp((s-lo[j])/Math.max([.06,.08,.09][j],hi[j]-lo[j]),0,1);
 }));
}
function dtw(x,y){
 let cur=new Float64Array(y.length+1).fill(Infinity);cur[0]=0;
 for(let i=1;i<=x.length;i++){
  const next=new Float64Array(y.length+1).fill(Infinity);
  for(let j=1;j<=y.length;j++){
   const alignment=Math.abs(i/x.length-j/y.length);
   if(alignment>.42&&x.length>8&&y.length>8)continue;
   const a=x[i-1],b=y[j-1];
   const dist=.55*Math.abs(a[0]-b[0])+.29*Math.abs(a[1]-b[1])+.16*Math.abs(a[2]-b[2])+.24*alignment;
   next[j]=dist+Math.min(cur[j-1],cur[j]+.034,next[j-1]+.034);
  }
  cur=next;
 }
 return cur[y.length]/Math.max(x.length,y.length);
}
export async function comparePhrases(lines,scan){
 if(scan.clip.manual)throw Error("固定框没有口型关键点。请先使用自动定位，再比对候选。");
 if(scan.reason)throw Error(scan.reason);
 const {pinyin}=await import("./lib/pinyin.mjs");
 const obs=features(scan.vectors);
 const result=[];
 for(let text of [...new Set(lines.map(s=>s.trim()).filter(Boolean))].slice(0,12)){
  let stripped=text.replace(/[^\u3400-\u9fff]/g,"");
  if(!stripped)continue;
  const syllables=pinyin(stripped,{toneType:"none",type:"array"});
  const ref=syllables.flatMap(template),duration=scan.clip.end-scan.clip.start;
  const rate=syllables.length/duration,tempo=Math.max(0,rate-7.5,2.5-rate)*.067;
  const cost=dtw(obs,ref)+tempo;
  result.push({text,cost,syllables:syllables.length});
 }
 if(result.length<2)throw Error("请输入至少两句不同的中文候选，每行一句。");
 result.sort((a,b)=>a.cost-b.cost);
 return {rank:result,unclear:result[0].cost>.36||result[1].cost-result[0].cost<.022};
}
export async function indistinguishable(lines){
 const {pinyin}=await import("./lib/pinyin.mjs");
 const key=t=>pinyin(t.replace(/[^\u3400-\u9fff]/g,""),{toneType:"none",type:"array"}).join(" ");
 const first=key(lines[0]);
 return lines.slice(1).some(s=>key(s)===first);
}
