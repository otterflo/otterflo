#!/usr/bin/env python3
"""A stand-in Linux server on E2B, for e2b-server.sh: one sandbox from a Debian 13 template with
systemd, driven over envd as root.

It reads only E2B_API_KEY, from the environment, the repository's root .env or (a fallback until
it's moved) apps/runner/.env, and never prints it. The sandbox's envd token is
kept in a state file (E2B_STANDIN_STATE, default $TMPDIR/otterflo-e2b-standin.json, 0600) so
later calls reach the same sandbox.

  e2b-standin.py create              make the sandbox (E2B_STANDIN_TEMPLATE, default
                                     otterflo-claude-code:start-1), internet on, one hour
  e2b-standin.py upload <file> <to>  copy a local file into it
  e2b-standin.py run <script> [s]    run a local bash script in it as root
  e2b-standin.py sh '<command>' [s]  run one command as root
  e2b-standin.py kill                remove it
"""
import base64, json, os, struct, sys, tempfile, urllib.error, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
# The root .env first, then the old apps/runner/.env (remove it from this list once nobody keeps one).
ENV_FILES = [os.path.join(HERE, "..", "..", "..", ".env"), os.path.join(HERE, "..", ".env")]
STATE = os.environ.get("E2B_STANDIN_STATE") or os.path.join(tempfile.gettempdir(), "otterflo-e2b-standin.json")
API = "https://api.e2b.app"
META = {"dev.otterflo.check": "server-standin"}


def key():
    value = os.environ.get("E2B_API_KEY", "").strip()
    if value:
        return value
    for env_file in ENV_FILES:
        try:
            with open(env_file) as fh:
                for line in fh:
                    line = line.strip()
                    if line.startswith("E2B_API_KEY="):
                        value = line.split("=", 1)[1].strip().strip('"').strip("'")
                        if value:
                            return value
        except FileNotFoundError:
            pass
    sys.exit("E2B_API_KEY is not set in the root .env")


def api(method, path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(API + path, data=data, method=method)
    req.add_header("X-API-Key", key())
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            text = resp.read().decode()
            return resp.status, (json.loads(text) if text else None)
    except urllib.error.HTTPError as err:
        return err.code, err.read().decode()[:500]


def save(state):
    fd = os.open(STATE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as fh:
        json.dump(state, fh)


def load():
    with open(STATE) as fh:
        return json.load(fh)


def envd(state, path):
    return f"https://49983-{state['id']}.{state['domain']}{path}"


def headers(state, req):
    req.add_header("Authorization", "Basic " + base64.b64encode(b"root:").decode())
    if state.get("token"):
        req.add_header("X-Access-Token", state["token"])
    if state.get("traffic"):
        req.add_header("e2b-traffic-access-token", state["traffic"])


def create():
    template = os.environ.get("E2B_STANDIN_TEMPLATE", "otterflo-claude-code:start-1")
    body = {"templateID": template, "timeout": 3600, "metadata": META, "allow_internet_access": True}
    status, answer = api("POST", "/v2/sandboxes", body)
    if status not in (200, 201):
        sys.exit(f"E2B answered {status} making the stand-in: {answer}")
    save({"id": answer["sandboxID"], "token": answer.get("envdAccessToken"),
          "traffic": answer.get("trafficAccessToken"), "domain": answer.get("domain") or "e2b.app"})
    print(f"stand-in {answer['sandboxID']} made from {template} ({answer.get('cpuCount')} vCPUs, {answer.get('memoryMB')} MB)")


def upload(local, remote):
    state = load()
    boundary = "otterflo" + base64.b16encode(os.urandom(8)).decode()
    with open(local, "rb") as fh:
        content = fh.read()
    body = (f"--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{os.path.basename(remote)}\"\r\n"
            f"Content-Type: application/octet-stream\r\n\r\n").encode() + content + f"\r\n--{boundary}--\r\n".encode()
    url = envd(state, "/files?" + urllib.parse.urlencode({"path": remote, "username": "root"}))
    req = urllib.request.Request(url, data=body, method="POST")
    req.add_header("Content-Type", f"multipart/form-data; boundary={boundary}")
    headers(state, req)
    with urllib.request.urlopen(req, timeout=600) as resp:
        print(f"uploaded {local} to {remote} ({len(content)} bytes, {resp.status})")


def run_command(cmd, args, timeout=600):
    state = load()
    envelope = lambda message: struct.pack(">BI", 0, len(json.dumps(message).encode())) + json.dumps(message).encode()
    body = {"process": {"cmd": cmd, "args": args, "envs": {}, "cwd": "/root"}, "stdin": False}
    req = urllib.request.Request(envd(state, "/process.Process/Start"), data=envelope(body), method="POST")
    req.add_header("Content-Type", "application/connect+json")
    req.add_header("Connect-Protocol-Version", "1")
    req.add_header("Keepalive-Ping-Interval", "50")
    req.add_header("Connect-Timeout-Ms", str(timeout * 1000))
    headers(state, req)
    exit_code = None
    with urllib.request.urlopen(req, timeout=timeout + 30) as resp:
        while True:
            head = resp.read(5)
            if len(head) < 5:
                break
            flag, length = struct.unpack(">BI", head)
            payload = resp.read(length)
            if flag & 0x02:
                break
            event = json.loads(payload).get("event", {})
            data = event.get("data")
            if data:
                for stream in ("stdout", "stderr"):
                    if data.get(stream):
                        sys.stdout.write(base64.b64decode(data[stream]).decode(errors="replace"))
                        sys.stdout.flush()
            if event.get("end"):
                exit_code = event["end"].get("exitCode", event["end"].get("exit_code"))
    return 0 if exit_code in (None, 0) else int(exit_code)


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    what = sys.argv[1]
    if what == "create":
        create()
    elif what == "upload":
        upload(sys.argv[2], sys.argv[3])
    elif what == "run":
        with open(sys.argv[2]) as fh:
            encoded = base64.b64encode(fh.read().encode()).decode()
        timeout = int(sys.argv[3]) if len(sys.argv) > 3 else 900
        sys.exit(run_command("/bin/bash", ["-c", f"echo {encoded} | base64 -d > /root/step.sh && bash /root/step.sh 2>&1"], timeout))
    elif what == "sh":
        timeout = int(sys.argv[3]) if len(sys.argv) > 3 else 300
        sys.exit(run_command("/bin/bash", ["-c", sys.argv[2] + " 2>&1"], timeout))
    elif what == "kill":
        state = load()
        status, _ = api("DELETE", f"/sandboxes/{state['id']}")
        os.remove(STATE)
        print(f"removed the stand-in {state['id']} ({status})")
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main()
