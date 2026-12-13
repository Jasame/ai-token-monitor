"""Install this checkout as a macOS per-user LaunchAgent."""
import argparse
import os
import plistlib
import shutil
import socket
import subprocess
import sys
from pathlib import Path

home = Path.home()
root = Path(__file__).resolve().parent
label = 'local.ai-token-monitor'
destination = home / 'Library/Application Support/AI Token Monitor'
plist = home / 'Library/LaunchAgents' / (label + '.plist')
domain = f'gui/{os.getuid()}'
job = domain + '/' + label
files = """server.py collect.py estimate.py audit.py
index.html activity.html trends.html models.html audit.html sources.html pricing.html
app.js insights.js trend.js audit.js analytics.js style.css""".split()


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


def install():
    check()
    if plist.exists() or destination.exists():
        sys.exit('已存在安装目录或登录项。请先核对原安装，避免覆盖。')
    with socket.socket() as probe:
        probe.bind(('127.0.0.1',8765))
    destination.mkdir(parents=True,mode=0o700)
    plist.parent.mkdir(parents=True,exist_ok=True)
    config = dict(Label=label,ProgramArguments=[sys.executable,'-B',str(destination/'server.py')],
                  WorkingDirectory=str(destination),RunAtLoad=True,KeepAlive=True,
                  EnvironmentVariables={'PATH':os.environ['PATH']},
                  StandardErrorPath=str(destination/'service.err.log'))
    try:
        for name in files:
            shutil.copyfile(root/name,destination/name)
        with plist.open('xb') as stream:
            plistlib.dump(config,stream)
        subprocess.run(['launchctl','bootstrap',domain,str(plist)],check=True)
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
