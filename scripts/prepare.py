"""Install verified app components from upstreams or .downloads. Python 3.12+."""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
from urllib.parse import urlsplit
import urllib.request
import zipfile

BASE = Path(__file__).resolve().parents[1]
APP = BASE / "app"
CACHE = BASE / ".downloads"
PLAN = json.loads((BASE / "scripts" / "dependencies.json").read_bytes())
VC = {"concrt140.dll", "msvcp140.dll", "msvcp140_1.dll", "msvcp140_2.dll",
      "msvcp140_atomic_wait.dll", "vcomp140.dll", "vcruntime140_threads.dll"}
WEBVIEW = ("lib/net462/Microsoft.Web.WebView2.Core.dll",
           "lib/net462/Microsoft.Web.WebView2.WinForms.dll",
           "runtimes/win-x64/native/WebView2Loader.dll")


def matches(path, spec):
    if not path.is_file() or path.stat().st_size != spec["size"]:
        return False
    with path.open("rb") as src:
        return hashlib.file_digest(src, "sha256").hexdigest() == spec["sha256"]


def target(name):
    """Check every destination, including wheel entries and pre-existing symlinks."""
    parts = PurePosixPath(name).parts
    if not parts or ".." in parts or "\\" in name or ":" in name or name.startswith("/"):
        raise ValueError("无效的安装路径")
    path = APP.joinpath(*parts)
    if not path.resolve().is_relative_to(APP.resolve()):
        raise ValueError("安装路径越界")
    return path


@contextmanager
def staging(dest):
    dest.parent.mkdir(exist_ok=True, parents=True)
    with tempfile.NamedTemporaryFile(dir=dest.parent, suffix=".part", delete=False) as fp:
        tmp = Path(fp.name)
    try:
        yield tmp
        tmp.replace(dest)
    finally:
        tmp.unlink(missing_ok=True)


def obtain(spec, offline=False):
    dest = CACHE / spec["file"]
    if matches(dest, spec):
        return dest
    if offline:
        raise RuntimeError("离线缓存缺失或校验失败 .downloads/" + dest.name)
    url = spec["url"]
    if urlsplit(url).scheme != "https":
        raise ValueError("仅支持 HTTPS 下载")
    req = urllib.request.Request(url, headers={"User-Agent": "ShengJing/1.1"})
    for attempt in range(3):
        sys.stdout.write(f"下载 {dest.name}  {spec['size']/1e6:.1f} MB  ·  {urlsplit(url).hostname}\n")
        sys.stdout.flush()
        try:
            with staging(dest) as tmp:
                with urllib.request.urlopen(req, timeout=75) as src, tmp.open("wb") as out:
                    if urlsplit(src.url).scheme != "https":
                        raise ValueError("无效的重定向")
                    total = 0
                    while block := src.read(1024 * 512):
                        total += len(block)
                        if total > spec["size"]:
                            raise ValueError("下载长度超出预期")
                        out.write(block)
                if not matches(tmp, spec):
                    raise ValueError("文件长度或 SHA-256 校验失败")
            return dest
        except (OSError, ValueError) as exc:
            if attempt == 2:
                raise RuntimeError(f"{dest.name} 下载失败 ({exc})。请检查网络后重试。") from exc
            time.sleep(2 ** attempt)


def unpack(src, dest):
    with staging(dest) as tmp, tmp.open("wb") as out:
        shutil.copyfileobj(src, out)


def zip_members(zf, kind):
    if kind == "webview":
        return {k: "native/" + PurePosixPath(k).name for k in WEBVIEW}
    if kind == "ffmpeg":
        item, = [k for k in zf.namelist() if k.startswith("imageio_ffmpeg/binaries/") and k.endswith(".exe")]
        return {item: "bin/ffmpeg.exe"}
    if kind == "vc":
        files = {k: "runtime/" + PurePosixPath(k).name for k in zf.namelist()
                 if k.endswith(tuple("/" + dll for dll in VC))
                 and PurePosixPath(k).parent.as_posix().endswith(".data/data")}
        if len(files) != len(VC):
            raise ValueError("VC 运行库不完整")
        return files
    if kind != "wheel":
        raise ValueError("未知组件")
    return {info.filename: "runtime/" + info.filename for info in zf.infolist()
            if not info.is_dir() and not info.filename.split("/")[0].endswith(".data")}


