"""Short-lived, cancellable jobs. No media, prompts or tokens are written to a log."""
from __future__ import annotations
import collections
import os
import secrets
import subprocess
import threading
import time
from pathlib import Path

WIN = os.name == "nt"
HIDDEN = 0x08000000 if WIN else 0
ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"
BIN = ROOT / "bin"


class UserError(Exception):
    """A short, safe message suitable for the UI."""


class Cancelled(UserError):
    def __init__(self):
        super().__init__("操作已取消。")


class Job:
    _slots = threading.BoundedSemaphore(3)

    def __init__(self, kind="", media_id=""):
        self.id = secrets.token_hex(12)
        self.kind, self.media_id = kind, media_id
        self.status, self.label, self.value = "running", "正在准备", 0.0
        self.cancelled = threading.Event()
        self.result = self.error = None
        self.updated = time.monotonic()
        self.proc = None
        self.stage = None

    def check(self):
        if self.cancelled.is_set():
            raise Cancelled()

    def progress(self, value, label=None):
        self.check()
        self.value = min(.999, max(0.0, float(value)))
        if label:
            self.label = label
        self.updated = time.monotonic()

    def cancel(self):
        self.cancelled.set()
        p = self.proc
        if p is not None and p.poll() is None:
            try:
                p.kill()
            except OSError:
                pass

    def public(self):
        return dict(status=self.status, label=self.label, progress=round(self.value, 4),
                    result=self.result, error=self.error, stage=self.stage)

    def start(self, fn):
        def driver():
            try:
                with self._slots:
                    self.check()
                    out = fn(self)
                    self.check()
                    self.result, self.value = out, 1.0
                    self.status = "done"
            except Cancelled as e:
                self.error, self.status = str(e), "cancelled"
            except UserError as e:
                self.error, self.status = str(e), "error"
            except Exception as e:
                # No raw response, command line, speech, path or API key in an error shown to the user.
                reason = "请确认空间充足、素材完好，并稍后重试。"
                if isinstance(e, PermissionError):
                    reason = "无法读取文件，请检查访问权限或系统的程序运行限制。"
                if isinstance(e, OSError) and e.errno == 28:
                    reason = "本机临时目录的可用空间不足。"
                if os.getenv("SHENGJING_DEV") == "1":
                    import traceback
                    traceback.print_exc()
                self.error, self.status = f"{reason}（{type(e).__name__}）", "error"
            finally:
                self.updated = time.monotonic()
        self.thread = threading.Thread(target=driver, daemon=True, name="sj-"+self.kind)
        self.thread.start()
        return self.id

    def run(self, args, *, cwd=None, data=None, timeout=3600, env=None,
            stdout_file=None, line_cb=None, allow_fail=False,
            failure="处理失败，请检查素材格式及可用空间。"):
        self.check()
        args = [str(p) for p in args]
        try:
            p = subprocess.Popen(args, cwd=str(cwd or ROOT), shell=False,
                                 stdin=subprocess.PIPE if data is not None else subprocess.DEVNULL,
                                 stdout=stdout_file if stdout_file else subprocess.PIPE, stderr=subprocess.PIPE,
                                 env=env, creationflags=HIDDEN)
        except FileNotFoundError:
            raise UserError("缺少运行组件，请完整解压程序文件夹。") from None
        except OSError:
            raise UserError("无法启动处理组件，请检查系统权限及运行库。") from None
        self.proc = p
        expired = threading.Event()
        def watchdog():
            expired.set()
            try:
                p.kill()
            except OSError:
                pass
        timer = threading.Timer(timeout, watchdog)
        timer.daemon = True
        timer.start()
        try:
            if self.cancelled.is_set():
                self.cancel()
            if line_cb:
                # These commands write to a file. Drain stderr continuously to avoid pipe deadlock.
                history = collections.deque(maxlen=32)
                for raw in iter(p.stderr.readline, b""):
                    history.append(raw)
                    line_cb(raw.decode("utf-8", "replace").strip())
                    self.check()
                p.wait()
                out, err = b"", b"".join(history)
            else:
                out, err = p.communicate(data)
            self.check()
            if expired.is_set():
                raise UserError("处理超时，请缩短所选片段或检查连接。")
            detail = err.decode("utf-8", "replace")
            if p.returncode and not allow_fail:
                if "No space left" in detail:
                    raise UserError("临时磁盘空间不足。请选用较短的素材或释放磁盘空间。")
                if os.getenv("SHENGJING_DEV") == "1" and "codex" not in args[0].lower():
                    import sys
                    print(detail[-1200:], file=sys.stderr)
                raise UserError(failure)
            return out or b"", detail, p.returncode
        finally:
            timer.cancel()
            if p.poll() is None:
                p.kill()
                p.wait()
            for stream in (p.stdout, p.stderr, p.stdin):
                if stream:
                    stream.close()
            self.proc = None
