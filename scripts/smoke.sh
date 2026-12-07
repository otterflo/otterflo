#!/usr/bin/env bash
# End-to-end smoke test against the running dev stack (`make up`), through nginx.
# Signs up a new person, creates a workspace and a team folder, uploads and edits
# files, hits a save conflict, rewinds, drives the MCP server like Claude Code, signs the
# desktop app in and commits with its labeled token, and hands chat messages and a task to the
# runner.
set -euo pipefail

PORT="${NGINX_PORT:-4300}"
API="http://api.otterflo.localhost:$PORT"
ST="http://storage.otterflo.localhost:$PORT"
WEB="http://app.otterflo.localhost:$PORT"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
jar="$work/cookies"
passed=0

ok() { passed=$((passed + 1)); printf '  ok    %s\n' "$1"; }
fail() { printf '  FAIL  %s (HTTP %s)\n' "$1" "${STATUS:-?}" >&2; sed -n '1,20p' "$work/body" >&2 2>/dev/null || true; exit 1; }
get() { python3 -I -c 'import json,sys; d=json.load(open(sys.argv[1])); print(eval(sys.argv[2], {"d": d}))' "$work/body" "$1"; }

# Product API with the session cookie.
api() {
  local args=(-sS -o "$work/body" -w '%{http_code}' -X "$1" -b "$jar" -c "$jar" -H "Origin: $WEB")
  if [ "$#" -ge 3 ]; then args+=(-H 'Content-Type: application/json' --data "$3"); fi
  STATUS=$(curl "${args[@]}" "$API$2")
}

# Storage service with the access token. Optional third argument: a file to send as the body.
st() {
  local args=(-sS -o "$work/body" -w '%{http_code}' -X "$1" -H "Authorization: Bearer $TOKEN")
  if [ "$#" -ge 3 ]; then args+=(-H "Content-Type: ${CT:-application/octet-stream}" --data-binary "@$3"); fi
  STATUS=$(curl "${args[@]}" "$ST$2")
}

