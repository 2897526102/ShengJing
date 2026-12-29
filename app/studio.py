"""Local-only desktop backend for 声镜. Public URLs never contain filesystem paths."""
from __future__ import annotations

import argparse
import base64
import contextlib
import json
import mimetypes
import os
from pathlib import Path
import re
import secrets
import shutil
import socket
import sys
import tempfile
import threading
import time
import urllib.parse
import webbrowser
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

from core.jobs import ROOT, ASSETS, UserError, Job
from core import media, speech, providers, research, codex_link

WEB = ROOT / "web"
VERSION = "1.1.0"
MIMES = {".mp4":"video/mp4",".mov":"video/mp4",".m4v":"video/mp4",".webm":"video/webm",
    ".m4a":"audio/mp4",".wav":"audio/wav",".wave":"audio/wav",".mp3":"audio/mpeg",
    ".opus":"audio/ogg",".ogg":"audio/ogg",".flac":"audio/flac",".mjs":"text/javascript; charset=utf-8",
    ".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".svg":"image/svg+xml",
    ".html":"text/html; charset=utf-8",".wasm":"application/wasm",".task":"application/octet-stream",
    ".json":"application/json; charset=utf-8",".jpg":"image/jpeg",".png":"image/png",".ico":"image/x-icon"}


def uid():
    return secrets.token_hex(14)


def safe_name(name, fallback="导出"):
    return re.sub(r'[\\/:*?"<>|\x00-\x1f]',"_",name).strip(" .")[:144] or fallback


def announce(data):
    print(json.dumps(data,ensure_ascii=True),flush=True)


class Session:
    def __init__(self,temp,native=False):
        self.temp=Path(temp)
        self.items={}
        self.pending={}
        self.jobs={}
        self.token=secrets.token_urlsafe(30)
        self.native=native
        self.touched=time.monotonic()
        self.closing=threading.Event()
        self.lock=threading.RLock()

    def alive(self):
        self.touched=time.monotonic()

    def register(self, path):
        path=Path(path).resolve()
        if not path.is_file() or path.suffix[1:].lower() not in media.EXTS:
            raise UserError("请选择受支持的视频或录音。")
        key=uid()
        self.pending[key]=(path,path.name,None)
        return dict(nativeToken=key,name=path.name)

    def start(self,kind,data):
        with self.lock:
            if len([j for j in self.jobs.values() if j.status=="running"])>=10:
                raise UserError("当前有多项处理任务，请等其中一项完成。")
            for key,j in list(self.jobs.items()):
                if j.status!="running" and time.monotonic()-j.updated>900:
                    self.jobs.pop(key,None)
        if kind=="import":
            demo=bool(data.get("demo"))
            key=uid()
            if demo:
                path,name,folder=media.DEMO,"河南方言访谈.mp4",None
            else:
                entry=self.pending.pop(data.get("token",""),None)
                if not entry:
                    raise UserError("该文件已失效，请重新导入。")
                path,name,folder=entry
            folder=folder or self.temp/key
            folder.mkdir(exist_ok=True)
            item=media.Material(key,path,name,folder,demo)
            def load(job):
                try:
                    result=item.open(job)
                    job.check()
                    self.items[key]=item
                    if demo and (ASSETS/"demo.json").is_file():
                        result["sampleData"]=json.loads((ASSETS/"demo.json").read_text("utf8"))
                    return result
                except Exception:
                    shutil.rmtree(folder,ignore_errors=True)
                    raise
            fn=load
        elif kind=="codex-status":
            key=""
            fn=lambda job:codex_link.status()
        elif kind=="test":
            key=""
            fn=lambda job:providers.test(job,self.temp,data)
        elif kind=="prepare-vsr":
            key=""
            fn=lambda job:research.install(job,data)
        else:
            key=data.get("id","")
            item=self.item(key)
            handlers={
                "preview":lambda j: media.preview(j,item,True) or item.summary(),
                "wave":lambda j:media.waveform(j,item),
                "keyframes":lambda j:media.keyframes(j,item),
                "enhance":lambda j:media.enhance(j,item,data.get("level")),
                "transcribe":lambda j:speech.transcribe(j,item,data),
                "audio-reference":lambda j:speech.compare_audio(j,item,data),
                "vision":lambda j:providers.vision(j,item,data),
                "visual-speech":lambda j:research.analyze(j,item,data),
                "review":lambda j:providers.review(j,item,data),
                "export":lambda j:media.export(j,item,data)
            }
            fn=handlers.get(kind)
            if fn is None:
                raise UserError("未知的处理方式。")
        job=Job(kind,key)
        self.jobs[job.id]=job
        return dict(job=job.start(fn))

    def item(self,key):
        item=self.items.get(key)
        if item is None:
            raise UserError("此素材已关闭，请重新导入。")
        return item

    def forget(self,key):
        item=self.items.pop(key,None)
        if not item:
            return
        active=[]
        for k,j in list(self.jobs.items()):
            if j.media_id==key:
                if j.status=="running":
                    j.cancel()
                    active.append(j)
                self.jobs.pop(k,None)
        def erase():
            for j in active:
                j.thread.join(5)
            for delay in (.1,.3,1,2,4):
                time.sleep(delay)
                shutil.rmtree(item.folder,ignore_errors=True)
                if not item.folder.exists():
                    break
        threading.Thread(target=erase,daemon=True).start()

    def finish(self):
        self.closing.set()
        for j in list(self.jobs.values()):
            if j.status=="running":
                j.cancel()
        for j in list(self.jobs.values()):
            if hasattr(j,"thread"):
                j.thread.join(.8)


