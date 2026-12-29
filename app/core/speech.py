from __future__ import annotations
import contextlib
import json
import math
import re
import sys
import tempfile
from pathlib import Path
from .jobs import ASSETS,ROOT,Job,UserError
from . import media,providers


def available():
    import importlib.util
    return (importlib.util.find_spec("sherpa_onnx") is not None and all((ASSETS/n).is_file()
            for n in ("model.int8.onnx","tokens.txt","silero_vad.onnx")))


def local(job, item, audio, a,b,language):
    if not available():
        raise UserError("本地语音模型未就绪。请联网重新运行启动脚本，去掉 --lite，或在设置中选择 API 转写。")
    media.check_space(item.folder,(b-a)*32000)
    wav=item.folder/("audio-"+job.id+".wav")
    rows=[]
    try:
        job.progress(.02,"正在提取单声道语音")
        media.wav_chunk(job,audio,wav,a,b)
        job.progress(.1,"正在检测语音并载入离线模型")
        def collect(line):
            if not line.startswith('{"end":'):
                return
            chunk=json.loads(line)
            for r in chunk.get("rows",[]):
                if not r.get("text") or not r["text"].strip():
                    continue
                start=round(max(a,r["start"]+a,rows[-1]["end"] if rows else a),3)
                end=round(min(b,r["end"]+a),3)
                if end>start:
                    rows.append(dict(start=start,end=end,text=r["text"],language=r.get("language","")))
            job.progress(.10+.89*chunk["end"]/(b-a),f"离线转写中，已识别 {len(rows)} 句")
        job.run([sys.executable,"-B","-X","utf8","-u",ROOT/"core"/"recognizer.py",wav,language],
                cwd=ASSETS,line_cb=collect,timeout=max(150,3*(b-a)),
                failure="离线转写无法运行。请检查模型和运行库是否已完整解压，或切换 API 转写。")
        return dict(rows=rows,engine="SenseVoice Small",approximate=False)
    finally:
        wav.unlink(missing_ok=True)


def chunks(a,b,pauses):
    """Prefer known quiet boundaries. Keep uploads well below API size limits."""
    good=sorted((max(a,x)+min(b,y))/2 for x,y in pauses if a<x<y<b)
    start=a
    while start < b-.01:
        stop=min(b,start+22)
        candidates=[t for t in good if start+8<=t<=stop]
        if candidates and b-stop>1:
            stop=max(candidates)
        yield start,stop
        start=stop


def remote(job,item,audio,a,b,language,data):
    cfg=providers.configuration(data.get("config",{}))
    spans=list(chunks(a,b,data.get("pauses",[])))
    rows=[]
    for i,(start,end) in enumerate(spans):
        job.progress((i+.1)/len(spans),f"正在调用语音接口 · 第 {i+1} / {len(spans)} 段")
        wav=item.folder/("upload-"+job.id+".wav")
        try:
            media.wav_chunk(job,audio,wav,start,end)
            text=providers.transcribe_wav(cfg,wav.read_bytes(),language)
            job.check()
        finally:
            wav.unlink(missing_ok=True)
        if not text:
            continue
        sentences=[s.strip() for s in re.split(r"(?<=[。！？.!?])\s*",text) if s.strip()]
        total=sum(len(s) for s in sentences)
        pos=start
        for s in sentences:
            finish=min(end,pos+(end-start)*len(s)/max(1,total))
            if finish>pos:
                rows.append(dict(start=round(pos,3),end=round(finish,3),text=s))
            pos=finish
    return dict(rows=rows,engine=cfg["stt"],approximate=True)


def transcribe(job,item,data):
    lang=data.get("language","auto")
    if lang not in {"auto","zh","en","ja","ko","yue"}:
        raise UserError("不支持此语言选项。")
    a,b=media.time_pair(data,item.info["duration"])
    audio=item.audio_path(data.get("level"))
    if data.get("online"):
        return remote(job,item,audio,a,b,lang,data)
    return local(job,item,audio,a,b,lang)


def compare_audio(job,item,data):
    """Recognize two short listening references independently of the silent model."""
    a,b=media.time_pair(data,item.info["duration"])
    if b-a>8.01 or b-a<.38 or not item.info["audio"]:
        raise UserError("请从有声音的视频中选择 0.4 到 8 秒的一小段。")
    with tempfile.TemporaryDirectory(dir=item.folder,prefix="compare-") as tmp:
        path=Path(tmp)/"reference.wav"
        job.progress(.02,"提取选区原声")
        job.run(media.ff()+media.source(item.original,a)+["-t",f"{b-a:.6f}","-map","0:a:0","-vn",
            "-ar","48000","-ac","1","-c:a","pcm_s16le","-map_metadata","-1",path],timeout=60,
            failure="无法提取选区原声，请检查音轨或选区。")
        part=media.Material("reference",path,"reference.wav",Path(tmp))
        part.info={"duration":b-a,"audio":True}
        level=data.get("level") if data.get("level") in ("light","normal","strong") else "normal"
        class Section:
            id=job.id
            check=job.check
            run=job.run
            def __init__(self,a,b,label):
                self.a,self.b,self.label=a,b,label
            def progress(self,v,msg=None):
                job.progress(self.a+(self.b-self.a)*v,self.label)
        def read(task,track):
            out=local(task,part,track,0,b-a,"auto")
            return " ".join(r["text"] for r in out["rows"])[:500]
        before=read(Section(.04,.43,"独立转写选区原声"),path)
        media.enhance(Section(.43,.58,"仅增强选区内的人声"),part,level)
        after=read(Section(.58,.99,"独立转写增强音轨"),part.audio_path(level))
        return {"original":before,"enhanced":after,"level":level}
