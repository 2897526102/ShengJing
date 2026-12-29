# 安全与隐私

请通过 [GitHub 私密漏洞报告](https://github.com/2897526102/ShengJing/security/advisories/new) 提交可能导致文件、会话、密钥或用户数据泄露的问题。请提供版本、系统、影响和已去除个人信息的最小重现步骤。不要在公开 Issue 中附上原始素材、身份凭据、完整日志或本机会话链接。

## 数据流向

- 声镜在本机回环地址 `127.0.0.1` 启动服务。每次会话使用新的随机路径。请勿将该网址发给他人，或将本机服务转发到公网。
- 首次安装会联网获取运行组件。Windows 下载清单及跨平台模型和网页组件使用长度与 SHA-256 校验。macOS / Linux 的 uv 引导包带有固定摘要，环境依赖见 `app/requirements.txt`。
- 导入的文件和临时处理结果在本机处理。正常退出会尝试清理临时会话。意外中断可能留下临时文件。用户保存的导出文件和已下载的模型会保留。
- 本机 Codex 检测使用 CLI 版本、功能和登录状态。执行「连接并验证」会向所选模型发送测试内容。远程分析需单独确认，可能产生费用。仅连接你信任的服务。
- 请不要把 API 密钥写进源码、前端配置、命令行示例或公开问题。分享代码请使用干净的 Git 归档，避免附带 `.downloads`、`app/models`、个人样本及本机运行库。

## Reporting privately

Use [GitHub private vulnerability reporting](https://github.com/2897526102/ShengJing/security/advisories/new). Include the version, operating system, impact and a minimal reproduction using non-sensitive data. Keep recordings, credentials and local session URLs out of public issues.