# MCP over Streamable HTTP with a workspace API key.
mcp() {
  local headers=(-H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream')
  if [ -n "${SESSION:-}" ]; then headers+=(-H "Mcp-Session-Id: $SESSION"); fi
  STATUS=$(curl -sS -o "$work/body" -D "$work/headers" -w '%{http_code}' -X POST "${headers[@]}" --data "$1" "$API/mcp")
}

echo "Otterflo smoke test on port $PORT"

STATUS=$(curl -sS -o "$work/body" -w '%{http_code}' "$API/health"); [ "$STATUS" = 200 ] || fail "API health"; ok "API health"
STATUS=$(curl -sS -o "$work/body" -w '%{http_code}' "$ST/health"); [ "$STATUS" = 200 ] || fail "storage health"; ok "storage health"
STATUS=$(curl -sS -o "$work/body" -w '%{http_code}' "$WEB/"); [ "$STATUS" = 200 ] || fail "web app"; ok "web app serves"
# The sign-in page asks, before anyone signs in, which other sign-in methods there are.
STATUS=$(curl -sS -o "$work/body" -w '%{http_code}' "$API/v1/auth/providers")
[ "$STATUS" = 200 ] && [ "$(get 'type(d["google"]).__name__')" = bool ] || fail "auth providers"; ok "auth providers (public): google is $(get 'd["google"]')"

email="smoke-$(date +%s)-$RANDOM@example.com"
api POST /api/auth/sign-up/email "{\"name\":\"Alex Morgan\",\"email\":\"$email\",\"password\":\"correct-horse-battery-staple\"}"
[ "$STATUS" = 200 ] || fail "sign up"; ok "sign up as Alex Morgan"

api POST /v1/workspaces '{"name":"Acme"}'
[ "$STATUS" = 201 ] || fail "create workspace"; WS=$(get 'd["id"]'); ok "create workspace Acme"

api POST "/v1/workspaces/$WS/teams" '{"name":"Marketing","color":"indigo"}'
[ "$STATUS" = 201 ] || fail "create team"; ROOT=$(get 'd["rootId"]'); ok "create team folder Marketing"

api POST "/v1/workspaces/$WS/storage-token"
[ "$STATUS" = 200 ] || fail "storage token"; TOKEN=$(get 'd["token"]'); ok "mint storage token"

st GET /v1/tree
[ "$STATUS" = 200 ] || fail "tree"; CURSOR=$(get 'd["cursor"]')
roots=$(get '",".join(sorted(n["name"] for n in d["nodes"] if n["parentId"] is None))')
[ "$roots" = "General,Marketing" ] || fail "tree roots are $roots"; ok "tree shows General and Marketing"

printf '# Launch plan\n' > "$work/plan.md"
CT=text/markdown st POST "/v1/files?parentId=$ROOT&name=plan.md" "$work/plan.md"
[ "$STATUS" = 201 ] || fail "upload small file"; FILE=$(get 'd["node"]["id"]'); ok "upload plan.md (inline)"

head -c 3145728 /dev/urandom > "$work/big.bin"
st POST "/v1/files?parentId=$ROOT&name=big.bin" "$work/big.bin"
[ "$STATUS" = 201 ] || fail "upload 3 MiB file"; BIG=$(get 'd["node"]["id"]')
st GET "/v1/nodes/$BIG/content"
cmp -s "$work/body" "$work/big.bin" || fail "3 MiB file reads back identical"; ok "upload and read back a 3 MiB file (chunked)"

printf '# Launch plan\n\nShip on Friday.\n' > "$work/plan2.md"
CT=text/markdown st PUT "/v1/nodes/$FILE/content?baseVersion=1" "$work/plan2.md"
[ "$STATUS" = 200 ] || fail "save version 2"; ok "save version 2"

CT=text/markdown st PUT "/v1/nodes/$FILE/content?baseVersion=1" "$work/plan.md"
[ "$STATUS" = 409 ] || fail "stale save should conflict"; ok "stale save returns 409 conflict"

st GET "/v1/nodes/$FILE/versions"
[ "$(get 'len(d["versions"])')" = 2 ] || fail "two versions"; ok "version history has 2 versions"

STATUS=$(curl -sS -o "$work/body" -w '%{http_code}' -X POST -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' --data '{"version":1}' "$ST/v1/nodes/$FILE/restore")
[ "$STATUS" = 200 ] || fail "rewind"; st GET "/v1/nodes/$FILE/content"
cmp -s "$work/body" "$work/plan.md" || fail "rewound content matches version 1"; ok "Rewind to version 1"

# A download link (contracts/access-token.md, "Download links"), fetched without a token from the
# storage host and from the app's own origin, as a file dragged out of the browser is.
st POST "/v1/nodes/$FILE/download-link"
[ "$STATUS" = 200 ] || fail "download link"; TICKET=$(get 'd["ticket"]'); LINK=$(get 'd["path"]')
[ "$LINK" = "/v1/downloads/$TICKET" ] || fail "download link path is $LINK"
for from in storage app; do
  if [ "$from" = storage ]; then url="$ST$LINK"; else url="$WEB/_downloads/$TICKET"; fi
  STATUS=$(curl -sS -o "$work/body" -D "$work/headers" -w '%{http_code}' "$url")
  [ "$STATUS" = 200 ] && cmp -s "$work/body" "$work/plan.md" || fail "download plan.md from the $from host"
  grep -qiF "content-disposition: attachment; filename=\"plan.md\"; filename*=UTF-8''plan.md" "$work/headers" || fail "Content-Disposition from the $from host"
done
ok "download link: plan.md from storage and from the app's /_downloads/, as an attachment"
STATUS=$(curl -sS -o "$work/body" -w '%{http_code}' "$WEB/_downloads/${TICKET%?????}AAAAA")
[ "$STATUS" = 403 ] && [ "$(get 'd["error"]["code"]')" = invalid_download_link ] || fail "a garbled download link"
ok "a garbled download link is refused (403 invalid_download_link)"

st GET "/v1/tree?since=$CURSOR"
[ "$(get 'd["full"]')" = False ] || fail "incremental tree"; ok "tree since cursor returns only changes ($(get 'len(d["nodes"])') nodes)"

api POST "/v1/workspaces/$WS/api-keys" '{"name":"Laptop"}'
[ "$STATUS" = 201 ] || fail "create API key"; KEY=$(get 'd["key"]'); ok "create workspace API key"

SESSION=""
mcp '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"claude-code","version":"1.0.0"}}}'
[ "$STATUS" = 200 ] || fail "MCP initialize"
SESSION=$(grep -i '^mcp-session-id:' "$work/headers" | tr -d '\r' | awk '{print $2}'); ok "MCP initialize as claude-code"
mcp '{"jsonrpc":"2.0","method":"notifications/initialized"}'

mcp '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
missing=$(get '",".join(sorted({"list_files","list_versions","read_file","restore_version","search_files","write_file"} - {t["name"] for t in d["result"]["tools"]}))')
[ -z "$missing" ] || fail "MCP tools lack $missing"; ok "MCP lists the six file tools"

# A key follows its person's rules (contracts/agents-anywhere.md, "Rules"): write_file asks unless they allowed it.
api PUT "/v1/workspaces/$WS/tool-rules" '{"tool":"write_file","rule":"allowed","personal":true}'
[ "$STATUS" = 200 ] || fail "allow write_file for the key's person"; ok "the key's person allows write_file"
mcp '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"write_file","arguments":{"path":"/Marketing/notes-from-agent.md","content":"Drafted by the agent."}}}'
[ "$(get 'd["result"].get("isError", False)')" = False ] || fail "MCP write_file"; ok "MCP write_file"

mcp '{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"read_file","arguments":{"path":"/Marketing/notes-from-agent.md"}}}'
grep -q "Drafted by the agent." "$work/body" || fail "MCP read_file"; ok "MCP read_file"
# Back to the default, so the runs below ask before write_file as before.
api DELETE "/v1/workspaces/$WS/tool-rules/write_file?personal=true"
[ "$STATUS" = 204 ] || fail "remove the write_file rule"; ok "write_file asks again"

st GET /v1/resolve?path=/Marketing/notes-from-agent.md
AGENT_FILE=$(get 'd["id"]'); st GET "/v1/nodes/$AGENT_FILE/versions"
who=$(get 'd["versions"][0]["createdBy"]["name"] + " / agent " + str((d["versions"][0]["createdBy"].get("agent") or {}).get("name"))')
ok "agent write recorded as: $who"

# The live feed, from inside the Docker network (Node's WebSocket can't set a Host header for nginx).
compose="$(cd "$(dirname "$0")/.." && pwd)/scripts/compose.sh"
feed=$($compose exec -T app node -e '
const ws = new WebSocket("ws://storage:4303/v1/feed?since=0", ["otterflo.feed", `bearer.${process.argv[1]}`]);
const kinds = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.type === "event") kinds.push(d.event.kind); };
setTimeout(() => { console.log(kinds.join(",")); process.exit(0); }, 2000);
' "$TOKEN")
count=$(printf '%s' "$feed" | tr ',' '\n' | grep -c . || true)
[ "$count" -ge 7 ] || { STATUS="feed"; echo "$feed" > "$work/body"; fail "live feed replays every change"; }
ok "live feed replays $count changes in order ($feed)"

# --- The desktop app: sign-in through the browser, bearer sessions, agent and device labels ------
# contracts/desktop.md, "Signing in" and "Agent and device labels". The app's side is played here
# with curl: the page's Continue is the grant, otterflo://signed-in is where the code goes.
DEVICE="Alex's Mac"
VERIFIER=$(python3 -I -c 'import secrets; print(secrets.token_urlsafe(48))')
CHALLENGE=$(python3 -I -c 'import base64, hashlib, sys; print(base64.urlsafe_b64encode(hashlib.sha256(sys.argv[1].encode()).digest()).decode().rstrip("="))' "$VERIFIER")
api POST /v1/desktop/grants "{\"challenge\":\"$CHALLENGE\",\"device\":\"$DEVICE\"}"
[ "$STATUS" = 201 ] || fail "desktop grant"; CODE=$(get 'd["code"]'); ok "the browser says yes to $DEVICE: a single-use code"
desktop_app() { STATUS=$(curl -sS -o "$work/body" -w '%{http_code}' -X POST -H 'Content-Type: application/json' -H 'User-Agent: Otterflo/0.0.0-smoke (macOS)' --data "$2" "$API$1"); }
desktop_app /v1/desktop/token "{\"code\":\"$CODE\",\"verifier\":\"$VERIFIER\"}"
[ "$STATUS" = 200 ] && [ "$(get 'd["token"][:4]')" = ofd_ ] || fail "desktop token"; DESKTOP=$(get 'd["token"]'); ok "the app trades the code and its verifier for a session of its own"
desktop_app /v1/desktop/token "{\"code\":\"$CODE\",\"verifier\":\"$VERIFIER\"}"
[ "$STATUS" = 400 ] && [ "$(get 'd["error"]["code"]')" = invalid_grant ] || fail "a used code"; ok "a used code answers 400 invalid_grant"
# The app's calls carry its bearer token and no cookies.
desk() {
  local args=(-sS -o "$work/body" -w '%{http_code}' -X "$1" -H "Authorization: Bearer $DESKTOP")
  if [ "$#" -ge 3 ]; then args+=(-H 'Content-Type: application/json' --data "$3"); fi
  STATUS=$(curl "${args[@]}" "$API$2")
}
desk GET /v1/me
[ "$STATUS" = 200 ] && [ "$(get 'd["user"]["email"]')" = "$email" ] || fail "the desktop session as a bearer token"; ok "the desktop session works as a bearer token"
api GET /v1/me/devices
[ "$(get "\"the Otterflo app on $DEVICE\" in [x[\"name\"] for x in d[\"devices\"]]")" = True ] || fail "devices list the app"; ok "Devices lists \"the Otterflo app on $DEVICE\""
api POST "/v1/workspaces/$WS/storage-token" '{"agent":"claude-code"}'
[ "$STATUS" = 400 ] || fail "labels from a browser session should be refused"; ok "a browser session can't label a storage token (400)"
desk POST "/v1/workspaces/$WS/storage-token" "{\"agent\":\"claude-code\",\"device\":\"$DEVICE\"}"
[ "$STATUS" = 200 ] || fail "labeled storage token"; LABELED=$(get 'd["token"]'); ok "the app gets a storage token labeled Claude Code on $DEVICE"
SAVED_TOKEN=$TOKEN; TOKEN=$LABELED
st GET /v1/tree; DESK_CURSOR=$(get 'd["cursor"]')
printf '# Notes from Claude Code\n' > "$work/claude.md"
CT=text/markdown st POST "/v1/files?parentId=$ROOT&name=claude.md" "$work/claude.md"
[ "$STATUS" = 201 ] || fail "commit with the labeled token"; CLAUDE_FILE=$(get 'd["node"]["id"]')
st GET "/v1/nodes/$CLAUDE_FILE/versions"
by=$(get '(d["versions"][0]["createdBy"]["agent"] or {}).get("name", "") + " on " + str(d["versions"][0]["createdBy"]["device"])')
[ "$by" = "Claude Code on $DEVICE" ] || fail "the version says $by"; ok "the version says: $by"
st GET "/v1/tree?since=$DESK_CURSOR"
[ "$(get '[n["updatedBy"]["device"] for n in d["nodes"] if n["name"] == "claude.md"][0]')" = "$DEVICE" ] || fail "tree since cursor carries the device"
TOKEN=$SAVED_TOKEN
feed=$($compose exec -T app node -e '
const ws = new WebSocket(`ws://storage:4303/v1/feed?since=${process.argv[2]}`, ["otterflo.feed", `bearer.${process.argv[1]}`]);
const by = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.type === "event") by.push(`${d.event.by.agent ? d.event.by.agent.name : d.event.by.name} on ${d.event.by.device}`); };
setTimeout(() => { console.log(by.join(",")); process.exit(0); }, 2000);
' "$LABELED" "$DESK_CURSOR")
[ "$feed" = "Claude Code on $DEVICE" ] || { STATUS="feed"; echo "$feed" > "$work/body"; fail "the change feed carries the device"; }
ok "the change feed says it too: $feed"
STATUS=$(curl -sS -o "$work/body" -w '%{http_code}' -X POST -H "Authorization: Bearer $DESKTOP" -H 'Content-Type: application/json' --data '{}' "$API/api/auth/sign-out")
[ "$STATUS" = 200 ] || fail "desktop sign-out"
desk GET /v1/me
[ "$STATUS" = 401 ] || fail "a signed-out desktop token"; api GET /v1/me
[ "$STATUS" = 200 ] || fail "the browser stays signed in"; ok "signing the app out ends its session only"

