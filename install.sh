#!/bin/sh
# Linux: sh install.sh
set -eu
cd "$(dirname "$0")"
if ! python3 -c 'import sys; assert sys.version_info >= (3, 9)' 2>/dev/null; then
  echo "请先安装 Python 3.9 或以上版本，再运行本文件。/ Python 3.9 or later is required."
  exit 1
fi
exec python3 -B install.py --open