def install(spec, offline):
    kind = spec["kind"]
    if kind == "file":
        path = target(spec["target"])
        if not matches(path, spec):
            with obtain(spec, offline).open("rb") as src:
                unpack(src, path)
        return

    # Only skip completed archives. A missing member triggers a fresh extraction.
    marker = CACHE / (spec["sha256"] + ".installed-v1")
    if marker.is_file():
        try:
            entries = json.loads(marker.read_bytes())
            if entries and all(target(k).is_file() and target(k).stat().st_size == n
                               for k, n in entries.items()):
                return
        except (OSError, ValueError, AttributeError):
            pass
    archive = obtain(spec, offline)
    if kind in ("pinyin", "vision"):
        files = spec["members"]
        with tarfile.open(archive, "r:gz") as tar:
            for member, name in files.items():
                info = tar.getmember(member)
                if not info.isfile():
                    raise ValueError("只允许提取普通文件")
                with tar.extractfile(info) as src:
                    unpack(src, target(name))
    else:
        with zipfile.ZipFile(archive) as zf:
            files = zip_members(zf, kind)
            for member, name in files.items():
                with zf.open(member) as src:
                    unpack(src, target(name))
    sizes = {k: target(k).stat().st_size for k in files.values()}
    with staging(marker) as tmp:
        tmp.write_text(json.dumps(sizes), encoding="utf-8")


def build_windows():
    native = APP / "native"
    exe = BASE / "ShengJing.exe"
    csc = Path(os.environ["SystemRoot"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    files = [native / k for k in ("Host.cs", "manifest.xml", "app.ico",
                                  "Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll")]
    if exe.exists() and all(p.stat().st_mtime <= exe.stat().st_mtime for p in files):
        return exe
    print("正在编译 Windows 桌面窗口…", flush=True)
    refs = ["System.dll", "System.Core.dll", "System.Drawing.dll", "System.Windows.Forms.dll",
            "System.Web.Extensions.dll", *files[3:]]
    with tempfile.TemporaryDirectory(dir=BASE) as tmp:
        output = Path(tmp) / exe.name
        subprocess.run([csc, "/nologo", "/target:winexe", "/optimize+", "/platform:x64", "/codepage:65001",
                        f"/out:{output}", f"/win32manifest:{files[1]}", f"/win32icon:{files[2]}",
                        *(f"/r:{name}" for name in refs), files[0]], check=True, cwd=BASE)
        output.replace(exe)
    return exe


def main():
    parser = argparse.ArgumentParser(description="声镜 · 下载、校验和安装运行组件")
    parser.add_argument("--windows", action="store_true", help="安装 Windows x64 嵌入式运行库")
    parser.add_argument("--launch", action="store_true", help="准备完成后立即打开")
    parser.add_argument("--setup-only", action="store_true", help="仅安装，不打开")
    parser.add_argument("--browser", action="store_true", help="跳过 Windows 原生窗口，使用浏览器")
    parser.add_argument("--lite", action="store_true", help="跳过本地语音模型下载")
    parser.add_argument("--offline", action="store_true", help="仅使用已有文件和 .downloads 缓存")
    args = parser.parse_args()
    if args.windows and os.name != "nt":
        parser.error("--windows 需要 Windows x64")
    items = list(PLAN["media"])
    if args.windows:
        items += [s for s in PLAN["windows"] if not (args.browser and s["kind"] == "webview")]
    if not args.lite:
        items += PLAN["speech"]
    print("声镜 1.1  ·  正在检查运行组件，首次安装需要联网。", flush=True)
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = [(s, pool.submit(install, s, args.offline)) for s in items]
        for spec, job in futures:
            try:
                job.result()
            except Exception:
                if spec in PLAN["speech"]:
                    print("本地语音模型暂时不可用，可加 --lite 启动其他功能。", file=sys.stderr)
                if spec["kind"] == "webview":
                    print("桌面组件暂时不可用，可加 --browser 切换到浏览器版。", file=sys.stderr)
                raise
    exe = None
    if args.windows and not args.browser:
        try:
            exe = build_windows()
        except (OSError, subprocess.CalledProcessError) as exc:
            print(f"桌面窗口编译失败，改用浏览器。{exc}", file=sys.stderr)
    print("组件准备完成。", flush=True)
    if args.launch and not args.setup_only:
        if exe:
            subprocess.Popen([exe], cwd=BASE, close_fds=True)
        else:
            print("正在打开本机浏览器。请保留此窗口，按 Ctrl+C 退出。", flush=True)
            return subprocess.call([sys.executable, "-B", "-X", "utf8", "-u", "studio.py"], cwd=APP)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, RuntimeError, KeyError, zipfile.BadZipFile, tarfile.TarError) as error:
        sys.exit(f"安装未完成 · {error}")