# --- Tasks: projects and tasks are Markdown files; the board is an index of them ---------------
urlpath() { python3 -I -c 'import sys, urllib.parse; print(urllib.parse.quote(sys.argv[1]))' "$1"; }

api GET "/v1/workspaces/$WS/teams"
MKT_TEAM=$(get '[t["id"] for t in d if t["name"] == "Marketing"][0]')
[ "$(get '[t["key"] for t in d if t["name"] == "Marketing"][0]')" = MKT ] || fail "Marketing's key is MKT"; ok "team key: Marketing is MKT"

api POST "/v1/workspaces/$WS/projects" "{\"teamId\":\"$MKT_TEAM\",\"name\":\"Spring launch\"}"
[ "$STATUS" = 201 ] || fail "create project"; PROJECT=$(get 'd["id"]')
st GET "/v1/resolve?path=$(urlpath '/Marketing/projects/Spring launch/project.md')"
[ "$STATUS" = 200 ] || fail "project.md was written"
st GET "/v1/resolve?path=$(urlpath '/Marketing/projects/Spring launch/tasks')"
[ "$STATUS" = 200 ] && [ "$(get 'd["kind"]')" = folder ] || fail "tasks/ folder was created"
ok "create project: /Marketing/projects/Spring launch/ with project.md and tasks/"

api POST "/v1/workspaces/$WS/tasks" "{\"teamId\":\"$MKT_TEAM\",\"projectId\":\"$PROJECT\",\"title\":\"Draft launch emails\"}"
[ "$STATUS" = 201 ] || fail "create task"; TASK=$(get 'd["id"]'); TASK_PATH=$(get 'd["path"]')
[ "$TASK" = MKT-1 ] || fail "the first Marketing task is MKT-1, not $TASK"
st GET "/v1/resolve?path=$(urlpath "$TASK_PATH")"
[ "$STATUS" = 200 ] || fail "task file was written"; TASK_FILE=$(get 'd["id"]'); ok "create task $TASK: $TASK_PATH"

api GET "/v1/workspaces/$WS/tasks?teamId=$MKT_TEAM"
[ "$STATUS" = 200 ] && [ "$(get '",".join(t["id"] or "?" for t in d)')" = "$TASK" ] || fail "board lists $TASK"; ok "board lists $TASK"

api PATCH "/v1/tasks/$TASK?workspaceId=$WS" '{"status":"in_progress","baseVersion":1}'
[ "$STATUS" = 200 ] && [ "$(get 'd["status"]')" = in_progress ] && [ "$(get 'd["version"]')" = 2 ] || fail "status change"
st GET "/v1/nodes/$TASK_FILE/content"
grep -q '^status: in_progress$' "$work/body" || fail "task file says in_progress"; ok "status change: $TASK is in progress (file version 2)"

api PATCH "/v1/tasks/$TASK?workspaceId=$WS" '{"title":"A stale write","baseVersion":1}'
[ "$STATUS" = 409 ] && [ "$(get 'd["error"]["current"]["version"]')" = 2 ] || fail "stale write should get 409"; ok "stale write returns 409 with the current task"

mcp '{"jsonrpc":"2.0","id":10,"method":"tools/list"}'
missing=$(get '",".join(sorted({"create_task","get_task","list_tasks","next_task","update_task"} - {t["name"] for t in d["result"]["tools"]}))')
[ -z "$missing" ] || fail "MCP tools lack $missing"; ok "MCP lists the five task tools"

mcp '{"jsonrpc":"2.0","id":11,"method":"tools/call","params":{"name":"list_tasks","arguments":{"team":"Marketing"}}}'
[ "$(get 'd["result"].get("isError", False)')" = False ] || fail "MCP list_tasks"
listed=$(get '",".join(t["id"] for t in __import__("json").loads(d["result"]["content"][0]["text"])["tasks"])')
[ "$listed" = "$TASK" ] || fail "MCP list_tasks lists $listed"; ok "MCP list_tasks lists $listed"

# --- Agent runs: chat messages start runs, the runner runs them --------------------------------
# Needs no model key, and never calls a paid model: the run below uses a model provider at an
# address nothing listens on, so it fails at once, after going all the way through the runner.
api GET "/v1/workspaces/$WS/agent-settings"
[ "$STATUS" = 200 ] && [ "$(get 'd["defaultAgent"]')" = None ] || fail "agent settings"
ok "agent settings: no default agent, budget $(get 'd["defaultBudget"]["maxCostCents"]') cents and $(get 'd["defaultBudget"]["maxMinutes"]') minutes"

# Every agent the registry knows, with what this server can start and the workspace's switch.
api GET "/v1/workspaces/$WS/agents"
[ "$STATUS" = 200 ] || fail "agents list"
[ "$(get '[(a["kind"], a["available"], a["enabled"], a["logo"]) for a in d if a["id"] == "otterflo"][0]')" = "('builtin', True, True, None)" ] || fail "the built-in agent is listed, available and on"
[ "$(get '[(a["kind"], a["available"], a["unavailableReason"], a["personalSignIn"]) for a in d if a["id"] == "chatgpt"][0]')" = "('mcp', False, None, True)" ] || fail "ChatGPT is listed as an MCP assistant"
[ "$(get '[(a["available"], a["unavailableReason"]) for a in d if a["id"] == "codex"][0]')" = "(False, 'unverified')" ] || fail "Codex stays off until it has run a task end to end"
ok "agents list: $(get 'len(d)') agents ($(get 'sum(a["kind"] == "mcp" for a in d)') over MCP), Codex unverified"
api PATCH "/v1/workspaces/$WS/agents/otterflo" '{"enabled":false}'
[ "$STATUS" = 400 ] || fail "the built-in agent can't be turned off"; ok "the built-in agent can't be turned off"

api POST "/v1/workspaces/$WS/chats" '{"title":"Smoke chat"}'
[ "$STATUS" = 201 ] || fail "create chat"; CHAT=$(get 'd["id"]')
api POST "/v1/chats/$CHAT/messages" '{"content":"Just a note to self."}'
[ "$STATUS" = 201 ] && [ "$(get 'd["runId"]')" = None ] || fail "a message with no agent starts no run"; ok "chat message with no agent starts no run"

api POST "/v1/workspaces/$WS/model-providers" '{"provider":"openai-compatible","label":"Nowhere","baseUrl":"http://127.0.0.1:9/v1","models":["smoke-model"],"apiKey":"smoke-not-a-real-key"}'
[ "$STATUS" = 201 ] && [ "$(get 'd["hasKey"]')" = True ] && ! grep -q smoke-not-a-real-key "$work/body" || fail "add a model provider"
PROVIDER=$(get 'd["id"]'); ok "add a model provider (its key is never returned)"
api GET "/v1/workspaces/$WS/model-providers"
# The read-only Included row (the deployment's included models) isn't one of the workspace's.
[ "$STATUS" = 200 ] && [ "$(get 'len([p for p in d if not p.get("included")])')" = 1 ] && ! grep -q smoke-not-a-real-key "$work/body" || fail "list model providers"; ok "list model providers"

api GET "/v1/workspaces/$WS/approvals?status=pending"
[ "$STATUS" = 200 ] && [ "$(get 'len(d)')" = 0 ] || fail "approvals list"; ok "approvals list is empty"

api POST "/v1/chats/$CHAT/messages" '{"content":"Say hello.","agent":{"id":"otterflo","model":{"provider":"openai-compatible","id":"smoke-model"}}}'
[ "$STATUS" = 201 ] || fail "a message with an agent"; RUN=$(get 'd["runId"]'); ok "chat message with the Otterflo agent starts a run"
STATUS=$(curl -sS -o "$work/body" -w '%{http_code}' --max-time 120 -b "$jar" "$API/v1/runs/$RUN/events")
[ "$STATUS" = 200 ] && grep -q '^event: run.started' "$work/body" && grep -Eq '^event: run\.(finished|failed)' "$work/body" || fail "run events (is the runner running? see make logs)"
ok "the runner ran it, as server-sent events: $(grep -E '^event: ' "$work/body" | sed 's/^event: //' | tr '\n' ' ')"
api GET "/v1/runs/$RUN"
[ "$STATUS" = 200 ] && [ "$(get 'd["status"]')" = failed ] || fail "the run fails without a reachable model"; ok "run ended: $(get 'd["error"]')"

