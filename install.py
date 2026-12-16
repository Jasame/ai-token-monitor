"""Install this checkout for the current user. It starts at login and runs in the background.

macOS uses a LaunchAgent, Linux a systemd user service (or a desktop autostart entry), Windows the Run key.
"""
import argparse
import json
import os
import plistlib
import shutil
import signal
import socket
import subprocess
import sys
import time
import urllib.request
import webbrowser
from pathlib import Path

from system import HOME, MAC, QUIET, WINDOWS, folder, install_folder, utf8

root = Path(__file__).resolve().parent
destination = install_folder()
port = 8765
url = f'http://127.0.0.1:{port}/'
label = 'local.ai-token-monitor'
files = """server.py collect.py estimate.py audit.py names.py logs.py glance.py system.py menubar.swift
index.html activity.html trends.html models.html projects.html audit.html sources.html pricing.html
i18n.js app.js stage.js range.js insights.js projects.js trend.js audit.js analytics.js style.css""".split()
helper = 'menubar'  # Built on this Mac from menubar.swift.
FOLDERS = ('CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'T3CODE_HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'TZ')


def run(*command, **options):
    return subprocess.run(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **QUIET, **options).returncode


def custom():
    """Custom log folders. A login item does not see the shell settings."""
    return {name: os.environ[name] for name in FOLDERS if os.environ.get(name)}


class LaunchAgent:
    """macOS."""
    file = HOME/'Library/LaunchAgents'/(label+'.plist')
    domain = f'gui/{os.getuid()}' if MAC else ''

    def exists(self):
        return self.file.exists()

    def ours(self):
        config = plistlib.loads(self.file.read_bytes())
        return config.get('Label') == label and str(destination/'server.py') in config.get('ProgramArguments', [])

    def write(self):
        if self.exists():
            config = plistlib.loads(self.file.read_bytes())
        else:
            config = dict(Label=label, ProgramArguments=[sys.executable, '-B', str(destination/'server.py')],
                          WorkingDirectory=str(destination), RunAtLoad=True, KeepAlive=True,
                          StandardErrorPath=str(destination/'service.err.log'))
        config['EnvironmentVariables'] = {'PATH': os.environ['PATH'], **config.get('EnvironmentVariables', {}), **custom()}
        self.file.parent.mkdir(parents=True, exist_ok=True)
        self.file.write_bytes(plistlib.dumps(config))

    def start(self):
        # bootout returns before the old job is gone, so the first bootstrap can fail.
        for _ in range(10):
            if run('launchctl', 'bootstrap', self.domain, str(self.file)) == 0:
                return
            time.sleep(1)
        raise RuntimeError('登录项启动失败')

    def stop(self):
        run('launchctl', 'bootout', self.domain+'/'+label)


class Systemd:
    """Linux with systemd."""
    unit = 'ai-token-monitor.service'
    file = folder('XDG_CONFIG_HOME', '.config')/'systemd/user'/unit

    @staticmethod
    def works():
        return bool(shutil.which('systemctl')) and run('systemctl', '--user', 'show-environment') == 0

    def exists(self):
        return self.file.exists()

    def ours(self):
        return quoted(destination/'server.py') in self.file.read_text(encoding='utf-8')

    def write(self):
        old = self.file.read_text(encoding='utf-8').splitlines() if self.exists() else []
        kept = dict(line[len('Environment="'):-1].split('=', 1) for line in old if line.startswith('Environment="'))
        values = {'PATH': escaped(os.environ['PATH']), **kept, **{k: escaped(v) for k, v in custom().items()}}
        self.file.parent.mkdir(parents=True, exist_ok=True)
        self.file.write_text('\n'.join([
            '[Unit]', 'Description=AI Token Monitor', '', '[Service]',
            f'ExecStart={quoted(sys.executable)} -B {quoted(destination/"server.py")}',
            *(f'Environment="{name}={value}"' for name, value in values.items()),
            'Restart=always', 'RestartSec=5', 'Nice=5', '', '[Install]', 'WantedBy=default.target', '']), encoding='utf-8')

    def start(self):
        run('systemctl', '--user', 'daemon-reload')
        if run('systemctl', '--user', 'enable', self.unit) or run('systemctl', '--user', 'restart', self.unit):
            raise RuntimeError('登录项启动失败')

    def stop(self):
        run('systemctl', '--user', 'disable', '--now', self.unit)


def escaped(value):
    """systemd reads backslashes, quotes and % in a unit file."""
    return str(value).replace('\\', '\\\\').replace('"', '\\"').replace('%', '%%')


