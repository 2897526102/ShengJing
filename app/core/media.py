"""File-only media pipeline. Never execute user-supplied filters or commands."""
from __future__ import annotations
import array
import bisect
import hashlib
import math
import os
import re
import shutil
import statistics
import threading
import time
from pathlib import Path
from .jobs import Job, UserError, ASSETS, BIN, WIN

FFMPEG = (BIN / "ffmpeg.exe") if WIN and (BIN / "ffmpeg.exe").exists() else (os.environ.get("SHENGJING_FFMPEG") or shutil.which("ffmpeg"))
if not FFMPEG:
    try:
        import imageio_ffmpeg
        FFMPEG=imageio_ffmpeg.get_ffmpeg_exe()
    except (ImportError,RuntimeError,OSError):
        pass
EXTS = set("mp4 mov m4v mpg mpeg mkv avi webm 3gp ts mts m2ts wmv flv mp3 wav wave ogg opus flac aac m4a wma amr caf aif aiff weba mka oga m4b mpga".split())
FORMAT_WHITELIST = ("mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegvideo,mpegts,"
                    "asf,flv,mp3,wav,ogg,flac,aac,amr,caf,aiff,ac3,eac3,w64,mpc,opus")
THREADS = str(max(1, min(6, (os.cpu_count() or 4) // 2)))
DEMO = ASSETS / "demo.mp4"
frame_slots = threading.BoundedSemaphore(3)


def ff():
    if not FFMPEG:
        raise UserError("找不到 FFmpeg，请重新运行启动脚本安装依赖。")
    return [FFMPEG, "-hide_banner", "-nostdin", "-y", "-threads", THREADS,
            "-filter_threads", "2", "-loglevel", "error"]


def source(path, start=None):
    a = ["-protocol_whitelist", "file,pipe", "-format_whitelist", FORMAT_WHITELIST]
    if start is not None:
        a += ["-ss", f"{max(0,start):.6f}"]
    return a + ["-i", path]


def check_space(folder, count):
    if count + 60_000_000 > shutil.disk_usage(folder).free:
        raise UserError("临时目录的可用空间不足。请选择较短的素材，或先释放磁盘空间。")


def bounded(n, low, high):
    try:
        v = float(n)
        if math.isfinite(v):
            return max(low, min(high, v))
    except (ValueError, TypeError, OverflowError):
        pass
    raise UserError("时间或数值无效。")


def time_pair(data, duration):
    start = bounded(data.get("start", 0), 0, duration)
    end = bounded(data.get("end", duration), 0, duration)
    if end - start < 0.03:
        raise UserError("请先选取一个有效的时间范围。")
    return start, end


def run_ff(job, args, duration, left=0, right=.97, label="正在处理", **kw):
    def line(s):
        if s.startswith("out_time_us="):
            try:
                part = min(1, max(0, int(s[12:]) / 1000000 / max(duration, .01)))
                job.progress(left+(right-left)*part, label)
            except ValueError:
                pass
    job.progress(left, label)
    job.run(ff()+["-nostats", "-progress", "pipe:2"]+args, cwd=ASSETS, line_cb=line,
            timeout=max(180, duration*6), **kw)


def probe(job, path):
    _, log, _ = job.run(ff()+["-loglevel", "info"]+source(path), allow_fail=True, timeout=40)
    # Only use stream headers emitted by the demuxer. Ignore cover art carried in MP3/M4A files.
    lines = [s.strip() for s in log.splitlines() if re.match(r"^\s*Stream #0:\d+", s)]
    v = next((s for s in lines if "Video: " in s and "attached pic" not in s.lower()), "")
    a = next((s for s in lines if "Audio: " in s), "")
    duration = re.search(r"Duration:\s*(\d+):(\d+):([\d.]+)", log)
    if not v and not a:
        raise UserError("没有读到可用的画面或声音。请检查文件是否完整、未加密。")
    seconds = 0
    if duration:
        h,m,s = duration.groups()
        seconds = int(h)*3600 + int(m)*60 + float(s)
    if not seconds:
        # Some MediaRecorder / WebM inputs carry no segment duration.
        _, report, _ = job.run(ff()+source(path)+["-c", "copy", "-progress", "pipe:2",
                                    "-f", "null", "-"], timeout=100, allow_fail=True)
        ts = re.findall(r"out_time_us=(\d+)", report)
        seconds = int(ts[-1])/1e6 if ts else 0
    if not (.03 < seconds < 86400*7):
        raise UserError("无法读取有效时长，请尝试导入 MP4、WAV 或 M4A。")
    dims = re.search(r"(?<!\w)(\d{2,5})x(\d{2,5})(?!\d)", v)
    w,h = (int(dims[1]),int(dims[2])) if dims else (0,0)
    rot = re.search(r"rotation of (-?[\d.]+)", log)
    if rot and round(abs(float(rot[1]))) % 180 == 90:
        w,h = h,w
    fps = re.search(r"([\d.]+) fps", v)
    sr = re.search(r"(\d+) Hz", a)
    return dict(duration=round(seconds, 5), video=bool(v), audio=bool(a),
                width=w, height=h, fps=round(float(fps[1]),5) if fps else 25,
                hz=int(sr[1]) if sr else 0,
                vcodec=v.split("Video: ")[1].split()[0].rstrip(",") if v else "",
                acodec=a.split("Audio: ")[1].split()[0].rstrip(",") if a else "",
                pix420="yuv420p" in v and "yuv420p10" not in v)


def preview_ok(path, m):
    suffix = path.suffix.lower()
    if m["video"]:
        return (suffix in (".mp4",".m4v",".mov") and m["vcodec"] == "h264" and m["pix420"]
                and m["acodec"] in ("","aac","mp3")) or (
                suffix == ".webm" and m["vcodec"] in ("vp8","vp9") and m["acodec"] in ("","opus","vorbis"))
    return (suffix in (".m4a",".mp4") and m["acodec"] == "aac" or
            suffix == ".mp3" and m["acodec"] == "mp3" or
            suffix in (".wav",".wave") and m["acodec"] in ("pcm_s16le","pcm_u8","pcm_s24le") or
            suffix in (".ogg",".opus",".flac",".webm") and m["acodec"] in ("flac","vorbis","opus"))


def encoder():
    return ["-vf","scale=trunc(iw/2)*2:trunc(ih/2)*2","-c:v","libx264","-threads",THREADS,
            "-fps_mode","vfr","-pix_fmt","yuv420p","-crf","18","-preset","veryfast"]


def preview(job, item, force=False):
    p, meta = item.original, item.info
    if not force and preview_ok(p, meta):
        item.files["play"] = p
        return
    name = "preview.mp4" if meta["video"] else "preview.m4a"
    dst = item.folder / name
    check_space(item.folder, meta["duration"] * (250000 if meta["video"] else 20000))
    args = source(p)
    if meta["video"]:
        args += ["-map","0:V:0"] + encoder()
    if meta["audio"]:
        args += ["-map", "0:a:0", "-c:a","aac","-b:a","160k","-ac","2"]
    args += ["-map_metadata","-1","-movflags","+faststart",dst]
    run_ff(job, args, meta["duration"], .06, .99,"正在生成兼容预览",failure="预览转换失败，建议先检查文件或换用标准 MP4 / WAV。")
    item.files["play"] = dst


class Material:
    def __init__(self, uid, path, name, folder, demo=False):
        self.uid, self.original, self.name, self.folder = uid, path, name, folder
        self.demo = demo
        self.files, self.info = {}, {}
        self.cache_lock = threading.Lock()
        self.pts = None
        self.signature = None

    def open(self, job):
        job.progress(.03,"读取媒体信息")
        if not self.original.is_file() or self.original.suffix.lower().lstrip(".") not in EXTS:
            raise UserError("请选择受支持的视频或录音文件。")
        self.info = probe(job, self.original)
        self.signature = self.source_signature()
        if self.demo:
            self.pts = [round(i/25,6) for i in range(round(self.info["duration"]*25))]
        preview(job,self)
        return self.summary()

    def summary(self):
        return dict(**self.info, id=self.uid, name=self.name, demo=self.demo, size=self.original.stat().st_size,signature=self.signature,
                    converted=self.files["play"] != self.original)

    def source_signature(self):
        # Short media fingerprint solely to avoid restoring notes to a different
        # file with the same size and duration. Not used for authentication.
        size=self.original.stat().st_size
        h=hashlib.sha256(size.to_bytes(8,"little"))
        with self.original.open("rb") as f:
            for pos in sorted({0,max(0,size//2-65536),max(0,size-131072)}):
                f.seek(pos)
                h.update(f.read(131072))
        return h.hexdigest()

    def audio_path(self, level):
        if not self.info["audio"]:
            raise UserError("这段素材没有音轨。")
        if level in ("original",None,"",0):
            return self.original
        p = self.files.get("sound"+str(level))
        if not p or not p.exists():
            raise UserError("请先生成所需的增强音轨。")
        return p


def frame_time(item,when):
    m=item.info
    t=bounded(when,0,m["duration"])
    pts=item.pts
    if pts:
        return pts[max(0,bisect.bisect_right(pts,t+.000015)-1)]
    fps=m["fps"] or 25
    return max(0,math.floor(min(t,m["duration"]-.002)*fps+.0001)/fps)


def frame(item, when, small=False):
    if not item.info["video"]:
        raise UserError("录音没有视频帧。")
    t=frame_time(item,when)
    size = ["-vf","scale=320:208:force_original_aspect_ratio=decrease"] if small else []
    codec = ["-vcodec","mjpeg","-q:v","3"] if small else ["-vcodec","png"]
    with frame_slots:
        for off in (.00008, .12, .6):
            args = ff()+source(item.original,max(0,t-off))+["-map","0:V:0","-frames:v","1","-an"]+size+codec+["-f","image2pipe","-"]
            data,_,_ = Job().run(args, timeout=24,allow_fail=True)
            if data:
                return data
    raise UserError("这一帧无法解码，请略微移动播放头。")


def waveform(job, item):
    """RMS and quiet intervals from the actual audio stream. Bounded memory for long imports."""
    path = item.folder / ("levels-"+job.id+".bin")
    d = item.info["duration"]
    rate = 6000 if d < 1800 else 2400
    check_space(item.folder, d*rate*2)
    try:
        args = source(item.original)+["-map","0:a:0","-vn","-ac","1","-ar",str(rate),"-f","s16le",path]
        run_ff(job, args, d, 0,.33, "读取声音波形")
        samples = path.stat().st_size//2
        step = max(rate//50, math.ceil(samples/72000))
        window = step/rate
        levels = []
        with path.open("rb") as data:
            while raw := data.read(step*2):
                nums = array.array("h")
                nums.frombytes(raw)
                mag = math.sqrt(sum(v*v for v in nums)/max(len(nums),1))/32768
                levels.append(mag)
                if len(levels)%1000==0:
                    job.progress(.33+.5*len(levels)*step/max(1,samples),"测量声音起伏")
        if not levels:
            return dict(bars=[],pauses=[],noise=None)
        ordered=sorted(levels)
        floor=ordered[int(len(ordered)*.13)]
        ref=max(.0001,ordered[int(len(ordered)*.98)])
        threshold = max(.0007, min(.019, ref*.15, max(floor*2.2,ref*.045)))
        pause = []
        start = None
        for i,v in enumerate(levels+[1]):
            if v <= threshold:
                if start is None:
                    start=i
            elif start is not None:
                if (i-start)*window >= .55 and start>0 and i<len(levels):
                    pause.append([round(start*window,3),round(min(d,i*window),3)])
                start=None
        block = max(1, math.ceil(len(levels)/3800))
        bars = [round(min(1,(max(levels[k:k+block])/ref)**.62),3) for k in range(0,len(levels),block)]
        return dict(bars=bars, pauses=sorted(sorted(pause,key=lambda x:x[0]-x[1])[:160]),
                    noise=round(20*math.log10(max(floor, .000001)),1))
    finally:
        path.unlink(missing_ok=True)


def keyframes(job, item):
    """Find local maxima in inter-frame differences and spatial detail, with temporal separation."""
    d = item.info["duration"]
    path = item.folder / ("motion-"+job.id+".bin")
    hz = min(max(4,12/max(d,.1)), 10, max(.01, 4500/d))
    width,height=80,46
    stride=width*height
    try:
        # Read the timestamps of decoded pictures before sampling the visual
        # differences. A phone recording may have a different duration per frame.
        pts=[]
        unit=0.
        track=d*max(1,item.info["fps"])<=600000
        label="定位原始画面与关键帧"
        def inspect(line):
            nonlocal unit,track
            if line.startswith("out_time_us="):
                try:
                    job.progress(.78*min(1,max(0,int(line[12:])/1e6/d)),label)
                except ValueError:
                    pass
            elif track and "Parsed_showinfo" in line:
                if "config in time_base:" in line:
                    m=re.search(r"time_base: (\d+)/(\d+)",line)
                    if m and int(m[2]):
                        unit=int(m[1])/int(m[2])
                elif " pts:" in line and unit:
                    m=re.search(r"\bpts:\s*(-?\d+)",line)
                    if m:
                        t=round(int(m[1])*unit,6)
                        if t>=0 and (not pts or t>pts[-1]):
                            pts.append(t)
                        if len(pts)>600000:
                            track=False
                            pts.clear()
        prefix="showinfo=checksum=0," if track else ""
        args = source(item.original)+["-map","0:V:0","-vf",prefix+f"fps={hz:.8f}:round=up,scale={width}:{height}:flags=area,format=gray",
                                     "-an","-f","rawvideo",path]
        job.progress(0,label)
        job.run(ff()+["-nostats","-loglevel","info" if track else "error","-progress","pipe:2"]+args,
                cwd=ASSETS,line_cb=inspect,timeout=max(180,d*6))
        item.pts=pts or None
        timeline={}
        if pts:
            # Delta-coded microseconds preserve fractional and variable rates.
            timeline={"ptsUs":[int(round(pts[0]*1e6))]+[int(round((b-a)*1e6)) for a,b in zip(pts,pts[1:])]}
        prev=None
        stats=[]
        with path.open("rb") as data:
            while len(buf:=data.read(stride))==stride:
                if len(stats)%100==0:
                    job.check()
                detail = sum(abs(buf[i]-buf[i-1]) for i in range(1,stride,4) if i%width)/stride*4
                diff = 0 if prev is None else sum(abs(buf[i]-prev[i]) for i in range(0,stride,4))/stride*4
                luminance = sum(buf[::8])/(stride//8)
                stats.append((diff,detail,luminance))
                prev=buf
        if not stats:
            return dict(frames=[dict(time=0,kind="首帧")],motion=[],**timeline)
        motion=[s[0] for s in stats]
        detail=[s[1] for s in stats]
        ref=max(.01,sorted(motion)[int(.94*len(motion))])
        ref2=max(.01,statistics.median(detail))
        target=min(12,max(3,round(d/3.5)),len(stats))
        span=len(stats)/target
        picks=[]
        for j in range(target):
            def score(i):
                diff,sharp,light = stats[i]
                change=max(diff,motion[i-1] if i else 0)
                centering=abs((i+.5)/span-(j+.5))
                penalty=1.6 if light<12 or light>248 else 0
                if picks and i-picks[-1]<span*.56:
                    penalty+=4
                return min(3,change/ref)*.6+min(3,sharp/ref2)*1.05-centering*.68-penalty
            a=int(j*span)
            b=max(a+1,min(len(stats),int((j+1)*span)))
            picks.append(max(range(a,b),key=score))
        frames=[dict(time=frame_time(item,min(max(0,d-.001),i/hz)),
                     kind="转场" if motion[i]>max(ref*1.6,22) else "画面变化") for i in picks]
        return dict(frames=frames,motion=[round(min(1,x/ref),3) for x in motion],**timeline)
    finally:
        path.unlink(missing_ok=True)


def input_gain(job,item):
    """Measure the original mono signal before denoising so that faint speech survives the gate."""
    if hasattr(item,"boost_db"):
        return item.boost_db
    job.progress(.025,"正在测量原声音量")
    _,log,_=job.run(ff()+["-loglevel","info","-nostats"]+source(item.original)+[
        "-vn","-map","0:a:0","-af","aresample=48000,aformat=channel_layouts=mono,volumedetect",
        "-f","null","-"],timeout=max(90,item.info["duration"]*.5),allow_fail=True)
    avg=re.search(r"mean_volume:\s*(-?[\d.]+) dB",log)
    peak=re.search(r"max_volume:\s*(-?[\d.]+) dB",log)
    counts=re.findall(r"n_samples:\s*(\d+)",log)
    item.sample_count=max([int(k) for k in counts]+[0]) or round(item.info["duration"]*48000)
    gain=0.
    if avg and peak:
        a,p=float(avg[1]),float(peak[1])
        if p > -81 and a < -26:
            gain=max(0.,min(34.,-23-a,-2-p))
    item.boost_db=round(gain,2)
    return item.boost_db


def enhancement_filter(level,boost_db=0,samples=None):
    """RNNoise plus voice-band equalisation, gentle dynamics and true output limiting."""
    presets = {
        "light": (.40, 66, 1.8, 1.45, 1.35),
        "normal": (.78, 83, 3.1, 2.0, 1.7),
        "strong": (.97, 102, 3.7, 2.6, 2.1)
    }
    if level not in presets:
        raise UserError("请选择一种人声增强强度。")
    mix, cutoff, boost, ratio, gain = presets[level]
    neural=(ASSETS/"voice.rnnn").is_file()
    # Measured 48 kHz group delays for this FFmpeg build. Add context at the end,
    # then trim the delayed prefix, keeping the enhanced WAV and original picture in sync.
    delay=(480 if neural else 1200)+(1200 if level=="strong" else 0)
    seq = ["aresample=48000","aformat=channel_layouts=mono",f"apad=pad_len={19200 if samples else delay}",
           f"volume={boost_db:.2f}dB",f"highpass=f={cutoff}"]
    if neural:
        seq.append(f"arnndn=m=voice.rnnn:mix={mix}")
    else:
        seq.append(f"afftdn=nr={int(mix*18)}:nf=-36:tn=1")
    if level=="strong":
        seq.append("afftdn=nr=6:nf=-43:tn=1:gs=4")
    seq += ["equalizer=f=330:t=q:w=1.35:g=-1.2", f"equalizer=f=2650:t=q:w=1.1:g={boost}",
            f"acompressor=threshold=0.075:ratio={ratio}:attack=7:release=165:makeup={gain}:knee=3",
            "dynaudnorm=f=200:g=13:p=0.90:m=2.7:r=0.105:b=0:t=0.012",
            "alimiter=limit=0.94:attack=5:release=55:level=false:latency=true",
            f"atrim=start_sample={delay}"+(f":end_sample={delay+samples}" if samples else ""),"asetpts=PTS-STARTPTS"]
    return ",".join(seq)


def enhance(job, item, level):
    path = item.audio_path(None)
    filters=enhancement_filter(level,input_gain(job,item),item.sample_count)
    key="sound"+level
    if key not in item.files:
        d=item.info["duration"]
        check_space(item.folder, d*96000+120000)
        dst = item.folder / ("enhance-"+job.id+".wav")
        try:
            args=source(path)+["-map","0:a:0","-vn","-af",filters,"-ar","48000","-ac","1",
                      "-c:a","pcm_s16le","-rf64","auto","-map_metadata","-1",dst]
            began=time.monotonic()
            try:
                run_ff(job,args,d,.09,.99,"正在分离人声与背景噪声",failure="增强音轨生成失败，请检查源音频是否可以播放。")
            except UserError:
                job.check()
                if time.monotonic()-began>6 or not path.is_file():
                    raise
                # A newly opened Windows file can briefly be busy. Retry once
                # with a separate destination in this item's temporary folder.
                time.sleep(.35)
                job.check()
                previous=dst
                dst=item.folder/("enhance-retry-"+job.id+".wav")
                args[-1]=dst
                run_ff(job,args,d,.09,.99,"重新读取音轨",failure="未能增强声音，请检查原声和临时文件夹的可用空间。")
                if previous.is_file():
                    try:previous.unlink()
                    except OSError:pass
            job.check()
            item.files[key]=dst
        finally:
            if item.files.get(key)!=dst:
                dst.unlink(missing_ok=True)
    return dict(file=key,level=level,boost=item.boost_db)


def wav_chunk(job, path, dst, begin, end):
    job.run(ff()+source(path,begin)+["-t",f"{end-begin:.5f}","-map","0:a:0","-vn","-ar","16000",
                        "-ac","1","-c:a","pcm_s16le","-map_metadata","-1",dst],
            timeout=max(90, end-begin), failure="没有读到这一段的声音，请检查选区。")


def export(job, item, data):
    start,end = time_pair(data,item.info["duration"])
    duration=end-start
    fmt=data.get("format")
    if fmt not in {"mp4","wav","mp3"}:
        raise UserError("无法导出这种格式。")
    if fmt=="mp4" and not item.info["video"]:
        raise UserError("录音请导出为 WAV 或 MP3。")
    key="export"+job.id
    dst=item.folder/(key+"."+fmt)
    level=data.get("level")
    check_space(item.folder,duration*{"mp4":380000,"wav":96000,"mp3":24000}[fmt])
    if fmt=="mp4":
        args=source(item.original,start)
        alt=level not in (None, "", "original") and item.info["audio"]
        if alt:
            args+=source(item.audio_path(level),start)
        args+=["-map","0:V:0"]+encoder()
        if item.info["audio"]:
            args+=["-map","1:a:0" if alt else "0:a:0","-c:a","aac","-b:a","192k"]
        args+=["-movflags","+faststart"]
    else:
        args=source(item.audio_path(level),start)+["-vn","-map","0:a:0"]
        if fmt=="wav":
            args+=["-c:a","pcm_s16le","-ar","48000","-rf64","auto"]
        else:
            args+=["-c:a","libmp3lame","-b:a","192k"]
    try:
        run_ff(job,args+["-map_metadata","-1","-t",f"{duration:.5f}",dst],duration,0,.99,"正在导出所选内容")
        if not dst.exists() or dst.stat().st_size<64:
            raise UserError("选区中没有可以导出的数据。")
        item.files[key]=dst
        return dict(file=key,format=fmt)
    finally:
        if key not in item.files:
            dst.unlink(missing_ok=True)