# --- Agents on tasks: a run moves its task to In progress and shows in the task's activity -----
# The same provider at an address nothing listens on: the run fails cleanly, with no model key.
api POST "/v1/workspaces/$WS/tasks" "{\"teamId\":\"$MKT_TEAM\",\"projectId\":\"$PROJECT\",\"title\":\"Write the launch FAQ\"}"
[ "$STATUS" = 201 ] && [ "$(get 'd["status"]')" = todo ] || fail "create a task for the agent"; AGENT_TASK=$(get 'd["id"]'); ok "create task $AGENT_TASK in Todo"

api POST "/v1/tasks/$AGENT_TASK/runs?workspaceId=$WS" '{"agent":"otterflo","model":{"provider":"openai-compatible","id":"smoke-model"}}'
[ "$STATUS" = 201 ] && [ "$(get 'd["kind"]')" = task ] && [ "$(get 'd["taskId"]')" = "$AGENT_TASK" ] || fail "start an agent on the task"
TASK_RUN=$(get 'd["id"]'); ok "start Otterflo on $AGENT_TASK"

api GET "/v1/tasks/$AGENT_TASK?workspaceId=$WS"
[ "$STATUS" = 200 ] && [ "$(get 'd["status"]')" = in_progress ] || fail "the task moves to In progress"
[ "$(get '(d["running"] or {}).get("runId")')" = "$TASK_RUN" ] || fail "the task shows the run (running)"
ok "$AGENT_TASK is In progress, saved by $(get 'd["updatedBy"]["agent"]["name"] + " for " + d["updatedBy"]["name"]'), running: $(get 'd["running"]["agentName"] + " for " + d["running"]["startedFor"]')"

api POST "/v1/tasks/$AGENT_TASK/runs?workspaceId=$WS" '{"agent":"otterflo"}'
[ "$STATUS" = 409 ] || fail "a second run on the task should get 409"; ok "a second run on $AGENT_TASK gets 409"

# The runner reads run contexts at http://api:4302/internal inside Docker. nginx never serves
# /internal on the public host, even with the right token and in any case.
for path in "/internal/runs/$TASK_RUN/context" "/INTERNAL/runs/$TASK_RUN/context"; do
  STATUS=$(curl -sS -o "$work/body" -w '%{http_code}' -H 'Authorization: Bearer local-only-agents-service-token' "$API$path")
  [ "$STATUS" = 404 ] || fail "nginx should not serve $path"
done
ok "nginx answers 404 for /internal on the public API host"

STATUS=$(curl -sS -o "$work/body" -w '%{http_code}' --max-time 120 -b "$jar" "$API/v1/runs/$TASK_RUN/events")
[ "$STATUS" = 200 ] && grep -q '^event: run.started' "$work/body" && grep -Eq '^event: run\.(finished|failed)' "$work/body" || fail "task run events (is the runner running? see make logs)"
ok "the runner ran it, reaching the API inside Docker: $(grep -E '^event: ' "$work/body" | sed 's/^event: //' | tr '\n' ' ')"
api GET "/v1/runs/$TASK_RUN"
[ "$STATUS" = 200 ] && [ "$(get 'd["status"]')" = failed ] || fail "the task run fails without a reachable model"; ok "task run ended: $(get 'd["error"]')"

api GET "/v1/tasks/$AGENT_TASK?workspaceId=$WS"
[ "$(get 'd["status"]')" = in_progress ] && [ "$(get 'd["running"]')" = None ] || fail "a failed run leaves the task In progress, with no run on it"
[ "$(get 'd["assignee"]["type"]')" = user ] || fail "a failed run gives the task back to the person who started it"
ok "a failed run leaves $AGENT_TASK In progress with no run on it, assigned back to $(get 'd["assignee"]["name"]')"
api GET "/v1/tasks/$AGENT_TASK/activity?workspaceId=$WS"
[ "$STATUS" = 200 ] && [ "$(get "[i['run']['status'] for i in d if i['type'] == 'run' and i['run']['id'] == '$TASK_RUN']")" = "['failed']" ] || fail "the task's activity shows the run"
ok "the activity shows the run: $(get "' · '.join(i['type'] for i in d)")"
api GET "/v1/workspaces/$WS/tasks?startedBy=me"
[ "$STATUS" = 200 ] && [ "$(get '",".join(t["id"] for t in d)')" = "$AGENT_TASK" ] || fail "startedBy=me lists the task"; ok "startedBy=me lists $AGENT_TASK"

api DELETE "/v1/workspaces/$WS/model-providers/$PROVIDER"
[ "$STATUS" = 204 ] || fail "delete the model provider"; ok "delete the model provider"

# --- Coding agents: OpenCode on a task, in a real sandbox, against a scripted model ------------
# Opt in with SMOKE_OPENCODE=1. It needs the OpenCode image (make sandbox-image). No model key and
# no paid calls: the model is a script in the app container, which the runner's model proxy
# reaches over the Docker network. SMOKE_SANDBOX=e2b: the runner makes its sandboxes on E2B
# (apps/runner/scripts/e2b-spike.sh), so the checks of local images and networks are left out.
version_of() { sed -n "s/^export const $1 = '\(.*\)';/\1/p" "$(dirname "$0")/../sandbox/versions.ts"; }
# Whether the runner's log has the line $1. The log goes to a file and is searched there: piped
# straight into `grep -q`, which stops reading at the first match, `compose logs` could die of the
# closed pipe, and under `pipefail` that would fail the check even though the line is there.
runner_logged() {
  $compose logs --no-color runner > "$work/runner.log" 2>/dev/null || fail "read the runner's log"
  grep -qF -- "$1" "$work/runner.log"
}
# A run works in its session's sandbox, which outlives the run (contracts/agent-runs.md,
# "Sessions"): the sandbox and its network carry the session's id as `dev.otterflo.session` (with
# SESSION_WARM_POOL=0, as in development; a warm sandbox keeps its own id there).
session_sandboxes() { docker ps -aq --filter "label=dev.otterflo.session=$1"; }
session_networks() { docker network ls -q --filter "label=dev.otterflo.session=$1"; }
# Start fresh ($2: the session's path) ends session $1; the runner's sweep then removes its
# sandbox and network.
start_fresh() {
  api DELETE "$2"
  [ "$STATUS" = 204 ] || fail "start fresh ($2 answered $STATUS)"
  api GET "$2"
  [ "$(get 'd["session"] is None')" = True ] || fail "no session after Start fresh ($2)"
  [ "${SMOKE_SANDBOX:-docker}" = docker ] || return 0
  for _ in $(seq 1 60); do
    [ -z "$(session_sandboxes "$1")$(session_networks "$1")" ] && return 0
    sleep 1
  done
  fail "Start fresh removes session $1's sandbox and network"
}
OPENCODE_IMAGE=otterflo-sandbox:opencode-$(version_of OPENCODE_VERSION)
MODEL_URL=http://app:9999/v1
RUNNER_CONTAINER=otterflo-runner-1
if [ "${SMOKE_OPENCODE:-0}" != 1 ]; then
  echo "  skip  OpenCode in a sandbox (opt in with SMOKE_OPENCODE=1)"
elif [ "${SMOKE_SANDBOX:-docker}" = docker ] && ! docker image inspect "$OPENCODE_IMAGE" >/dev/null 2>&1; then
  echo "  skip  OpenCode in a sandbox: build its image first (make sandbox-image)"
