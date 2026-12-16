# AI Token Monitor

macOS 本机 AI 用量与费用监测。打开就能看到今天用了多少、比昨天此刻多还是少、用在哪些模型。

首页是同一批小时数据的四种看法：今天、7 天、30 天、作息。点某一天会展开成 24 小时，点某个模型就只看它，用量和费用随时切换。另有趋势对比、活动日历、模型明细、数据来源、模型价格和采样核对。支持深浅色、键盘操作和系统的「减少动态效果」设置。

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

只读当前用户的客户端记录，按本地存在的模型动态生成列表。无记录时显示空状态。日志格式随客户端版本变化，云端用量可能缺失。UTC+8 归集，费用按参考价回算。

| 客户端 | 读取位置 |
|---|---|
| Claude Code | `~/.claude/projects`、`~/.config/claude/projects`、`CLAUDE_CONFIG_DIR`、`~/.claude_名称` 这类独立配置目录 |
| Claude Desktop | `~/Library/Application Support/Claude`（和 `Claude-3p`）下 `local-agent-mode-sessions` 里的会话和用量文件。云端任务没有本机记录 |
| Codex | `~/.codex`、`CODEX_HOME`、`~/.codex_名称` 下的 `sessions` 和 `archived_sessions`，含 `.jsonl.zst` |
| Antigravity、OpenCode、WorkBuddy、DeepSeek Harness、Qoder CN | 各自的本机会话记录 |
| T3 Code | 它调用 Codex、Claude Code 等客户端，用量计入对应客户端，不重复计算。会读取它设置里的 `homePath` 来找到自定义目录 |
| Kiro | 不支持。本机记录只有 credits，没有真实 token 数，本工具不用字数估算 |

「数据来源」页会列出检查过的目录和找到的日志文件数，漏扫时先看这里。在终端设置过 `CLAUDE_CONFIG_DIR` 或 `CODEX_HOME` 的，请在同一个终端运行安装脚本，登录项会记住这些目录。

只有总数、没有输入和输出明细的记录会保留用量，标为「无明细 · 未定价」，不估算费用。模型名后缀 `-low`、`-medium`、`-high` 等是推理强度，不影响单价，按基础模型计价。查不到官方价格的模型保持未定价。单价来源见「模型价格」页和 `estimate.py`，官方页面核对于 2026-12-16。

读不懂的单条记录或损坏的文件会跳过并显示数量，不影响其他数据。

服务仅监听 127.0.0.1。程序、错误日志和采样数据库位于 ~/Library/Application Support/AI Token Monitor。摘要包括相对路径、文件指纹、模型和计数。请勿将此目录提交到仓库。公开分享时仅使用干净源码包。项目无需 API 密钥。

## 前台试用与停用

前台试用可在源码目录运行 `python3 -B install.py --check` 和 `python3 -B server.py --port 8766`，按 Ctrl+C 停止。前台模式会在当前程序目录生成本地采样数据库。

停止并取消登录启动，保留程序与采样数据：

```sh
launchctl bootout "gui/$(id -u)/local.ai-token-monitor"
mv ~/Library/LaunchAgents/local.ai-token-monitor.plist ~/Library/LaunchAgents/local.ai-token-monitor.plist.disabled
```

## 升级

下载新版后再次双击 Install.command。安装器只替换程序文件，保留采样历史，旧程序放在安装目录的 `previous-日期` 文件夹里。升级失败会自动恢复旧版。同名登录项不是由本工具安装时，安装器会停止，不做改动。

## 测试

测试只用虚构日志，在临时目录里运行：

```sh
python3 -B -m unittest discover -s tests
```

## 更新记录

### 1.2.0（2026-12-16）

- 首页重做：今天、7 天、30 天、作息在同一张图里变形切换，可展开某天、只看某个模型、切换用量和费用。
- 直接显示与昨天此刻、上个 7 天、上个 30 天的对比，今天的图上叠加昨天的轮廓。
- 全部页面换新外观。数字滚动、排行滑动、曲线过渡，切换页面时先显示上次数据。
- 模型明细的色条改为表示用量或费用大小，之前只表示缓存占比。
- Codex 日志格式统计移到「数据来源」页。统计口径和价格没有变化。

### 1.1.0（2026-12-16）

- 修复：Codex 只有总数的记录让每次刷新都失败。
- 修复：单条坏记录、损坏的数据库或扫描途中消失的目录让整次刷新失败。
- 修复：Claude 只读默认目录，漏掉自定义配置目录和桌面端会话。
- 修复：桌面端用量文件与会话记录重复时只计一次。
- 新增：Gemini 4 Neon、DeepSeek Flash、DeepSeek V4 Pro、Claude 5 和 5.1 系列的官方价格；识别推理强度后缀。
- 新增：T3 Code 启动的用量说明、Kiro 不支持说明、已检查目录列表。
- 新增：安装器支持从旧版升级。日志很多时放宽超时，并降低采样频率。