class Http(ThreadingHTTPServer):
    daemon_threads=True
    request_queue_size=30
    allow_reuse_address=False

    def handle_error(self, request, client_address):
        # Avoid logging API input, content and file paths.
        if os.environ.get("SHENGJING_DEV")=="1":
            import traceback
            traceback.print_exc()


class Handler(BaseHTTPRequestHandler):
    protocol_version="HTTP/1.1"
    server_version="ShengJing"
    sys_version=""
    timeout=100

    @property
    def session(self):
        return self.server.session

    def log_message(self,*args):
        pass

    def headers_out(self,code,size,mime,extra=None):
        self.send_response(code)
        self.send_header("Content-Type",mime)
        self.send_header("Content-Length",str(size))
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("Referrer-Policy","no-referrer")
        self.send_header("Cache-Control","private, no-store")
        self.send_header("Cross-Origin-Resource-Policy","same-origin")
        self.send_header("X-Frame-Options","DENY")
        self.send_header("Permissions-Policy","camera=(), microphone=(self), geolocation=(), display-capture=()")
        self.send_header("Content-Security-Policy","default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; "
                          "worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; "
                          "media-src 'self' blob:; connect-src 'self' blob:; font-src 'self'; base-uri 'none'; "
                          "frame-ancestors 'none'; form-action 'none'; object-src 'none'")
        if extra:
            for k,v in extra.items():
                self.send_header(k,v)
        self.end_headers()

    def binary(self,content,typ,code=200,extra=None):
        self.headers_out(code,len(content),typ,extra)
        if self.command!="HEAD":
            self.wfile.write(content)

    def json(self,result,code=200):
        self.binary(json.dumps(result,ensure_ascii=False,separators=(",",":")).encode("utf8"),
                    "application/json; charset=utf-8",code)

    def send_path(self,path,download=None):
        path=Path(path)
        if not path.is_file():
            return self.json({"error":"找不到文件。"},404)
        length=path.stat().st_size
        mime=MIMES.get(path.suffix.lower(),"application/octet-stream")
        h={"Accept-Ranges":"bytes"}
        if download:
            h["Content-Disposition"]="attachment; filename*=UTF-8''"+urllib.parse.quote(safe_name(download))
        start,end=0,length-1
        code=200
        if self.headers.get("Range"):
            match=re.fullmatch(r"bytes=(\d*)-(\d*)",self.headers["Range"].strip())
            if match and any(match.groups()):
                code=206
                if match[1]:
                    start=int(match[1])
                    end=min(end,int(match[2])) if match[2] else end
                else:
                    start=max(0,length-int(match[2]))
            if code!=206 or start>end or start>=length:
                return self.headers_out(416,0,mime,{"Content-Range":f"bytes */{length}"})
            h["Content-Range"]=f"bytes {start}-{end}/{length}"
        remaining=max(0,end-start+1)
        with path.open("rb") as f:
            self.headers_out(code,remaining,mime,h)
            if self.command=="HEAD":
                return
            f.seek(start)
            while remaining:
                part=f.read(min(262144,remaining))
                if not part:
                    break
                self.wfile.write(part)
                remaining-=len(part)

    def dispatch(self):
        if self.headers.get("Host")!=self.server.host:
            self.close_connection=True
            return self.json({"error":"拒绝访问。"},403)
        u=urllib.parse.urlsplit(self.path)
        prefix="/"+self.session.token+"/"
        if not u.path.startswith(prefix):
            self.close_connection=True
            return self.json({"error":"此会话不存在。"},404)
        path=urllib.parse.unquote(u.path[len(prefix):])
        q={k:v[-1] for k,v in urllib.parse.parse_qs(u.query).items()}
        if self.command=="POST":
            if (self.headers.get("Origin","http://"+self.server.host)!="http://"+self.server.host
                or self.headers.get("X-ShengJing")!="1" or self.headers.get("Transfer-Encoding")):
                self.close_connection=True
                return self.json({"error":"请求来源不受信任。"},403)
            self.session.alive()
            length=int(self.headers.get("Content-Length","0"))
            if path=="api/upload":
                return self.upload(q,length)
            if not 0<=length<=16*1024*1024:
                self.close_connection=True
                return self.json({"error":"请求过大，请缩短选区。"},413)
            data=json.loads(self.rfile.read(length)) if length else {}
            if not isinstance(data,dict):
                raise UserError("请求格式错误。")
            if path.startswith("api/start/"):
                return self.json(self.session.start(path.split("/")[-1],data))
            if path=="api/cancel":
                j=self.session.jobs.get(data.get("job"))
                if j:
                    j.cancel()
                return self.json({"ok":True})
            if path=="api/close":
                self.session.forget(data.get("id"))
                return self.json({"ok":True})
            if path=="api/heartbeat":
                return self.json({"ok":True})
            return self.json({"error":"未知操作。"},404)
        self.session.alive()
        if path=="api/info":
            return self.json(dict(version=VERSION,codex=bool(codex_link.programs()),
                offline=speech.available(),native=self.session.native,ffmpeg=bool(media.FFMPEG),research=research.ready(),
                openaiEnv=bool(os.getenv("OPENAI_API_KEY")),defaultModel=providers.DEFAULT_MODEL,
                defaultStt=providers.DEFAULT_STT,extensions=sorted(media.EXTS)))
        if path.startswith("api/job/"):
            j=self.session.jobs.get(path.split("/")[-1])
            return self.json(j.public()) if j else self.json({"error":"这一任务已结束或素材已关闭。"},404)
        if path.startswith("media/"):
            _,key,file=path.split("/")
            item=self.session.item(key)
            p=item.files.get(file)
            if not p:
                raise UserError("请先生成该文件。")
            return self.send_path(p,q.get("name"))
        if path.startswith("frame/"):
            key=path.split("/")[-1]
            item=self.session.item(key)
            small=q.get("s")=="1"
            data=media.frame(item,q.get("t",0),small)
            attr=None
            if q.get("name"):
                attr={"Content-Disposition":"attachment; filename*=UTF-8''"+urllib.parse.quote(safe_name(q["name"]))}
            return self.binary(data,"image/jpeg" if small else "image/png",extra=attr)
        if path=="lib/face_landmarker.task":
            return self.send_path(ASSETS/"face_landmarker.task")
        if path=="help/quick.mp4":
            return self.send_path(ROOT/path)
        if path.startswith("licenses/") and re.fullmatch(r"licenses/[\w.-]+\.txt",path):
            return self.send_path(ROOT/path)
        if "\x00" in path or "\\" in path or ":" in path:
            return self.json({},404)
        asset=(WEB/(path or "index.html")).resolve()
        if asset.is_relative_to(WEB) and asset.suffix.lower() in MIMES:
            return self.send_path(asset)
        self.json({},404)

    def upload(self,q,length):
        name=safe_name(q.get("name",""))
        ext=Path(name).suffix.lower()
        if not 0<length or ext.lstrip(".") not in media.EXTS:
            self.close_connection=True
            raise UserError("请选择非空的视频或录音文件。")
        media.check_space(self.session.temp,length)
        key=uid()
        folder=self.session.temp/key
        folder.mkdir()
        dst=folder/("source"+ext)
        try:
            with dst.open("xb") as f:
                while length:
                    buf=self.rfile.read(min(length,1024*512))
                    if not buf:
                        raise UserError("导入中断，请重新选择文件。")
                    f.write(buf)
                    length-=len(buf)
            self.session.pending[key]=(dst,name,folder)
            self.json(dict(token=key))
        except Exception:
            shutil.rmtree(folder,ignore_errors=True)
            raise

    def handle_safe(self):
        try:
            self.dispatch()
        except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError,TimeoutError):
            self.close_connection=True
        except UserError as e:
            self.close_connection=True
            self.json({"error":str(e)},400)
        except (TypeError,ValueError,KeyError,OverflowError):
            self.close_connection=True
            self.json({"error":"输入格式无效。"},400)
        except Exception:
            self.close_connection=True
            self.json({"error":"无法读取文件，请检查路径、权限和磁盘空间。"},500)

    do_GET=do_HEAD=do_POST=handle_safe