else
  NOTES="/Marketing/projects/Spring launch/notes-from-opencode.md"
  stop_model() { $compose exec -T app pkill -f scripted-model.mjs >/dev/null 2>&1 || true; }
  trap 'stop_model; rm -rf "$work"' EXIT
  stop_model
  $compose exec -d -T -e SCRIPTED_HOST=0.0.0.0 -e SCRIPTED_PORT=9999 -e SCRIPTED_MCP_PORT=0 -e "SCRIPTED_WRITE=$NOTES" app node /repo/sandbox/fixtures/scripted-model.mjs
  ok "start the scripted model in the app container"

  api GET "/v1/workspaces/$WS/agents"
  [ "$(get '[a["available"] for a in d if a["id"] == "opencode"][0]')" = True ] || fail "OpenCode is available (is the runner up, with the image?)"
  ok "OpenCode is available: the runner reports its image"

  api POST "/v1/workspaces/$WS/model-providers" "{\"provider\":\"openai-compatible\",\"label\":\"Scripted\",\"baseUrl\":\"$MODEL_URL\",\"models\":[\"scripted-model\"]}"
  [ "$STATUS" = 201 ] || fail "add the scripted model"; SCRIPTED=$(get 'd["id"]')

  api POST "/v1/workspaces/$WS/tasks" "{\"teamId\":\"$MKT_TEAM\",\"projectId\":\"$PROJECT\",\"title\":\"Say hello from a sandbox\"}"
  [ "$STATUS" = 201 ] || fail "create a task for OpenCode"; CODE_TASK=$(get 'd["id"]')
  api POST "/v1/tasks/$CODE_TASK/runs?workspaceId=$WS" '{"agent":"opencode","model":{"provider":"openai-compatible","id":"scripted-model"}}'
  [ "$STATUS" = 201 ] && [ "$(get 'd["sandbox"]["kind"]')" = docker ] || fail "start OpenCode on $CODE_TASK"; CODE_RUN=$(get 'd["id"]')
  CODE_SESSION=$(get 'd["sessionId"] or ""'); [ -n "$CODE_SESSION" ] || fail "the run has a session"
  api GET "/v1/tasks/$CODE_TASK?workspaceId=$WS"
  [ "$(get 'd["status"]')" = in_progress ] && [ "$(get 'd["assignee"]["type"] + ":" + d["assignee"]["id"]')" = agent:opencode ] || fail "$CODE_TASK is In progress, assigned to OpenCode"
  ok "start OpenCode on $CODE_TASK: In progress, assigned to OpenCode"

  # Answer the approval cards as they come: the shell (the runner asks), then write_file (the MCP
  # server holds it). Both expire if nobody answers in time.
  asked=""
  network=""
  for _ in $(seq 1 180); do
    api GET "/v1/workspaces/$WS/approvals?status=pending"
    for id in $(get '" ".join(a["id"] for a in d if a["runId"] == "'"$CODE_RUN"'")'); do
      # While the run waits, its sandbox has a network of its own, with the MCP gateway and the runner on it.
      if [ -z "$network" ] && [ "${SMOKE_SANDBOX:-docker}" = docker ]; then
        network=$(session_networks "$CODE_SESSION")
        [ -n "$network" ] || fail "the run's sandbox has a network of its own"
        on=$(docker network inspect "$network" --format '{{range .Containers}}{{.Name}} {{end}}')
        case "$on" in *otterflo-mcp-gateway-1*$RUNNER_CONTAINER*|*$RUNNER_CONTAINER*otterflo-mcp-gateway-1*) ;; *) fail "the gateway and $RUNNER_CONTAINER are on the run's network (it has: $on)" ;; esac
        [ "$(docker network inspect "$network" --format '{{.Internal}}')" = true ] || fail "the run's network has no route out"
      fi
      api GET "/v1/workspaces/$WS/approvals?status=pending"
      asked="$asked $(get '[a["tool"] + ("" if a["expiresAt"] else "(no expiry)") for a in d if a["id"] == "'"$id"'"][0]')"
      api POST "/v1/approvals/$id" '{"decision":"allow_once"}'
      [ "$STATUS" = 200 ] || fail "allow an approval"
    done
    api GET "/v1/runs/$CODE_RUN"
    case "$(get 'd["status"]')" in finished|failed|stopped) break ;; esac
    sleep 1
  done
  [ "$(get 'd["status"]')" = finished ] || fail "OpenCode finishes the task (it ended $(get 'd["status"]'): $(get 'd["error"] or d["summary"]'))"
  [ "$asked" = " shell write_file" ] || fail "the approval cards were: $asked"
  ok "approve the cards:$asked (each expires if nobody answers); the sandbox had a network of its own"
  [ "$(get '"/Marketing/projects/Spring launch/hello.txt" in d["changedFiles"]')" = True ] || fail "the run changed hello.txt"
  [ "$(get 'd["usage"]["inputTokens"] > 0')" = True ] || fail "the model proxy counted tokens"
  ok "OpenCode finished: $(get 'd["summary"]') ($(get 'd["usage"]["inputTokens"]') tokens in, counted by the model proxy)"

  st GET "/v1/resolve?path=$(urlpath '/Marketing/projects/Spring launch/hello.txt')"
  [ "$STATUS" = 200 ] || fail "hello.txt was saved back"; st GET "/v1/nodes/$(get 'd["id"]')/content"
  grep -q 'hello from the sandbox' "$work/body" || fail "hello.txt holds what the agent wrote"
  st GET "/v1/resolve?path=$(urlpath "$NOTES")"
  [ "$STATUS" = 200 ] && [ "$(get 'd["updatedBy"]["agent"]["name"]')" = OpenCode ] || fail "the MCP write was saved as OpenCode for Alex Morgan"
  ok "files saved back: hello.txt from the sandbox, the notes through MCP as OpenCode for Alex Morgan"

  api GET "/v1/tasks/$CODE_TASK?workspaceId=$WS"
  [ "$(get 'd["status"]')" = in_review ] && [ "$(get 'd["assignee"]["type"]')" = user ] || fail "$CODE_TASK is In review, back with Alex"
  ok "$CODE_TASK is In review, assigned back to $(get 'd["assignee"]["name"]')"
  api GET "/v1/tasks/$CODE_TASK/session?workspaceId=$WS"
  [ "$(get 'd["session"]["id"]')" = "$CODE_SESSION" ] && [ "$(get 'd["session"]["state"] in ("ready", "paused")')" = True ] || fail "the task keeps its session after the run"
  if [ "${SMOKE_SANDBOX:-docker}" = docker ]; then
    [ -n "$(session_sandboxes "$CODE_SESSION")" ] || fail "the session keeps its sandbox for the next run"
  fi
  start_fresh "$CODE_SESSION" "/v1/tasks/$CODE_TASK/session?workspaceId=$WS"
  ok "the session kept its sandbox after the run; Start fresh removed it and its network"
  runner_logged "Run $CODE_RUN: finished" || fail "the runner ran $CODE_RUN"
  ok "the runner ran it"

  api DELETE "/v1/workspaces/$WS/model-providers/$SCRIPTED"
  stop_model
fi

# --- Coding agents: Claude Code on a task, over ACP, against a scripted Anthropic model ---------
# Opt in with SMOKE_CLAUDE_CODE=1. It needs the Claude Code image (make sandbox-image-claude-code)
# and the runner's model proxy sending Anthropic calls to the script in the app container:
# MODEL_PROXY_ANTHROPIC_URL=http://app:9997 make up. No paid calls.
CLAUDE_IMAGE=otterflo-sandbox:claude-code-$(version_of CLAUDE_CODE_VERSION)
SCRIPTED_ANTHROPIC=http://app:9997
if [ "${SMOKE_CLAUDE_CODE:-0}" != 1 ]; then
  echo "  skip  Claude Code in a sandbox (opt in with SMOKE_CLAUDE_CODE=1)"
elif ! docker image inspect "$CLAUDE_IMAGE" >/dev/null 2>&1; then
  echo "  skip  Claude Code in a sandbox: build its image first (make sandbox-image-claude-code)"
elif [ "$($compose exec -T runner printenv MODEL_PROXY_ANTHROPIC_URL 2>/dev/null || true)" != "$SCRIPTED_ANTHROPIC" ]; then
  echo "  skip  Claude Code in a sandbox: start the stack with MODEL_PROXY_ANTHROPIC_URL=$SCRIPTED_ANTHROPIC make up"
