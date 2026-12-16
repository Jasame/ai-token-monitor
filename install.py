"""Install this checkout as a macOS per-user LaunchAgent."""
import argparse
import os
import plistlib
import shutil
import socket
import subprocess
import sys
import time
from pathlib import Path

home = Path.home()
root = Path(__file__).resolve().parent
label = 'local.ai-token-monitor'
destination = home / 'Library/Application Support/AI Token Monitor'
plist = home / 'Library/LaunchAgents' / (label + '.plist')
domain = f'gui/{os.getuid()}'
job = domain + '/' + label
files = """server.py collect.py estimate.py audit.py names.py
index.html activity.html trends.html models.html audit.html sources.html pricing.html
app.js stage.js insights.js trend.js audit.js analytics.js style.css""".split()


def check():
    if sys.platform != 'darwin' or sys.version_info < (3, 9):
        sys.exit('需要 macOS 与 Python 3.9+')
    for name in files:
        if not (root/name).is_file():
            sys.exit('缺少文件 '+name)
    compressed = any(any((home/'.codex'/folder).rglob('*.jsonl.zst')) for folder in ('sessions','archived_sessions'))
    if (compressed or any((home/'.dsh/sessions').rglob('*.zstd'))) and not shutil.which('zstd'):
        sys.exit('压缩日志需要 zstd，请安装后重试。')
    print('环境检查通过')


def environment(current=None):
    """PATH plus custom log folders. A login item does not see the shell settings."""
    result=dict(current or {})
    result.setdefault('PATH',os.environ['PATH'])
    for name in ('CLAUDE_CONFIG_DIR','CODEX_HOME','T3CODE_HOME'):
        if os.environ.get(name):
            result[name]=os.environ[name]
    return result


def launch():
    # bootout returns before the old job is gone, so the first bootstrap can fail.
    for attempt in range(10):
        if subprocess.run(['launchctl','bootstrap',domain,str(plist)],stderr=subprocess.DEVNULL).returncode==0:
            return
        time.sleep(1)
    raise RuntimeError('登录项启动失败')


def stop():
    subprocess.run(['launchctl','bootout',job],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)


def upgrade():
    """Replace program files only. Sampling history stays. Restore the old version on any failure."""
    with plist.open('rb') as stream:
        config=plistlib.load(stream)
    if config.get('Label')!=label or str(destination/'server.py') not in config.get('ProgramArguments',[]):
        sys.exit('同名登录项不是由本工具安装的，已停止，未做改动。')
    backup=destination/('previous-'+time.strftime('%Y%m%d-%H%M%S'))
    backup.mkdir(mode=0o700)
    for name in files:
        if (destination/name).is_file():
            shutil.copy2(destination/name,backup/name)
    old=plist.read_bytes()
    (backup/plist.name).write_bytes(old)
    config['EnvironmentVariables']=environment(config.get('EnvironmentVariables'))
    stop()
    try:
        for name in files:
            shutil.copyfile(root/name,destination/name)
        plist.write_bytes(plistlib.dumps(config))
        launch()
    except Exception:
        stop()
        for name in files:
            if (backup/name).is_file():
                shutil.copyfile(backup/name,destination/name)
            else:
                (destination/name).unlink(missing_ok=True)
        plist.write_bytes(old)
        launch()
        print('升级失败，已恢复旧版本。')
        raise
    print('已升级，历史数据保留。旧版程序在 '+str(backup))


def install():
    check()
    if plist.exists() and (destination/'server.py').is_file():
        return upgrade()
    if plist.exists() or destination.exists():
        sys.exit('已存在安装目录或登录项。请先核对原安装，避免覆盖。')
    with socket.socket() as probe:
        probe.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1)
        probe.bind(('127.0.0.1',8765))
    destination.mkdir(parents=True,mode=0o700)
    plist.parent.mkdir(parents=True,exist_ok=True)
    config = dict(Label=label,ProgramArguments=[sys.executable,'-B',str(destination/'server.py')],
                  WorkingDirectory=str(destination),RunAtLoad=True,KeepAlive=True,
                  EnvironmentVariables=environment(),
                  StandardErrorPath=str(destination/'service.err.log'))
    try:
        for name in files:
            shutil.copyfile(root/name,destination/name)
        with plist.open('xb') as stream:
            plistlib.dump(config,stream)
        launch()
    except Exception:
        if plist.exists() and plist.read_bytes()==plistlib.dumps(config):
            plist.unlink()
        for name in files:
            (destination/name).unlink(missing_ok=True)
        if not any(destination.iterdir()):
            destination.rmdir()
        raise
    print('已启动 http://127.0.0.1:8765/ ，首次采样可能需要几分钟。')


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--check',action='store_true')
    args=parser.parse_args()
    check() if args.check else install()
