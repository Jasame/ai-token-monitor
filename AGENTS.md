# 本机部署（macOS、Windows、Linux）

1. 阅读 README.md、install.py 和本系统的安装脚本（Install.command、Install.cmd、install.sh）。检查端口 8765、同名登录项和安装目录。已有本工具的旧版时，安装脚本会就地升级并保留历史数据；其他同名登录项会让脚本停止。
2. 只在用户要求安装时运行：macOS `zsh Install.command`，Windows `py -3 -B install.py`，Linux `sh install.sh`。需要 Python 3.9+，压缩日志需要 zstd 或 Python 3.14。安装缺少的依赖前先问用户。无需管理员权限、云端密钥或仓库写权限。
3. 检查登录项：macOS `launchctl print gui/当前用户数字UID/local.ai-token-monitor`，Linux `systemctl --user status ai-token-monitor`，Windows 注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`。再看 http://127.0.0.1:8765/api/snapshot ，等待首次成功采样，核对 read + other == total，version 为 1.4.0。没有支持的客户端时允许空结果。仅向用户报告状态，不输出原始日志。
4. 保持回环监听和客户端日志只读。禁止上传本地数据、凭据、采样文件、usage-history.sqlite3、settings.json 或运行目录。不要删除 usage-history.sqlite3，里面有客户端已清理日志的历史。
5. `tests/windows.ps1` 会真的安装，只在一次性的测试机上运行。