else
  # A project of its own, so its hello.txt is new even after the OpenCode run.
  CC_FOLDER="/Marketing/projects/Claude Code check"
  CC_NOTES="$CC_FOLDER/notes-from-claude-code.md"
  stop_anthropic() { $compose exec -T app pkill -f scripted-anthropic.mjs >/dev/null 2>&1 || true; }
  trap 'stop_anthropic; rm -rf "$work"' EXIT
  stop_anthropic
  $compose exec -d -T -e SCRIPTED_HOST=0.0.0.0 -e SCRIPTED_PORT=9997 -e SCRIPTED_LOG= -e "SCRIPTED_WRITE=$CC_NOTES" app node /repo/sandbox/fixtures/scripted-anthropic.mjs
  api GET "/v1/workspaces/$WS/agents"
  [ "$(get '[a["available"] for a in d if a["id"] == "claude-code"][0]')" = True ] || fail "Claude Code is available (is the runner up, with the image?)"
  ok "Claude Code is available; the scripted Anthropic model is behind the runner's model proxy"

  api POST "/v1/workspaces/$WS/model-providers" '{"provider":"anthropic","label":"Scripted Anthropic","apiKey":"sk-ant-scripted-not-a-real-key"}'
  [ "$STATUS" = 201 ] || fail "add an Anthropic provider (not a real key)"; CC_PROVIDER=$(get 'd["id"]')
  api POST "/v1/workspaces/$WS/projects" "{\"teamId\":\"$MKT_TEAM\",\"name\":\"Claude Code check\"}"
  [ "$STATUS" = 201 ] || fail "create a project for Claude Code"; CC_PROJECT=$(get 'd["id"]')
  api POST "/v1/workspaces/$WS/tasks" "{\"teamId\":\"$MKT_TEAM\",\"projectId\":\"$CC_PROJECT\",\"title\":\"Say hello with Claude Code\"}"
  [ "$STATUS" = 201 ] || fail "create a task for Claude Code"; CC_TASK=$(get 'd["id"]')
  api POST "/v1/tasks/$CC_TASK/runs?workspaceId=$WS" '{"agent":"claude-code","model":{"provider":"anthropic","id":"claude-opus-5-5"}}'
  [ "$STATUS" = 201 ] && [ "$(get 'd["sandbox"]["kind"]')" = docker ] || fail "start Claude Code on $CC_TASK"; CC_RUN=$(get 'd["id"]')
  CC_SESSION=$(get 'd["sessionId"] or ""'); [ -n "$CC_SESSION" ] || fail "the run has a session"

  asked=""
  for _ in $(seq 1 180); do
    api GET "/v1/workspaces/$WS/approvals?status=pending"
    for id in $(get '" ".join(a["id"] for a in d if a["runId"] == "'"$CC_RUN"'")'); do
      asked="$asked $(get '[a["tool"] for a in d if a["id"] == "'"$id"'"][0]')"
      api POST "/v1/approvals/$id" '{"decision":"allow_once"}'
      [ "$STATUS" = 200 ] || fail "allow an approval"
    done
    api GET "/v1/runs/$CC_RUN"
    case "$(get 'd["status"]')" in finished|failed|stopped) break ;; esac
    sleep 1
  done
  [ "$(get 'd["status"]')" = finished ] || fail "Claude Code finishes the task (it ended $(get 'd["status"]'): $(get 'd["error"] or d["summary"]'))"
  [ "$asked" = " shell write_file" ] || fail "the approval cards were: $asked"
  [ "$(get "'$CC_FOLDER/hello.txt' in d['changedFiles']")" = True ] || fail "the run changed hello.txt"
  [ "$(get 'd["usage"]["inputTokens"] > 0 and d["usage"]["costCents"] > 0')" = True ] || fail "the model proxy counted and priced the calls"
  ok "Claude Code finished: $(get 'd["summary"]') (cards:$asked; $(get 'd["usage"]["inputTokens"]') tokens in, $(get 'd["usage"]["costCents"]')¢)"
  st GET "/v1/resolve?path=$(urlpath "$CC_NOTES")"
  [ "$STATUS" = 200 ] && [ "$(get 'd["updatedBy"]["agent"]["name"]')" = "Claude Code" ] || fail "the MCP write was saved as Claude Code"
  [ -n "$(session_sandboxes "$CC_SESSION")" ] || fail "the session keeps its sandbox for the next run"
  runner_logged "Run $CC_RUN: finished" || fail "the runner ran $CC_RUN"
  start_fresh "$CC_SESSION" "/v1/tasks/$CC_TASK/session?workspaceId=$WS"
  ok "the runner ran it; the notes were saved as Claude Code; Start fresh removed its session's sandbox and network"

  api DELETE "/v1/workspaces/$WS/model-providers/$CC_PROVIDER"
  stop_anthropic
fi

# --- The built-in agent in a sandbox, over ACP, against the scripted model ----------------------
# Opt in with SMOKE_BUILTIN=1. It needs the built-in agent's image (make sandbox-image-agent)
# (make sandbox-image-agent). Two chat messages: the agent asks to save a note each
# time, through the workspace's MCP tools; the first card is allowed, the second denied.
BUILTIN_IMAGE=otterflo-sandbox:agent-$(version_of OTTERFLO_AGENT_VERSION)
if [ "${SMOKE_BUILTIN:-0}" != 1 ]; then
  echo "  skip  the built-in agent in a sandbox (opt in with SMOKE_BUILTIN=1)"
elif ! docker image inspect "$BUILTIN_IMAGE" >/dev/null 2>&1; then
  echo "  skip  the built-in agent in a sandbox: build its image first (make sandbox-image-agent)"
else
  BUILTIN_NOTES="/Marketing/notes-from-otterflo.md"
  stop_model() { $compose exec -T app pkill -f scripted-model.mjs >/dev/null 2>&1 || true; }
  trap 'stop_model; rm -rf "$work"' EXIT
  stop_model
  $compose exec -d -T -e SCRIPTED_HOST=0.0.0.0 -e SCRIPTED_PORT=9999 -e SCRIPTED_MCP_PORT=0 -e "SCRIPTED_WRITE=$BUILTIN_NOTES" app node /repo/sandbox/fixtures/scripted-model.mjs
  api POST "/v1/workspaces/$WS/model-providers" "{\"provider\":\"openai-compatible\",\"label\":\"Scripted\",\"baseUrl\":\"$MODEL_URL\",\"models\":[\"scripted-model\"]}"
  [ "$STATUS" = 201 ] || fail "add the scripted model"; BUILTIN_PROVIDER=$(get 'd["id"]')
  api POST "/v1/workspaces/$WS/chats" '{"title":"Built-in agent in a sandbox"}'
  [ "$STATUS" = 201 ] || fail "create a chat for the built-in agent"; BUILTIN_CHAT=$(get 'd["id"]')

  # Sends a message to the built-in agent, answers its cards with $1, and waits for the run to end.
  builtin_run() {
    api POST "/v1/chats/$BUILTIN_CHAT/messages" '{"content":"Save a note about the launch.","agent":{"id":"otterflo","model":{"provider":"openai-compatible","id":"scripted-model"}}}'
    [ "$STATUS" = 201 ] || fail "a message to the built-in agent"; BUILTIN_RUN=$(get 'd["runId"]')
    asked=""
    for _ in $(seq 1 180); do
      api GET "/v1/workspaces/$WS/approvals?status=pending"
      for id in $(get '" ".join(a["id"] for a in d if a["runId"] == "'"$BUILTIN_RUN"'")'); do
        asked="$asked $(get '[a["tool"] for a in d if a["id"] == "'"$id"'"][0]')"
        api POST "/v1/approvals/$id" "$1"
        [ "$STATUS" = 200 ] || fail "answer the built-in agent's card"
      done
      api GET "/v1/runs/$BUILTIN_RUN"
      case "$(get 'd["status"]')" in finished|failed|stopped) break ;; esac
      sleep 1
    done
    [ "$(get 'd["status"]')" = finished ] || fail "the built-in agent finishes (it ended $(get 'd["status"]'): $(get 'd["error"] or d["summary"]'))"
    [ "$asked" = " write_file" ] || fail "the built-in agent's cards were: $asked"
    BUILTIN_SESSION=$(get 'd["sessionId"] or ""'); [ -n "$BUILTIN_SESSION" ] || fail "the built-in agent's run has a session"
    BUILTIN_SANDBOX=$(session_sandboxes "$BUILTIN_SESSION")
    [ -n "$BUILTIN_SANDBOX" ] || fail "the chat's session keeps its sandbox for the next message"
    runner_logged "Run $BUILTIN_RUN: starting otterflo" || fail "the runner ran $BUILTIN_RUN in a sandbox"
  }

  builtin_run '{"decision":"allow_once"}'
  [ "$(get '"'"$BUILTIN_NOTES"'" in d["changedFiles"]')" = True ] || fail "the run's write is in its changed files"
  st GET "/v1/resolve?path=$(urlpath "$BUILTIN_NOTES")"
  [ "$STATUS" = 200 ] && [ "$(get 'd["updatedBy"]["agent"]["name"]')" = Otterflo ] || fail "the note was saved as Otterflo for Alex Morgan"
  ok "the built-in agent ran in a sandbox: its card allowed, the note saved through MCP as Otterflo for Alex Morgan"
  api GET "/v1/runs/$BUILTIN_RUN"
  [ -n "$(get 'd["summary"]')" ] || fail "the built-in agent's run has a summary"
  ok "its summary: $(get 'd["summary"]')"

  st GET "/v1/resolve?path=$(urlpath "$BUILTIN_NOTES")"; NOTES_VERSION=$(get 'd["version"]')
  FIRST_SESSION=$BUILTIN_SESSION; FIRST_SANDBOX=$BUILTIN_SANDBOX
  builtin_run '{"decision":"deny","message":"Not this time."}'
  [ "$BUILTIN_SESSION" = "$FIRST_SESSION" ] && [ "$BUILTIN_SANDBOX" = "$FIRST_SANDBOX" ] || fail "the second message reuses the chat's session and sandbox"
  ok "the second message worked in the chat's session, in the same sandbox"
  [ "$(get '"'"$BUILTIN_NOTES"'" in d["changedFiles"]')" = False ] || fail "a denied write changes nothing"
  st GET "/v1/resolve?path=$(urlpath "$BUILTIN_NOTES")"
  [ "$(get 'd["version"]')" = "$NOTES_VERSION" ] || fail "the denied write left the note as it was"
  api GET "/v1/workspaces/$WS/approvals?status=denied"
  [ "$(get 'len([a for a in d if a["runId"] == "'"$BUILTIN_RUN"'"])')" = 1 ] || fail "the second card was denied"
  ok "the second run's card was denied: the note stayed at version $NOTES_VERSION, and the agent carried on to its summary"
  start_fresh "$BUILTIN_SESSION" "/v1/chats/$BUILTIN_CHAT/session"
  ok "Start fresh ended the chat's session and removed its sandbox and network"

  api DELETE "/v1/workspaces/$WS/model-providers/$BUILTIN_PROVIDER"
  stop_model