def quoted(value):
    return '"'+escaped(value).replace('$', '$$')+'"'


def background():
    """Start the server on its own, without a window, and let it outlive this script."""
    options = dict(cwd=destination, env={**os.environ, **custom()}, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, close_fds=True)
    command = [windowless(), '-B', str(destination/'server.py')]
    with open(destination/'service.err.log', 'ab') as log:
        if WINDOWS:
            subprocess.Popen(command, stderr=log, creationflags=subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP, **options)
        else:
            subprocess.Popen(command, stderr=log, start_new_session=True, **options)


def windowless():
    beside = Path(sys.executable).with_name('pythonw.exe')
    return str(beside) if WINDOWS and beside.is_file() else sys.executable


def running():
    """The process id of a monitor that answers on the port, or None."""
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(url+'api/glance', timeout=5) as answer:
            state = json.load(answer)
        return state['pid'] if state.get('app') == 'AI Token Monitor' and isinstance(state.get('pid'), int) else None
    except (OSError, ValueError, KeyError, AttributeError):
        return None


def end():
    pid = running()
    if pid:
        os.kill(pid, signal.SIGTERM)
        for _ in range(50):
            if free():
                return
            time.sleep(.2)


class Autostart:
    """Linux without systemd, for example some WSL setups: a desktop autostart entry."""
    file = folder('XDG_CONFIG_HOME', '.config')/'autostart/ai-token-monitor.desktop'

    def exists(self):
        return self.file.exists()

    def line(self):
        # Desktop entries escape twice: once for the quoted argument, once for the string.
        quote = lambda value: '"'+''.join('\\\\'+c if c in '"`$\\' else c for c in str(value)).replace('%', '%%')+'"'
        return 'Exec=env '+''.join(quote(f'{k}={v}')+' ' for k, v in custom().items())+f'{quote(sys.executable)} -B {quote(destination/"server.py")}'

    def ours(self):
        return 'ai-token-monitor' in self.file.read_text(encoding='utf-8') and 'server.py' in self.file.read_text(encoding='utf-8')

    def write(self):
        self.file.parent.mkdir(parents=True, exist_ok=True)
        self.file.write_text('\n'.join(['[Desktop Entry]', 'Type=Application', 'Name=AI Token Monitor', self.line(), 'Terminal=false', '']), encoding='utf-8')

    start = staticmethod(background)
    stop = staticmethod(end)


class RunKey:
    """Windows. The entry is stored in the registry, in the part that belongs to this user."""
    key, name = r'Software\Microsoft\Windows\CurrentVersion\Run', 'AI Token Monitor'

    def value(self):
        import winreg
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, self.key) as key:
                return winreg.QueryValueEx(key, self.name)[0]
        except FileNotFoundError:
            return None

    def exists(self):
        return self.value() is not None

    def ours(self):
        return str(destination/'server.py').casefold() in str(self.value()).casefold()

    def write(self):
        import winreg
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, self.key) as key:
            winreg.SetValueEx(key, self.name, 0, winreg.REG_SZ, f'"{windowless()}" -B "{destination/"server.py"}"')

    start = staticmethod(background)
    stop = staticmethod(end)


login = LaunchAgent() if MAC else RunKey() if WINDOWS else Systemd() if Systemd.works() else Autostart()


def free():
    with socket.socket() as probe:
        if not WINDOWS:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            probe.bind(('127.0.0.1', port))
            return True
        except OSError:
            return False


def check():
    if sys.version_info < (3, 9):
        sys.exit('需要 Python 3.9 或以上版本')
    if WINDOWS and 'windowsapps' in (sys.base_prefix+sys.executable).casefold():
        # Windows hides the files and login items of this edition from the rest of the system.
        sys.exit('微软商店版 Python 不能设置开机启动。请安装 python.org 版本后重试：\nwinget install -e --id Python.Python.3.13')
    for name in files:
        if not (root/name).is_file():
            sys.exit('缺少文件 '+name)
    compressed = any(any((HOME/'.codex'/part).rglob('*.jsonl.zst')) for part in ('sessions', 'archived_sessions'))
    if (compressed or any((HOME/'.dsh/sessions').rglob('*.zstd'))) and not shutil.which('zstd') and sys.version_info < (3, 14):
        advice = {True: 'brew install zstd'}.get(MAC) or ('winget install -e --id Meta.Zstandard' if WINDOWS else 'sudo apt install zstd（或本系统对应的命令）')
        sys.exit('压缩日志需要 zstd，请安装后重试：\n'+advice)
    print('环境检查通过')