def native_commands(state):
    try:
        for line in sys.stdin.buffer:
            if line.strip()==b"quit":
                break
            if line.startswith(b"open "):
                try:
                    path=base64.b64decode(line[5:].strip(),validate=True).decode("utf8")
                    announce(state.register(path))
                except (ValueError,OSError,UserError):
                    announce({"error":"无法打开该文件，请重新选择视频或录音。"})
    finally:
        state.closing.set()


def serve():
    parser=argparse.ArgumentParser(description="声镜 · 语音与口型工作台")
    parser.add_argument("--headless",action="store_true")
    parser.add_argument("--native",action="store_true")
    args=parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="ShengJing-",ignore_cleanup_errors=True) as temp:
        session=Session(temp,args.native)
        with Http(("127.0.0.1",0),Handler) as server:
            server.session=session
            server.host=f"127.0.0.1:{server.server_port}"
            url="http://"+server.host+"/"+session.token+"/"
            server.timeout=.38
            if args.native:
                announce({"url":url})
                threading.Thread(target=native_commands,args=(session,),daemon=True).start()
            else:
                print(url,flush=True)
                if not args.headless:
                    webbrowser.open(url)
            try:
                while not session.closing.is_set():
                    server.handle_request()
                    if not args.headless and not args.native and time.monotonic()-session.touched>180:
                        if not any(j.status=="running" for j in list(session.jobs.values())):
                            break
            except KeyboardInterrupt:
                pass
            finally:
                session.finish()


if __name__=="__main__":
    serve()
