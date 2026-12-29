"""Locate the active Codex CLI without reading credentials or modifying its configuration."""
from __future__ import annotations
import functools
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from .jobs import WIN, HIDDEN, ROOT, UserError

# Keep the client login context and proxy settings, not the parent agent's session.
_ALLOW=set(("PATH USERPROFILE HOME USERNAME HOMEDRIVE HOMEPATH SYSTEMROOT WINDIR TEMP TMP TMPDIR "
            "LANG LC_ALL PATHEXT COMSPEC PROGRAMFILES PROGRAMFILES(X86) PROGRAMDATA LOCALAPPDATA "
            "APPDATA HTTP_PROXY HTTPS_PROXY NO_PROXY ALL_PROXY SSL_CERT_FILE SSL_CERT_DIR "
            "CODEX_HOME OPENAI_API_KEY CODEX_API_KEY").split())

def environment():
    return {k:v for k,v in os.environ.items() if k.upper() in _ALLOW}

def _which(name):
    # Never let an executable in the media or working directory shadow the installed CLI.
    for directory in os.get_exec_path():
        folder=Path(directory.strip('"'))
        if not folder.is_absolute() or folder in {ROOT,Path.cwd()}:
            continue
        if WIN and str(folder).startswith("\\\\"):
            continue
        found=shutil.which(str(folder/name))
        if found:
            return Path(found)
    return None

def programs():
    found=[]
    def add(path,script=None):
        if not path or not path.is_absolute():
            return
        try:
            if not path.is_file() or (script is not None and not script.is_file()):
                return
            command=(str(path.resolve()),) if script is None else (str(path.resolve()),str(script.resolve()))
            if command not in found:
                found.append(command)
        except (OSError,RuntimeError):
            pass
    if WIN:
        local=os.getenv("LOCALAPPDATA")
        if local and Path(local).is_absolute():
            folder=Path(local)/"OpenAI"/"Codex"/"bin"
            # The desktop installer may leave an older binary at bin/codex.exe.
            # Versioned folders are keyed by a build hash, NOT a version number.
            try:
                candidates=[p for p in folder.glob("*/codex.exe")
                            if re.fullmatch(r"[a-zA-Z0-9._-]{3,80}",p.parent.name)]
                candidates.sort(key=lambda p:p.stat().st_mtime_ns,reverse=True)
                for path in candidates[:8]:
                    add(path)
            except OSError:
                pass
            add(folder/"codex.exe")
        add(_which("codex.exe"))
        appdata=os.getenv("APPDATA")
        if appdata and Path(appdata).is_absolute():
            script=Path(appdata)/"npm"/"node_modules"/"@openai"/"codex"/"bin"/"codex.js"
            if script.is_file():
                add(_which("node.exe"),script)
    else:
        add(_which("codex"))
        if sys.platform=="darwin":
            for folder in (Path("/Applications"),Path.home()/"Applications"):
                add(folder/"Codex.app"/"Contents"/"Resources"/"codex")
        for folder in (Path("/opt/homebrew/bin"),Path("/usr/local/bin"),Path.home()/".local"/"bin"):
            add(folder/"codex")
    return found

def _key(command):
    return tuple((Path(x).stat().st_mtime_ns,Path(x).stat().st_size) for x in command)

def _probe(command,arguments,timeout=5):
    try:
        p=subprocess.run([*command,*arguments],cwd=ROOT,shell=False,stdin=subprocess.DEVNULL,
                         stdout=subprocess.PIPE,stderr=subprocess.STDOUT,env=environment(),
                         timeout=timeout,creationflags=HIDDEN)
    except subprocess.TimeoutExpired:
        return -2,""
    except OSError:
        return -1,""
    return p.returncode,p.stdout.decode("utf-8","replace")

@functools.lru_cache(maxsize=24)
def _version(command,signature):
    code,s=_probe(command,["--version"],3)
    m=re.search(r"\bcodex(?:-cli)?\s+v?(\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?)",s,re.I)
    if code or not m:
        raise ValueError("version unavailable")
    return m[1][:64]

def _order(version):
    release,_,pre=version.partition("-")
    return (*map(int,release.split(".")),int(not pre),tuple(map(int,re.findall(r"\d+",pre))))

