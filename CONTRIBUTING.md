# 参与开发

建议用自带的公开口播复现问题。在 [Issues](https://github.com/2897526102/ShengJing/issues) 写明系统与架构、声镜版本、重现步骤、预期和实际行为。提交报告前请去掉个人路径、访问令牌和会话网址。涉及敏感内容时参阅 [SECURITY.md](SECURITY.md)。

## 目录

| 路径 | 用途 |
| --- | --- |
| `app/studio.py` | 本机 HTTP 服务、任务和临时会话 |
| `app/core/` | FFmpeg 处理、转写、视觉模型、Codex 探测和 API 适配 |
| `app/web/` | 原生 JavaScript 模块、时间轴、字幕、录音、界面和导出 |
| `app/native/` | Windows C# / WebView2 桌面窗口 |
| `app/assets/`、`app/help/` | 获授权的演示素材和操作图解 |
| `scripts/` | 安装清单、缓存、完整性校验和 Windows 编译 |
| `tests/` | 不消耗 API 额度的本地测试 |

## 从源码运行

```sh
git clone https://github.com/2897526102/ShengJing.git
cd ShengJing
```

**Windows x64**　在 PowerShell 运行。嵌入式 Python、运行库、FFmpeg、WebView2 SDK 和模型安装到项目目录中，脚本不改系统 PATH。

```powershell
.\Start.cmd --setup-only
.\app\runtime\python.exe -B -X utf8 -m unittest discover -s tests -v
.\Start.cmd --offline
```

原生窗口依赖系统中的 .NET Framework 4.x 编译器和 WebView2 Runtime。可加 `--browser` 跳过桌面构建。编译完成后可以运行下面的自检，返回码 0 表示通过。

```powershell
$p = Start-Process -FilePath .\ShengJing.exe -ArgumentList '--self-test' -WindowStyle Hidden -Wait -PassThru
$p.ExitCode
```

**macOS / Linux**　使用 `sh start.command`。启动器支持 x86_64 和 arm64/aarch64，Linux 建议 glibc 2.28+。需 curl 或 wget、shasum 或 sha256sum、unzip 或 python3。安装在 `app/.engine`，不修改全局 Python。

也可用已有的 CPython 3.12 手动创建环境。

```sh
python3.12 -m venv .venv
. .venv/bin/activate
python -m pip install --only-binary=:all: -r app/requirements.txt
python scripts/prepare.py
python -B -m unittest discover -s tests -v
python app/studio.py
```

系统里已有 FFmpeg 时优先使用该程序。也可设置 `SHENGJING_FFMPEG` 指向支持 `arnndn`、H.264 和 AAC 的版本。Windows 启动器优先使用 `app/bin/ffmpeg.exe`。

## 测试和提交

有 Python 3.12+ 即可执行基础测试，无需下载模型。测试不访问 API，不读取个人 Codex 登录文件。

```sh
python -B -m unittest discover -s tests -v
```

修改界面或媒体代码时，请用内置示例检查播放、口部追踪、逐句循环、音轨切换和字幕导出。涉及多模态请求的修改请先用模拟服务验证发送范围和取消流程。

- 运行 `git diff --check` 并检查即将提交的文件。请勿附带录音、私人截图、密钥、模型文件、运行环境或构建产物。
- 修改下载源时同步更新 `scripts/dependencies.json` 和许可说明。清单按长度和 SHA-256 校验，压缩包只解出所需组件。
- 安装中断后可以重试。Windows 可把清单中的原版文件按 `file` 字段保存至 `.downloads`，再运行 `.\Start.cmd --offline --setup-only`。
- 下载缓存与模型目录不参与发布。分享包从已提交的版本创建，例如 `git archive --format=zip --prefix=ShengJing-1.1.0/ -o ShengJing-1.1.0.zip v1.1.0`。
