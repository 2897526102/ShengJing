# ShengJing · 声镜

A local-first desktop workbench for reviewing unclear speech, one phrase at a time. The interface and interactive guide are in Chinese.

[Download v1.1.0](https://github.com/2897526102/ShengJing/releases/download/v1.1.0/ShengJing-1.1.0.zip) · [Release & checksums](https://github.com/2897526102/ShengJing/releases/tag/v1.1.0) · [Watch the demo](app/help/quick.mp4) · [中文](README.md)

![ShengJing showing a video, mouth close-up, audio waveform and editable captions](app/help/home.png)

*Sample by Wikitongues and Ying Li, [Ying speaking Henan Chinese](https://commons.wikimedia.org/wiki/File:WIKITONGUES-_Ying_speaking_Henan_Chinese.webm). Excerpted, transcoded, cropped, transcribed and screen-recorded for the demo. These adaptations are shared under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).*

## Getting started

Extract the entire archive to a writable directory. No API key is required for local playback, speech recognition, enhancement, mouth tracking, phrase comparison or export.

- **Windows 10/11 x64** — Run `Start.cmd`. The first run downloads about 364 MB and builds a desktop host. Use `ShengJing.exe` afterwards. Run `.\Start.cmd --browser` to open the browser version.
- **macOS 13+ or recent Linux** — Run `sh start.command` from the extracted directory. The launcher sets up a private environment with uv and opens a local browser window. These platforms still need hardware testing. Windows x64 was tested.
- If the speech model download fails, add `--lite` to skip local transcription. Run again without the flag to finish setting up. Add `--setup-only` to install without launching or `--offline` to use an existing installation or cache.

Open `guide.html` for an illustrated walk-through and before/after audio. Select a subtitle in the included sample, loop it, switch between original and enhanced audio, and step through the video. Select 0.4–8 seconds of a single visible speaker for visual analysis. Compare up to 12 candidate Chinese phrases or try an optional vision model. Export corrected subtitles, keyframes, audio, video and review notes before exiting.

## Optional online analysis

Open **模型设置** (Model settings). Choose **本机 Codex** for a compatible signed-in CLI, or configure OpenAI or a compatible endpoint with image input. Leave the Codex model field blank to use the default. **重新检测** checks the installation and sign-in. **连接并验证** tests text and image access with test content. API providers can use Responses or Chat Completions. Remote endpoints require HTTPS.

A locally installed Codex client can still use a remote service and account quota. Check the destination before confirming a request. Vision requests use selected mouth images and context, text review uses transcripts and reference text, and remote transcription sends selected audio. Only process material you have permission to use.

**Limitations** — Many sounds look alike on the lips. Treat outputs as alternatives to review. Enhancement may change speech detail. The tool cannot infer intent, mental state or deception. Check source material independently.

## License

Original project code is under [MIT](LICENSE). Third-party components and media retain their terms. See [attributions](app/licenses/来源与许可.txt), the [SenseVoice model terms](app/licenses/funasr-license.txt) and the [optional research model license](app/licenses/lip-research.txt). The source and release archive omit model weights, credentials and local runtimes. The restricted Mandarin model requires a separate, explicit personal-study decision.

[Development](CONTRIBUTING.md) · [Security](SECURITY.md)
