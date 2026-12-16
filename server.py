import audit
from urllib.parse import urlsplit, parse_qs
import argparse
import json
import subprocess
import sys
import time
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread, Lock
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent
FILES = {"/": ("index.html", "text/html"), "/app.js": ("app.js", "text/javascript"),
         "/trend.js": ("trend.js", "text/javascript"), "/style.css": ("style.css", "text/css")}
FILES.update({path: (path[1:] + ".html", "text/html") for path in ("/trends", "/models", "/activity", "/audit", "/sources", "/pricing")})
FILES["/stage.js"] = ("stage.js", "text/javascript")
FILES["/insights.js"] = ("insights.js", "text/javascript")
FILES["/analytics.js"] = ("analytics.js","text/javascript")
FILES["/audit.js"] = ("audit.js","text/javascript")
last = b"null"
state = {"phase": "loading", "error": None, "lastAttempt": None}
lock = Lock()

def collect(interval):
    global last
    while True:
        with lock:
            state.update(phase="refreshing", lastAttempt=datetime.now(ZoneInfo("Etc/GMT-8")).isoformat())
        began = time.monotonic()
        try:
            raw = subprocess.run([sys.executable, "-B", "collect.py"], cwd=ROOT, check=True,
                                 stdout=subprocess.PIPE, timeout=600).stdout
            output = subprocess.run([sys.executable, "-B", "estimate.py"], cwd=ROOT, input=raw,
                                    check=True, stdout=subprocess.PIPE, timeout=60).stdout
            result = json.loads(output)
            if sum(c["read"]+c["other"] for c in result["clients"].values()) != result["total"] or result["read"] + result["other"] != result["total"]:
                raise ValueError("Unexpected snapshot")
            audit.save(result, result.pop("audit"))
            encoded = json.dumps(result,ensure_ascii=False,separators=(",",":")).encode()
            with lock:
                last = encoded
                state.update(phase="live", error=None)
        except Exception as exc:  # Keep the loop alive. The last good snapshot stays visible.
            print(f"采样失败 ({type(exc).__name__})", file=sys.stderr, flush=True)
            with lock:
                state.update(phase="error", error="本次采样失败。保留上次成功结果，等待自动重试。")
        spent = time.monotonic() - began
        # Large histories take longer to read. Rest at least as long as the scan took.
        time.sleep(max(2, interval - spent, spent))

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        port = self.server.server_port
        if self.headers.get("Host") not in {f"127.0.0.1:{port}", f"localhost:{port}"}:
            self.send_error(403)
            return
        url = urlsplit(self.path)
        if url.path in ("/api/history", "/api/compare"):
            try:
                if url.path == "/api/history":
                    value = audit.listing()
                else:
                    query = parse_qs(url.query)
                    value = audit.compare(int(query["from"][0]), int(query["to"][0]))
                body = json.dumps(value,ensure_ascii=False).encode()
                content_type = "application/json"
            except (KeyError, ValueError, OverflowError):
                self.send_error(400)
                return
        elif url.path == "/api/snapshot":
            with lock:
                status = json.dumps(state, ensure_ascii=False).encode()
                snapshot = last
            body = status[:-1] + b',"snapshot":' + snapshot + b'}' 
            content_type = "application/json"
        elif url.path in FILES:
            name, content_type = FILES[url.path]
            body = (ROOT / name).read_bytes()
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", content_type + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(body)
    def log_message(self, *_):
        pass

def main():
    parser = argparse.ArgumentParser(description="本机 AI 用量监测")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--interval", type=int, default=60)
    args = parser.parse_args()
    if args.interval < 15:
        parser.error("--interval 至少 15 秒")
    audit.initialize()
    with ThreadingHTTPServer(("127.0.0.1", args.port), Handler) as server:
        Thread(target=collect, args=(args.interval,), daemon=True).start()
        print(f"Local http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass

if __name__ == "__main__":
    main()
