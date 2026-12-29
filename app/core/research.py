"""Optional Mandarin research weights. No network access before an explicit installation."""
from __future__ import annotations
import base64
import contextlib
import hashlib
import json
import os
from pathlib import Path
import re
import ssl
import sys
import threading
import urllib.request
from .jobs import ROOT,UserError
from .media import check_space

MODEL=ROOT/"models"/"cmlr"
NAMES={
 "cmlr_encoder_ctc.onnx":(2206484,"e765f19cb9ce0ccd411ac3c042d7146aebe9657d6cb59439fed4de321f8fc1fb"),
 "cmlr_encoder_ctc.onnx.data":(185678848,"d1059fe51fe981645e1ceeb9381d25dd92eb55d1ec830354c657ad591d6ba333"),
 "vocab.json":(23549,"cc74a647ba6e5a991bdac193e6fe6536e2f99b77232677969ba4c2fb7f19aa99")
}
SOURCE="Dantian777/Lip_Reader/8079996b40e19dda81c548c16fae7176462fd4d7/android_app/app/src/main/assets/"
INSTALL=threading.Lock()

def ready():
    try:
        return all((MODEL/k).is_file() and (MODEL/k).stat().st_size==n for k,(n,_) in NAMES.items())
    except OSError:
        return False

def verified(name):
    path=MODEL/name
    n,digest=NAMES[name]
    if path.is_symlink() or not path.is_file() or path.stat().st_size!=n:
        return False
    with path.open("rb") as reader:
        return hashlib.file_digest(reader,"sha256").hexdigest()==digest

def require(data):
    if data.get("privateStudy") is not True:
        raise UserError("此模型只用于获许可的个人研究与学习。请阅读许可说明后自行选择是否启用。")

def install(job,data):
    require(data)
    if not INSTALL.acquire(blocking=False):
        raise UserError("专用模型正在准备中。")
    try:
        if MODEL.parent.is_symlink() or MODEL.is_symlink():
            raise UserError("模型目录不可用，请将程序完整解压到独立文件夹。")
        MODEL.mkdir(parents=True,exist_ok=True)
        total=sum(v[0] for v in NAMES.values())
        count=0
        for name,(size,digest) in NAMES.items():
            job.progress(count/total,"校验普通话研究模型")
            if verified(name):
                count+=size
                continue
            if data.get("download") is not True:
                raise UserError("本机模型不完整或校验未通过，需重新安装。")
            check_space(MODEL,size)
            # Fixed HTTPS locations and version-specific digests. No filenames,
            # images, transcripts or other information from the session are sent.
            base="https://raw.githubusercontent.com/" if name.endswith(".json") else "https://media.githubusercontent.com/media/"
            temp=MODEL/(name+"."+job.id+".part")
            req=urllib.request.Request(base+SOURCE+name,headers={"User-Agent":"ShengJing/1.1"})
            got=0
            try:
                with urllib.request.urlopen(req,timeout=35,context=ssl.create_default_context()) as r, temp.open("xb") as f:
                    if not r.url.startswith("https://"):
                        raise UserError("模型下载地址未通过检查。")
                    while chunk:=r.read(256*1024):
                        got+=len(chunk)
                        if got>size:
                            raise UserError("模型下载内容不匹配。")
                        f.write(chunk)
                        job.progress((count+got)/total,f"下载研究模型 · {(count+got)/1e6:.1f} / {total/1e6:.1f} MB")
                with temp.open("rb") as f:
                    if got!=size or hashlib.file_digest(f,"sha256").hexdigest()!=digest:
                        raise UserError("模型校验未通过。请检查网络，稍后重试。")
                job.check()
                os.replace(temp,MODEL/name)
                count+=size
            except OSError as e:
                raise UserError("未能完整下载普通话模型，请检查 GitHub 连接和程序目录的写入权限。") from e
            finally:
                with contextlib.suppress(OSError):
                    temp.unlink(missing_ok=True)
        return {"ready":True}
    finally:
        INSTALL.release()

def analyze(job,item,data):
    require(data)
    if not item.info["video"]:
        raise UserError("需要视频画面。")
    if not ready():
        raise UserError("未找到完整的研究模型。请从读唇页面重新启用。")
    job.progress(.06,"校验普通话研究模型")
    if not all(verified(k) for k in NAMES):
        raise UserError("模型被修改，无法加载。请重新安装。")
    try:
        frames=base64.b64decode(data.get("mouth",""),validate=True)
        n=int(data.get("count",0))
        if not 10<=n<=200 or len(frames)!=n*88*88:
            raise ValueError()
    except (TypeError,ValueError):
        raise UserError("研究模型需要 0.4 至 8 秒的连续口部画面。") from None
    lines=data.get("lines") or []
    if not isinstance(lines,list) or (lines and not 2<=len(lines)<=12):
        raise UserError("请提供 2 到 12 句中文。")
    cleaned=[]
    for line in lines:
        if not isinstance(line,str) or len(line)>145:
            raise UserError("候选行太长，请只保留一小句。")
        txt=re.sub(r"[^\u3400-\u9fff]","",line)
        if not txt or len(txt)>min(n,65) or txt in cleaned:
            raise UserError("请用不同的简体中文短句比对，数字请写成汉字。")
        cleaned.append(txt)
    # Keep ONNX Runtime for lip reading separate from the speech recognizer's native runtime.
    inp=json.dumps({"n":n,"phrases":cleaned},ensure_ascii=True).encode("ascii")+b"\n"+frames
    job.progress(.26,"在本机比对发音序列" if lines else "从连续口型提取可辨部分")
    result,_,_=job.run([sys.executable,"-B","-X","utf8",ROOT/"core"/"vsr_runner.py"],
                  cwd=MODEL,data=inp,timeout=100,
                  failure="普通话模型运行失败。请检查运行组件或尝试缩短选区。")
    job.progress(.96,"检查不同视图的一致性")
    out=json.loads(result)
    if lines:
        for r in out["rank"]:
            r["text"]=lines[r.pop("index")].strip()
    return out