@functools.lru_cache(maxsize=24)
def _flags(command,signature):
    code,s=_probe(command,["exec","--help"])
    if code:
        raise ValueError("help unavailable")
    return frozenset(re.findall(r"--[a-z][a-z0-9-]*",s))

def select():
    paths=programs()
    versions=[]
    for cmd in paths:
        try:
            key=_key(cmd)
            v=_version(cmd,key)
            versions.append((v,cmd,key))
        except (OSError,ValueError):
            continue
    for v,cmd,key in sorted(versions,key=lambda q:_order(q[0]),reverse=True):
        try:
            flags=_flags(cmd,key)
        except ValueError:
            continue
        if {"--ephemeral","--ignore-user-config","--output-last-message","--image"}<=flags:
            return dict(cmd=cmd,flags=flags,version=v,multiple=len(paths)>1)
    if not paths:
        raise UserError("未找到 Codex。请安装并登录 Codex 桌面版或 CLI，再点「重新检测」。")
    if not versions:
        raise UserError("无法运行本机 Codex。请检查安装是否完整，或更新后重新检测。")
    raise UserError("当前 Codex 版本缺少图片或隔离会话功能。请更新 Codex 后重新检测。")

def status():
    try:
        info=select()
    except UserError as exc:
        return dict(state="missing" if not programs() else "incompatible",version="",message=str(exc))
    result=dict(version=info["version"],multiple=info["multiple"])
    # This local-only call prints the credential source. Never return or store its raw output.
    code,s=_probe(info["cmd"],["login","status"],7)
    msg=s.lower()
    if code==0:
        auth="ChatGPT" if "chatgpt" in msg else "API 密钥" if "api key" in msg else "Codex"
        return dict(result,state="signed_in",auth=auth,message=f"{auth} 已登录")
    if "not logged in" in msg or "not signed in" in msg or "login required" in msg:
        return dict(result,state="signed_out",message="未登录。请在 Codex 桌面版登录，或在终端运行 codex login，再点「重新检测」。")
    if "config.toml" in msg or "loading configuration" in msg:
        return dict(result,state="unknown",message="当前版本无法读取 Codex 配置。可先尝试隔离连接，或更新 Codex。")
    return dict(result,state="unknown",message="暂时无法确认登录状态。请点「连接并验证」实测。")

def failure(stderr):
    # Parse only diagnostic lines, never echoed prompts or arbitrary media text.
    lines=[line.lower() for line in stderr.splitlines() if re.search(
        r"error|failed|unauthorized|not logged|sign in|login required|rate limit|usage limit|unsupported|timed out|rejected|not supported|quota|forbidden|unknown variant|not found|invalid_request",line,re.I)]
    low="\n".join(lines[-12:])
    if "config.toml" in low or "unknown variant" in low or "unexpected argument" in low:
        return "Codex 版本与当前配置不兼容。请更新 Codex，再点「重新检测」。"
    if re.search(r"\b429\b|rate.limit|usage.limit|quota.exceeded|out of credits|limit.reached",low):
        return "Codex 当前有用量或频率限制，请稍后再试。"
    if re.search(r"certificate|tls |ssl |proxy|dns |connection (?:refused|reset|timed out)|failed to connect|error sending request|network is unreachable|timed out|stream disconnected",low):
        return "无法连接 Codex 服务。请检查网络或代理，确认 Codex 桌面版能正常对话后重试。"
    if "model" in low and re.search(r"not supported|not exist|not found|unsupported|no access|not available",low):
        return "账号无法使用所选模型。请清空自定义模型名，使用默认模型重试。"
    if re.search(r"\b401\b|not logged in|please sign in|login required|unauthorized|authentication failed|refresh_token",low):
        return "Codex 服务未接受当前登录。请先点「重新检测」，确认 Codex 桌面版能正常对话。"
    if "image" in low and re.search(r"support|invalid|not found|too large",low):
        return "模型没有接收图片。请使用默认模型，或选择支持图片输入的模型。"
    if re.search(r"\b403\b|forbidden",low):
        return "Codex 服务拒绝了本次请求。请检查账号权限和网络。"
    if re.search(r"\b50[0234]\b|server error|overloaded",low):
        return "Codex 服务暂时不可用，请稍后重试。"
    return "Codex 调用未完成。请在「模型设置」中重新检测版本和登录状态，再用默认模型连接。"