fi

# --- Agents a run starts: a lead on a task starts an agent, waits holding nothing, and wakes ------
# Opt in with SMOKE_SWARM=1. It needs the built-in agent's image (make sandbox-image-agent). The
# scripted model plays both sides (SCRIPTED_SWARM): the lead, offered start_helpers, starts one
# agent in the folder below and calls wait_for_helpers, and its turn ends; the runner parks it; the
# agent, in a sandbox of its own, saves a note there; its end wakes the lead, which answers and
# finishes. Its cards (start_helpers, and the note's write_file) are allowed as they come. No paid
# calls (contracts/agent-swarms.md, "Waiting and waking").
if [ "${SMOKE_SWARM:-0}" != 1 ]; then
  echo "  skip  agents a run starts (opt in with SMOKE_SWARM=1)"
elif ! docker image inspect "$BUILTIN_IMAGE" >/dev/null 2>&1; then
  echo "  skip  agents a run starts: build the built-in agent's image first (make sandbox-image-agent)"
else
  SWARM_FOLDER="/Marketing/agents-smoke"
  stop_swarm_model() { $compose exec -T app pkill -f scripted-model.mjs >/dev/null 2>&1 || true; }
  trap 'stop_swarm_model; rm -rf "$work"' EXIT
  stop_swarm_model
  $compose exec -d -T -e SCRIPTED_HOST=0.0.0.0 -e SCRIPTED_PORT=9999 -e SCRIPTED_MCP_PORT=0 -e "SCRIPTED_SWARM=$SWARM_FOLDER" app node /repo/sandbox/fixtures/scripted-model.mjs
  api POST "/v1/workspaces/$WS/model-providers" "{\"provider\":\"openai-compatible\",\"label\":\"Scripted\",\"baseUrl\":\"$MODEL_URL\",\"models\":[\"scripted-model\"]}"
  [ "$STATUS" = 201 ] || fail "add the scripted model for the agents"; SWARM_PROVIDER=$(get 'd["id"]')
  api POST "/v1/workspaces/$WS/tasks" "{\"teamId\":\"$MKT_TEAM\",\"title\":\"Notes from an agent\"}"
  [ "$STATUS" = 201 ] || fail "create the lead's task"; SWARM_TASK=$(get 'd["id"]')
  api POST "/v1/tasks/$SWARM_TASK/runs?workspaceId=$WS" '{"agent":"otterflo","model":{"provider":"openai-compatible","id":"scripted-model"}}'
  [ "$STATUS" = 201 ] || fail "start the lead on $SWARM_TASK"; SWARM_LEAD=$(get 'd["id"]')

  # Allows the lead's cards and its agent's (grouped under the lead), and waits for the lead to end.
  asked=""
  for _ in $(seq 1 300); do
    api GET "/v1/workspaces/$WS/approvals?status=pending"
    for id in $(get '" ".join(a["id"] for a in d if a["runId"] == "'"$SWARM_LEAD"'" or (a.get("lead") or {}).get("runId") == "'"$SWARM_LEAD"'")'); do
      asked="$asked $(get '[a["tool"] for a in d if a["id"] == "'"$id"'"][0]')"
      api POST "/v1/approvals/$id" '{"decision":"allow_once"}'
      [ "$STATUS" = 200 ] || fail "allow a card of the lead's or its agent's"
    done
    api GET "/v1/runs/$SWARM_LEAD"
    case "$(get 'd["status"]')" in finished|failed|stopped) break ;; esac
    sleep 1
  done
  [ "$(get 'd["status"]')" = finished ] || fail "the lead finishes (it ended $(get 'd["status"]'): $(get 'd["error"] or d["summary"]'))"
  [ "$asked" = " start_helpers write_file" ] || fail "the cards were:$asked"
  [ "$(get 'd["swarm"]["counts"]["finished"]')" = 1 ] || fail "the lead's one agent finished"
  ok "the lead started an agent after its card, and finished: $(get 'd["summary"]')"

  api GET "/v1/runs/$SWARM_LEAD/helpers"
  [ "$STATUS" = 200 ] && [ "$(get 'len(d["helpers"])')" = 1 ] || fail "the lead's agents"
  SWARM_HELPER=$(get 'd["helpers"][0]["helper"]'); SWARM_HELPER_RUN=$(get 'd["helpers"][0]["run"]["id"]')
  [ "$(get 'd["helpers"][0]["state"]')" = finished ] || fail "$SWARM_HELPER finished"
  api GET "/v1/tasks/$SWARM_HELPER?workspaceId=$WS"
  [ "$(get 'd["parent"]["id"]')" = "$SWARM_TASK" ] || fail "$SWARM_HELPER's parent is $SWARM_TASK"
  st GET "/v1/resolve?path=$(urlpath "$SWARM_FOLDER/notes.md")"
  [ "$STATUS" = 200 ] && [ "$(get 'd["updatedBy"]["agent"]["name"]')" = Otterflo ] || fail "the agent saved its note as Otterflo"
  runner_logged "Run $SWARM_HELPER_RUN: starting otterflo" || fail "the runner ran $SWARM_HELPER_RUN in a sandbox"
  ok "its agent $SWARM_HELPER (parent $SWARM_TASK) ran in its own sandbox and saved $SWARM_FOLDER/notes.md"

  # The lead's own events: it parked while its agent worked, holding nothing, and was woken.
  curl -sS -o "$work/events" -b "$jar" -H "Origin: $WEB" --max-time 20 "$API/v1/runs/$SWARM_LEAD/events?since=0" || true
  grep -q '^event: run.parked$' "$work/events" && grep -q '^event: run.waiting_helpers$' "$work/events" && grep -q '^event: run.woken$' "$work/events" \
    || fail "the lead parked and was woken (run.parked, run.waiting_helpers and run.woken in its events)"
  ok "the lead parked while its agent worked, and the agent's end woke it"

  api DELETE "/v1/workspaces/$WS/model-providers/$SWARM_PROVIDER"
  stop_swarm_model
