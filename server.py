"""Local web server. Samples the logs in the background and listens on 127.0.0.1 only."""
import argparse
import json
import os
import subprocess
import sys
import time
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Event, Lock, Thread
from urllib.parse import parse_qs, urlsplit

import audit
import glance
from system import QUIET, WINDOWS

ROOT = Path(__file__).resolve().parent
KINDS = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"}
PAGES = ("/trends", "/activity", "/models", "/projects", "/sources", "/pricing", "/audit")
ASSETS = ("/i18n.js", "/analytics.js", "/range.js", "/app.js", "/stage.js", "/trend.js", "/insights.js", "/projects.js", "/audit.js", "/style.css")
FILES = {"/": "index.html", **{path: path[1:] + ".html" for path in PAGES}, **{path: path[1:] for path in ASSETS}}
last = {"report": None, "body": b"null", "stamp": None}
state = {"phase": "loading", "error": None, "lastAttempt": None}
lock = Lock()
changed = Event()
settings = glance.load()


def sample():
    raw = subprocess.run([sys.executable, "-B", "collect.py"], cwd=ROOT, check=True, stdout=subprocess.PIPE, timeout=900, **QUIET).stdout
    output = subprocess.run([sys.executable, "-B", "estimate.py"], cwd=ROOT, input=raw, check=True, stdout=subprocess.PIPE, timeout=120, **QUIET).stdout
    result = json.loads(output)
    if sum(c["read"]+c["other"] for c in result["clients"].values()) != result["total"] or result["read"] + result["other"] != result["total"]:
        raise ValueError("Unexpected snapshot")
    audit.save(result, result.pop("audit"))
    return result


def warn():
    """Send budget alerts that are new."""
    with lock:
        if not last["report"]:
            return
        found = glance.alerts(last["report"], settings)
        if found:
            glance.store(settings)
        quiet = not settings["notify"]
    if found and not quiet:
        glance.notify(found, settings)


def collect(interval):
    while True:
        with lock:
            state.update(phase="refreshing", lastAttempt=datetime.now().astimezone().isoformat())
        began = time.monotonic()
        try:
            result = sample()
            body = json.dumps(result, ensure_ascii=False, separators=(",", ":")).encode()
            with lock:
                last.update(report=result, body=body, stamp=result["stamp"])
                state.update(phase="live", error=None)
            warn()
        except Exception as exc:  # Keep the loop alive. The last good snapshot stays visible.
            print(f"采样失败 ({type(exc).__name__})", file=sys.stderr, flush=True)
            with lock:
                state.update(phase="error", error="sampling failed")
        spent = time.monotonic() - began
        # Large histories take longer to read. Rest at least as long as the scan took.
        time.sleep(max(2, interval - spent, spent))


def menubar(port):
    """Keep the menu bar helper running while it is switched on. It ends together with this process."""
    helper, process, failures = ROOT / "menubar", None, 0
    while True:
        wanted = settings["menubar"] and helper.is_file() and os.access(helper, os.X_OK)
        if process and process.poll() is not None:
            failures = failures + 1 if process.returncode else 0
            process = None
        if wanted and not process and failures < 3:
            try:
                process = subprocess.Popen([str(helper), str(port)], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            except OSError:
                failures += 1
        elif process and not wanted:
            process.terminate()
        if changed.wait(10):
            changed.clear()
            failures = 0


class Server(ThreadingHTTPServer):
    # On Windows this option would let a second copy share the port.
    allow_reuse_address = not WINDOWS


class Handler(BaseHTTPRequestHandler):
    def local(self):
        """Only pages of this server may talk to it. This stops other web sites and DNS tricks."""
        port = self.server.server_port
        hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
        origin = self.headers.get("Origin")
        if self.headers.get("Host") in hosts and (origin is None or origin in {"http://" + h for h in hosts}):
            return True
        self.send_error(403)
        return False

    def do_GET(self):
        if not self.local():
            return
        url = urlsplit(self.path)
        kind = "application/json"
        try:
            query = parse_qs(url.query)
            if url.path == "/api/history":
                body = json.dumps(audit.listing(), ensure_ascii=False).encode()
            elif url.path == "/api/compare":
                body = json.dumps(audit.compare(int(query["from"][0]), int(query["to"][0])), ensure_ascii=False).encode()
            elif url.path == "/api/snapshot":
                with lock:
                    info = {**state, "stamp": last["stamp"], **self.extra()}
                    body = last["body"]
                # A page that already has this sample gets the status only.
                if last["stamp"] and query.get("have") == [last["stamp"]]:
                    body = b"null"
                body = json.dumps(info, ensure_ascii=False).encode()[:-1] + b',"snapshot":' + body + b"}"
            elif url.path == "/api/glance":
                with lock:
                    body = json.dumps({**state, "app": "AI Token Monitor", "pid": os.getpid(), "settings": self.public(), "lang": glance.language(settings),
                                       "day": glance.summary(last["report"], settings) if last["report"] else None}, ensure_ascii=False).encode()
            elif url.path in FILES:
                path = ROOT / FILES[url.path]
                kind, body = KINDS[path.suffix], path.read_bytes()
            else:
                self.send_error(404)
                return
        except (KeyError, ValueError, OverflowError):
            self.send_error(400)
            return
        self.answer(body, kind)

    def do_POST(self):
        if not self.local():
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if self.path != "/api/settings" or self.headers.get("Content-Type") != "application/json" or not 0 < length < 4096:
                raise ValueError
            values = glance.clean(json.loads(self.rfile.read(length)))
        except (ValueError, AttributeError, TypeError):
            self.send_error(400)
            return
        with lock:
            settings.update(values)
            glance.store(settings)
            body = json.dumps(self.extra()).encode()
        changed.set()
        Thread(target=warn, daemon=True).start()
        self.answer(body, "application/json")

    @staticmethod
    def public():
        return {key: settings[key] for key in glance.DEFAULTS}

    def extra(self):
        return {"settings": self.public(), "helper": (ROOT / "menubar").is_file(),
                "budget": glance.budget(last["report"], settings) if last["report"] else None}

    def answer(self, body, kind):
        self.send_response(200)
        self.send_header("Content-Type", kind + "; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


def main():
    parser = argparse.ArgumentParser(description="Local AI token monitor")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--interval", type=int, default=60)
    parser.add_argument("--no-menubar", action="store_true")
    args = parser.parse_args()
    if args.interval < 15:
        parser.error("--interval: 15 or more")
    if sys.stderr is None:
        # Started without a console on Windows. Keep the messages in a file, as launchd does on a Mac.
        sys.stdout = sys.stderr = open(ROOT / "service.err.log", "a", encoding="utf-8", buffering=1)
    audit.initialize()
    with Server(("127.0.0.1", args.port), Handler) as server:
        Thread(target=collect, args=(args.interval,), daemon=True).start()
        if not args.no_menubar:
            Thread(target=menubar, args=(server.server_port,), daemon=True).start()
        print(f"Local http://127.0.0.1:{server.server_port}", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
