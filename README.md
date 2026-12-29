<div align="center">

<img src="app/web/logo.svg" width="76" height="76" alt="声镜">

# 声镜 · ShengJing

**把一段听不清的对话，放回画面里逐句核对。**

[下载 1.1.0 通用启动包](https://github.com/2897526102/ShengJing/releases/download/v1.1.0/ShengJing-1.1.0.zip)　·　[版本与校验值](https://github.com/2897526102/ShengJing/releases/tag/v1.1.0)　·　[39 秒实机演示](app/help/quick.mp4)　·　[English](README.en.md)

</div>

![声镜界面，左侧是视频、口部特写和时间轴，右侧是可编辑的分句字幕](app/help/home.png)

<sub>示例源自 Wikitongues、Ying Li 的 [Ying speaking Henan Chinese](https://commons.wikimedia.org/wiki/File:WIKITONGUES-_Ying_speaking_Henan_Chinese.webm)，经截取、转码、裁剪、自动转写和录屏，按 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) 分享。</sub>

## 第一次使用

下载并**完整解压**到可写目录。无需管理员权限，也不用先配置 API 密钥。解压后的 `guide.html` 可以直接打开，内有分步图解、演示视频和降噪前后试听。

| 系统 | 启动方式 |
| --- | --- |
| Windows 10/11 x64 | 双击 `Start.cmd`。第一次自动准备 Python、FFmpeg 和模型，编译成功后可直接双击 `ShengJing.exe`。 |
| macOS 13+ 或近期 Linux | 在项目目录的终端运行 `sh start.command`。启动器用 uv 创建独立环境，在本机浏览器打开应用。 |

Windows 完整安装首次约下载 **364 MB**，建议至少预留 **2 GB** 和额外的媒体处理空间。安装时从上游获取依赖。下载地址和校验值见 [依赖清单](scripts/dependencies.json)。以后本地转写、降噪、口部追踪和导出均可离线用。Windows x64 已完成实机验证，macOS 和 Linux 的启动脚本尚待对应平台实测。

### 用示例试一次

1. 打开声镜，点右侧第一条字幕。循环播放选区，切换「人声增强」，对比原声与增强声。
2. 暂停视频，放大画面，逐帧查看口部特写。抓取关键帧，写下要复核的位置。
3. 选一段 **0.4–8 秒** 的正面单人口播，打开「读唇」。有几种可能的说法时，在「中文候选比对」里每行写一句，输入 2–12 句。
4. 回听并修订字幕，再导出 SRT、复核报告、关键帧、WAV 或 MP4。退出前请保存结果。

也可以直接导入自己的视频、音频，或用麦克风录音。请只使用有权处理的素材。

## 哪些功能需要模型

| 功能 | 工作方式 |
| --- | --- |
| 语音转写 | 默认在本机用 SenseVoice Small，支持普通话、粤语、英语、日语、韩语及自动识别。可另选语音 API。 |
| 人声增强 | 轻度、标准、强力三档，随时切回原声。增强可能引入失真，建议对照原声。 |
| 口型复核 | MediaPipe 追踪口部，支持放大、逐帧、连续口型图与中文候选比对。 |
| 视觉读唇 | 可连接支持图像的 Codex 或 API 生成候选。另有受限的普通话研究模型选项，需自行确认授权，通用包不含权重。 |
| 陈述核对 | 对照文字、时间点和参考资料，标出需要追问的地方。 |

**读唇只能给出候选。** 多个音节可能有相同口型，遮挡、角度和低帧率都会影响结果。声镜不依据表情、停顿或口型判断心理状态，也不输出说谎概率。请用原始素材及独立证据复核。

## 接入 Codex 或 API

- **Codex**　先在本机登录 Codex。在「模型设置」选择「本机 Codex」，模型名可留空。点「重新检测」检查安装和登录，再点「连接并验证」测试文字与图像。多版本共存时会优先选择兼容的新版 CLI。无需另填 API 密钥。
- **OpenAI**　填写密钥或设置 `OPENAI_API_KEY`，选择账号可用的图像模型。启用云端转写时还需选择可用的语音转写模型。
- **兼容 API**　填写服务根地址、模型名和密钥，选择 Responses 或 Chat Completions。远程地址须使用 HTTPS，本机服务可用 `http://127.0.0.1:端口/v1`。

本机安装 Codex 不代表模型离线运行。连接验证使用测试内容，可能使用账号额度。实际发送前会显示目的地并请求确认。视觉分析发送选区口部图像和相关提示，文字核对发送字幕与参考材料，云端转写发送所选音频。请查看服务商的数据处理规则。

## 常见问题

- **无法下载语音模型**　Windows 在项目目录运行 `.\Start.cmd --lite`，其他系统运行 `sh start.command --lite`，先使用追踪、增强等功能。网络恢复后不带 `--lite` 再启动即可补齐。
- **桌面窗口无法打开**　运行 `.\Start.cmd --browser` 使用本地浏览器。桌面窗口依赖系统的 .NET Framework 编译器和 WebView2 Runtime。
- **Codex 显示已登录但没连接**　「已登录」来自本机检查。「连接并验证」会额外测试服务和看图能力。请先留空模型名，检查登录、联网和账号额度，再重试。
- **听不到声音**　先检查静音按钮和系统输出设备。改用其他设备后重新播放。
- **离线复用**　已安装的环境可以加 `--offline` 启动。Windows 也可直接运行已生成的 `ShengJing.exe`。保留 `.downloads` 可复用已校验的缓存。

## 开发与许可

[从源码运行和测试](CONTRIBUTING.md) · [隐私与安全](SECURITY.md) · [变更记录](CHANGELOG.md) · [组件与素材来源](app/licenses/来源与许可.txt)

项目原创代码使用 [MIT](LICENSE) 许可。第三方图标、运行库、示例和模型分别遵循各自条款。示例和演示改编素材按 CC BY-SA 4.0 共享。SenseVoice 的使用受 [FunASR 模型许可](app/licenses/funasr-license.txt) 约束。可选普通话读唇模型受[研究许可](app/licenses/lip-research.txt)限制。请从干净的源码副本构建分享包，避免夹带个人文件、凭据或受限权重。
