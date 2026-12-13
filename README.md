# AI Token Monitor

macOS 本机 AI 用量与费用监测。支持深浅色、模型对比、活动热力图、采样核对与价格查询。

## 双击安装

从 GitHub 下载并解压项目，在 Finder 中双击 Install.command。脚本将检查依赖、安装用户级登录项并打开 http://127.0.0.1:8765/ 。首次采样需要一些时间。

需要 Python 3.9+。读取 Codex 或 DeepSeek Harness 压缩日志时需要 zstd。已安装 Homebrew 时，安装脚本会用它补齐缺失的依赖。没有 Homebrew 时请先准备好所需依赖。若系统限制双击运行，可在终端进入已检查过的项目目录，运行以下命令。

```sh
zsh Install.command
```

## 交给 AI 安装

把仓库链接和这段话一起发给能操作本机终端的 AI。

> 请在我的 Mac 上检查这个仓库的 README.md、AGENTS.md 和安装脚本，执行 zsh Install.command。只在本机部署，检查登录项和首次采样，打开总览。不要上传我的日志、历史数据或凭据。

## 本地数据

只读当前用户的客户端记录，按本地存在的模型动态生成列表。支持 Claude Code、Claude Desktop 本地用量文件、Codex、Antigravity、OpenCode、WorkBuddy、DeepSeek Harness 和 Qoder CN 的部分日志格式。无记录时显示空状态。日志格式随客户端版本变化，云端用量可能缺失。UTC+8 归集，费用按参考价回算。

服务仅监听 127.0.0.1。程序、错误日志和采样数据库位于 ~/Library/Application Support/AI Token Monitor。摘要包括相对路径、文件指纹、模型和计数。请勿将此目录提交到仓库。公开分享时仅使用干净源码包。项目无需 API 密钥。

## 前台试用与停用

前台试用可在源码目录运行 `python3 -B install.py --check` 和 `python3 -B server.py --port 8766`，按 Ctrl+C 停止。前台模式会在当前程序目录生成本地采样数据库。

停止并取消登录启动，保留程序与采样数据：

```sh
launchctl bootout "gui/$(id -u)/local.ai-token-monitor"
mv ~/Library/LaunchAgents/local.ai-token-monitor.plist ~/Library/LaunchAgents/local.ai-token-monitor.plist.disabled
```

如果已有同名服务或安装目录，安装器会停止以保护原有数据。