fi

# --- Otterflo Cloud's models: the built-in agent through a fake model gateway ---------------------
# Opt in with SMOKE_CLOUD_MODELS=1. It needs the built-in agent's image, the server linked to the
# fake cloud with `models` on (a server admin pastes a fake key, such as ofck_test_dev_0001, in
# Settings › Otterflo Cloud), and the API without included models, its run tokens pointing at a
# fake gateway in the app container (contracts/cloud-services.md, "Models"):
#   scripts/compose.sh -f .docker/docker-compose.cloud-models.yml up -d --wait app
# The fake gateway (sandbox/fixtures/fake-model-gateway.mjs) takes only a run's ofcm_ token and
# passes calls to the scripted model. No paid calls. `make up` puts the API back.
if [ "${SMOKE_CLOUD_MODELS:-0}" != 1 ]; then
  echo "  skip  a run on Otterflo Cloud's models (opt in with SMOKE_CLOUD_MODELS=1)"
elif ! docker image inspect "$BUILTIN_IMAGE" >/dev/null 2>&1; then
  echo "  skip  a run on Otterflo Cloud's models: build the built-in agent's image first (make sandbox-image-agent)"
elif api GET /v1/server/cloud && [ "$(get 'd["status"] == "linked" and d["services"]["models"]["state"] == "ok"')" != True ]; then
  echo "  skip  a run on Otterflo Cloud's models: link the server with models on first (a server admin pastes ofck_test_dev_0001 in Settings › Otterflo Cloud)"
elif api GET "/v1/workspaces/$WS/model-providers" && [ "$(get '[p["id"] for p in d] == ["cloud"]')" != True ]; then
  echo "  skip  a run on Otterflo Cloud's models: start the API with .docker/docker-compose.cloud-models.yml (see scripts/smoke.sh)"
else
  # Otterflo Cloud's models are for verified addresses: Alex signs in again with the code
  # Otterflo mails (Mailpit), which proves the inbox.
  api POST /api/auth/email-otp/send-verification-otp "{\"email\":\"$email\",\"type\":\"sign-in\"}"
  [ "$STATUS" = 200 ] || fail "ask for a sign-in code"
  MAILPIT="http://127.0.0.1:${MAILPIT_UI_PORT:-4326}"
  code=""
  for _ in $(seq 1 40); do
    curl -sS -o "$work/body" "$MAILPIT/api/v1/search?query=$(urlpath "to:$email")" || true
    code=$(get 'next((m["Subject"].split(" ")[0] for m in d.get("messages", []) if m["Subject"].endswith("is your Otterflo code")), "")' 2>/dev/null || true)
    [ -n "$code" ] && break
    sleep 0.5
  done
  [ -n "$code" ] || fail "the sign-in code reached Mailpit"
  api POST /api/auth/sign-in/email-otp "{\"email\":\"$email\",\"otp\":\"$code\"}"
  [ "$STATUS" = 200 ] || fail "sign in with the code"
  ok "Alex's address is verified: signed in with the code Otterflo mailed"

  CLOUD_NOTES="/Marketing/notes-from-cloud-models.md"
  GATEWAY_LOG=/tmp/otterflo-fake-gateway.log
  GATEWAY_REFUSE=/tmp/otterflo-fake-gateway.refuse
  stop_cloud() {
    $compose exec -T app pkill -f scripted-model.mjs >/dev/null 2>&1 || true
    $compose exec -T app pkill -f fake-model-gateway.mjs >/dev/null 2>&1 || true
    $compose exec -T app rm -f "$GATEWAY_LOG" "$GATEWAY_REFUSE" >/dev/null 2>&1 || true
  }
  trap 'stop_cloud; rm -rf "$work"' EXIT
  stop_cloud
  $compose exec -d -T -e SCRIPTED_HOST=0.0.0.0 -e SCRIPTED_PORT=9999 -e SCRIPTED_MCP_PORT=0 -e "SCRIPTED_WRITE=$CLOUD_NOTES" app node /repo/sandbox/fixtures/scripted-model.mjs
  $compose exec -d -T -e GATEWAY_HOST=0.0.0.0 -e GATEWAY_PORT=9996 -e "GATEWAY_LOG=$GATEWAY_LOG" -e "GATEWAY_REFUSE=$GATEWAY_REFUSE" app node /repo/sandbox/fixtures/fake-model-gateway.mjs
  ok "start the scripted model and the fake model gateway in the app container"

  api GET "/v1/workspaces/$WS/model-providers"
  [ "$(get 'd[0]["label"] + " " + d[0]["cloud"]["state"]')" = "Otterflo Cloud ok" ] || fail "the workspace runs on Otterflo Cloud's models"
  ok "the workspace has no provider of its own: Otterflo Cloud's row, $(get 'len(d[0]["cloud"]["models"])') models"
  api POST "/v1/workspaces/$WS/chats" '{"title":"Otterflo Cloud models"}'
  [ "$STATUS" = 201 ] || fail "create a chat for the cloud-model run"; CLOUD_CHAT=$(get 'd["id"]')

  # Sends a message on the cloud's OpenAI-style model, allows its card, and waits for the run to end.
  cloud_run() {
    api POST "/v1/chats/$CLOUD_CHAT/messages" '{"content":"Save a note about the launch.","agent":{"id":"otterflo","model":{"provider":"openai","id":"gpt-6.2-sol"}}}'
    [ "$STATUS" = 201 ] || fail "a message on Otterflo Cloud's models"; CLOUD_RUN=$(get 'd["runId"]')
    for _ in $(seq 1 180); do
      api GET "/v1/workspaces/$WS/approvals?status=pending"
      for id in $(get '" ".join(a["id"] for a in d if a["runId"] == "'"$CLOUD_RUN"'")'); do
        api POST "/v1/approvals/$id" '{"decision":"allow_once"}'
        [ "$STATUS" = 200 ] || fail "allow the cloud-model run's card"
      done
      api GET "/v1/runs/$CLOUD_RUN"
      case "$(get 'd["status"]')" in finished|failed|stopped) break ;; esac
      sleep 1
    done
  }

  cloud_run
  [ "$(get 'd["status"]')" = finished ] || fail "the run on Otterflo Cloud's models finishes (it ended $(get 'd["status"]'): $(get 'd["error"] or d["summary"]'))"
  [ "$(get 'd["usage"]["costCents"] is not None and d["usage"]["costCents"] > 0')" = True ] || fail "the run is priced at the cloud's rates"
  ok "the built-in agent ran on gpt-6.2-sol through Otterflo Cloud: $(get 'd["usage"]["inputTokens"]') tokens in, $(get 'd["usage"]["costCents"]') cents at the cloud's rates"
  $compose exec -T app cat "$GATEWAY_LOG" > "$work/gateway.log" || fail "read the fake gateway's log"
  calls=$(grep -c '"provider":"openai","path":"/openai/v1/chat/completions","runToken":true' "$work/gateway.log" || true)
  others=$(grep -c '"runToken":false' "$work/gateway.log" || true)
  [ "$calls" -gt 0 ] && [ "$others" = 0 ] || fail "every call reached the gateway with the run's token ($calls with it, $others without)"
  ok "the runner's model proxy sent $calls calls to the gateway's /openai/v1, each with the run's ofcm_ token, none with another key"

  # The plan's allowance is used up: the gateway refuses, and the run stops as for a spent budget.
  $compose exec -T app touch "$GATEWAY_REFUSE"
  cloud_run
  [ "$(get 'd["status"]')" = stopped ] || fail "a refused cloud-model run stops (it ended $(get 'd["status"]'): $(get 'd["error"] or d["summary"]'))"
  case "$(get 'd["summary"] or ""')" in *"Otterflo Cloud model allowance is used up"*) ;; *) fail "the stopped run says the allowance is used up: $(get 'd["summary"]')" ;; esac
  ok "with the allowance used up the gateway refused, and the run stopped: $(get 'd["summary"]')"

  stop_cloud
fi

echo "All $passed checks passed."