def build(target):
    """Build the menu bar helper. Without Apple's command line tools the monitor works without it."""
    if not MAC:
        return False
    target.unlink(missing_ok=True)
    try:
        # Asking xcode-select first avoids the system dialog that offers to install the tools.
        subprocess.run(['xcode-select', '-p'], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        subprocess.run(['xcrun', 'swiftc', '-O', str(root/'menubar.swift'), '-o', str(target)], check=True, timeout=300,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return True
    except (OSError, subprocess.SubprocessError):
        target.unlink(missing_ok=True)
        print('没有可用的 Swift 编译工具，跳过菜单栏图标，其他功能不受影响。')
        return False


def upgrade():
    """Replace program files only. Sampling history stays. Restore the old version on any failure."""
    if not login.ours():
        sys.exit('同名登录项不是由本工具安装的，已停止，未做改动。')
    backup = destination/('previous-'+time.strftime('%Y%m%d-%H%M%S'))
    backup.mkdir(mode=0o700)
    for name in [*files, helper]:
        if (destination/name).is_file():
            shutil.copy2(destination/name, backup/name)
    built = build(destination/(helper+'.new'))
    entry = getattr(login, 'file', None)  # The Run key has no file and its value does not change.
    old = entry.read_bytes() if entry else None
    if entry:
        (backup/entry.name).write_bytes(old)
    login.stop()
    try:
        for name in files:
            shutil.copyfile(root/name, destination/name)
        if built:
            os.replace(destination/(helper+'.new'), destination/helper)
        else:
            (destination/helper).unlink(missing_ok=True)
        login.write()
        login.start()
    except Exception:
        login.stop()
        for name in [*files, helper]:
            if (backup/name).is_file():
                shutil.copy2(backup/name, destination/name)
            else:
                (destination/name).unlink(missing_ok=True)
        if entry:
            entry.write_bytes(old)
        login.start()
        print('升级失败，已恢复旧版本。')
        raise
    print('已升级，历史数据保留。旧版程序在 '+str(backup))


def install():
    check()
    if login.exists() and (destination/'server.py').is_file():
        return upgrade()
    if login.exists():
        sys.exit('已存在同名登录项。请先核对原安装，避免覆盖。')
    if destination.exists() and not (destination/'usage-history.sqlite3').is_file() and any(destination.iterdir()):
        sys.exit('安装目录里已有其他内容，请先核对：'+str(destination))
    if not free():
        sys.exit(f'端口 {port} 已被其他程序占用，未做改动。')
    added = [name for name in [*files, helper] if not (destination/name).exists()]
    destination.mkdir(parents=True, mode=0o700, exist_ok=True)
    try:
        for name in files:
            shutil.copyfile(root/name, destination/name)
        build(destination/helper)
        login.write()
        login.start()
    except Exception:
        login.stop()
        if isinstance(login, RunKey):
            remove()
        else:
            login.file.unlink(missing_ok=True)
        for name in added:
            (destination/name).unlink(missing_ok=True)
        if not any(destination.iterdir()):
            destination.rmdir()
        raise
    print(f'已启动 {url} ，首次采样可能需要几分钟。')


def remove():
    if isinstance(login, RunKey):
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, login.key, 0, winreg.KEY_SET_VALUE) as key:
            try:
                winreg.DeleteValue(key, login.name)
            except FileNotFoundError:
                pass
    else:
        login.file.unlink(missing_ok=True)


def uninstall():
    """Stop and no longer start at login. Program and history stay, so a later install continues."""
    if not login.exists():
        sys.exit('没有找到登录项，未做改动。')
    if not login.ours():
        sys.exit('同名登录项不是由本工具安装的，未做改动。')
    login.stop()
    remove()
    print('已停止并取消登录启动。程序和历史数据还在 '+str(destination)+' ，不需要时可以自行删除。')


def show():
    """Open the page as soon as the service answers."""
    for _ in range(60):
        if running():
            webbrowser.open(url)
            return
        time.sleep(1)
    sys.exit('服务尚未响应，请查看 '+str(destination/'service.err.log'))


if __name__ == '__main__':
    utf8()
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true', help='only check the requirements')
    parser.add_argument('--open', action='store_true', help='open the page after installing')
    parser.add_argument('--uninstall', action='store_true', help='stop and remove the login item, keep all data')
    args = parser.parse_args()
    if args.check:
        check()
    elif args.uninstall:
        uninstall()
    else:
        install()
        if args.open:
            show()
