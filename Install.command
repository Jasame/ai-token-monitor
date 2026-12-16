#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
if ! python3 -c 'import sys,zoneinfo;assert sys.version_info >= (3,9)' 2>/dev/null; then
  if ! command -v brew >/dev/null; then
    print "请先安装 Python 3.9 或以上版本，再双击本文件。"
    exit 1
  fi
  brew install python
  rehash
fi
if ! command -v zstd >/dev/null && command -v brew >/dev/null; then
  brew install zstd
fi
exec python3 -B install.py --open
