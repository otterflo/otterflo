#!/usr/bin/env python3
"""A fake Otterflo API for install-runner-check.sh, inside its throwaway container only.

It serves what the install script and an installed runner call, from files in --dir:

  GET  /install/runner                   install-runner.sh, with this API's address and the
                                         test release key filled in (as the real route fills in
                                         its own)
  GET  /v1/runner/release                release.json
  GET  /assets/<name>                    assets/<name>
  POST /v1/runner/device-codes           a code; its token is approved on the second poll, as
                                         the kind in the file `kind` (workspace or server)
  POST /v1/runner/device-codes/token
  POST /v1/runner/heartbeat, GET /v1/runner/work   the runner's channel, with the token only
  GET, DELETE /v1/runner/me              who the token is (doctor), and logout: refused after
  GET  /health

Every request is one line of requests.log: its method, path and whether it carried the token.
Never a real sign-in: the token is made here, for this container.
"""

import argparse
import json
import os
import secrets
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

parser = argparse.ArgumentParser()
parser.add_argument("--port", type=int, default=8080)
parser.add_argument("--dir", required=True)
parser.add_argument("--script", required=True)
args = parser.parse_args()

BASE = f"http://127.0.0.1:{args.port}"
TOKEN = "ofrn_" + secrets.token_urlsafe(32)[:43].ljust(43, "a")
DEVICE_CODE = "ofdc_" + secrets.token_urlsafe(32)[:43].ljust(43, "a")
polls = {"count": 0}
removed = {"yes": False}


def path(name):
    return os.path.join(args.dir, name)


def read(name, default=None):
    try:
        with open(path(name), "rb") as fh:
            return fh.read()
    except FileNotFoundError:
        return default


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def note(self):
        line = {
            "method": self.command,
            "path": urlparse(self.path).path,
            "token": self.headers.get("authorization") == f"Bearer {TOKEN}",
            "agent": self.headers.get("user-agent", ""),
        }
        with open(path("requests.log"), "a") as fh:
            fh.write(json.dumps(line) + "\n")

    def send(self, status, body=b"", kind="application/json"):
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("content-type", kind)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def body(self):
        length = int(self.headers.get("content-length") or 0)
        return json.loads(self.rfile.read(length) or b"{}")

    def authorized(self):
        return not removed["yes"] and self.headers.get("authorization") == f"Bearer {TOKEN}"

    def me(self):
        kind = (read("kind", b"workspace").decode().strip()) or "workspace"
        return {"runner": {
            "id": "8c1e6a52-0d4e-4f55-9a7e-2b1c3d4e5f60", "name": "acme-build", "kind": kind,
            "workspaceId": "4d3c2b1a-0000-4000-8000-000000000001",
            "workspace": {"id": "4d3c2b1a-0000-4000-8000-000000000001", "name": "Acme"},
            "person": None, "version": "0.0.1",
        }}

    def do_DELETE(self):
        self.note()
        if urlparse(self.path).path != "/v1/runner/me":
            return self.send(404, {"error": {"code": "not_found", "message": self.path}})
        if not self.authorized():
            return self.send(401, {"error": {"code": "unauthorized", "message": "unknown token"}})
        removed["yes"] = True
        self.send_response(204)
        self.end_headers()

    def do_GET(self):
        self.note()
        url = urlparse(self.path)
        if url.path == "/install/runner":
            script = open(args.script).read()
            key = read("release-key.pub", b"").decode().strip()
            script = script.replace('DEFAULT_API_URL="https://api.otterflo.com"', f'DEFAULT_API_URL="{BASE}"', 1)
            script = script.replace('RELEASE_KEY=""', f'RELEASE_KEY="{key}"', 1)
            return self.send(200, script.encode(), "text/x-shellscript")
        if url.path == "/v1/runner/release":
            release = read("release.json")
            return self.send(200, release) if release else self.send(404, {"error": {"code": "not_found", "message": "no release"}})
        if url.path.startswith("/assets/"):
            asset = read(os.path.join("assets", os.path.basename(url.path)))
            return self.send(200, asset, "application/octet-stream") if asset is not None else self.send(404)
        if url.path == "/health":
            return self.send(200, {"status": "ok"})
        if url.path == "/v1/runner/me":
            if not self.authorized():
                return self.send(401, {"error": {"code": "unauthorized", "message": "unknown token"}})
            return self.send(200, self.me())
        if url.path == "/v1/runner/work":
            if not self.authorized():
                return self.send(401, {"error": {"code": "unauthorized", "message": "unknown token"}})
            wait = min(int(parse_qs(url.query).get("wait", ["0"])[0] or 0), 2)
            time.sleep(wait)
            return self.send(200, {"cursor": str(int(time.time() * 1000)), "items": []})
        self.send(404, {"error": {"code": "not_found", "message": url.path}})

    def do_POST(self):
        self.note()
        url = urlparse(self.path)
        if url.path == "/v1/runner/device-codes":
            asked = self.body()
            with open(path("asked.json"), "w") as fh:
                json.dump(asked, fh)
            polls["count"] = 0
            return self.send(200, {
                "deviceCode": DEVICE_CODE,
                "userCode": "WDJBMJHT",
                "verificationUri": f"{BASE}/runner",
                "verificationUriComplete": f"{BASE}/runner?code=WDJB-MJHT",
                "expiresIn": 600,
                "interval": 1,
            })
        if url.path == "/v1/runner/device-codes/token":
            if self.body().get("deviceCode") != DEVICE_CODE:
                return self.send(400, {"error": {"code": "invalid_grant", "message": "unknown code"}})
            polls["count"] += 1
            if polls["count"] < 2:
                return self.send(400, {"error": {"code": "authorization_pending", "message": "waiting"}})
            kind = (read("kind", b"workspace").decode().strip()) or "workspace"
            asked = json.loads(read("asked.json", b"{}"))
            removed["yes"] = False
            with open(path("token"), "w") as fh:
                fh.write(TOKEN)
            return self.send(200, {
                "token": TOKEN,
                "runner": {
                    "id": "8c1e6a52-0d4e-4f55-9a7e-2b1c3d4e5f60",
                    "name": asked.get("name", "server"),
                    "kind": kind,
                    "workspaceId": "4d3c2b1a-0000-4000-8000-000000000001",
                    "workspace": {"id": "4d3c2b1a-0000-4000-8000-000000000001", "name": "Acme"},
                },
            })
        if url.path == "/v1/runner/heartbeat":
            if not self.authorized():
                return self.send(401, {"error": {"code": "unauthorized", "message": "unknown token"}})
            with open(path("heartbeat.json"), "w") as fh:
                json.dump(self.body(), fh)
            return self.send(200, {
                "runner": {"id": "8c1e6a52-0d4e-4f55-9a7e-2b1c3d4e5f60", "name": "acme-build", "workspaceId": "4d3c2b1a-0000-4000-8000-000000000001"},
                "heartbeatSeconds": 15,
            })
        self.send(404, {"error": {"code": "not_found", "message": url.path}})


ThreadingHTTPServer(("127.0.0.1", args.port), Handler).serve_forever()
