# Run locations

**Status: Proposed 2026-11-28 (stream RL: contract and research only, nothing built).** The founder's direction, 2026-11-28: "I want to support on my Mac, any server if they want to run it on their own servers, or on a sandbox we provide." A run goes to one of three locations: the person's laptop, a server (the person's own or a team's), or Otterflo's sandboxes. Each person sets an order. A run whose first location is asleep or offline goes to the next one, and it never moves from the person's plan to someone's money unless they allowed that beforehand.

It builds on remote runners and a person's Mac (`contracts/remote-runners.md`), runs, sessions, E2B and a person's cloud machine (`contracts/agent-runs.md`), Run my tasks on this Mac (`contracts/desktop.md`), the workspace view (`contracts/workspace-view.md`), the generated files and one MCP server everywhere (`contracts/agents-anywhere.md`), spend (`contracts/spend.md`) and Otterflo Cloud's billing hooks (`contracts/cloud-services.md`). Those contracts have one-line pointers here until this is built.

The rules above everything else:

1. **Only runs a person starts themselves use their own plan** (Claude, ChatGPT, Google), and only at a location that is theirs: their Mac, their own server, their cloud machine. Routines, teammates' runs, and starts made with an API key or by an agent over MCP use API keys, on a team's server or in Otterflo cloud.
2. **Who pays never changes silently.** Every location says whether a run there uses the person's plan or API keys, and whether it uses a computer the person or team runs or Otterflo's sandbox time ("Billing of a location"). A fallback that would start costing money happens only when the person allowed it beforehand; otherwise the run waits, and the person can move it with one tap.
3. **Otterflo never touches a plan's sign-in,** wherever it lives. The agent's own CLI signs in through its maker's own flow, on the machine it runs on, and Otterflo keeps only the method, email and plan it reports.
4. **A run that moved says so:** in the run, its chat or task, and, when someone has to decide, the Inbox.
5. **Admins set the bounds:** which locations people may use, whether fallbacks may spend the workspace's money, and where Otterflo's own runs go.

## The three locations

| Location | Place | `where` | Whose | Agents (v1) | Status |
|---|---|---|---|---|---|
| **Your laptop** | Your Mac | `mac:<id>` | Its person | Claude Code and Codex; Antigravity for chats the person types | Built (`contracts/remote-runners.md`, "A person's Mac") |
| **A server** | Your server | `server:<id>` (new) | Its person | Claude Code and Codex, signed in on that server | New ("A personal or team server") |
| | A team's server | `runner:<id>` | The workspace | What its images hold, on its own keys | Built as remote runners; extended below |
| **Otterflo's sandboxes** | Otterflo cloud | `cloud` (new: the deployment's own runners; `docker` and `hosted` keep meaning the same) | The deployment | Every verified agent | Built |
| | Your cloud machine | `machine` | Its person | Claude Code | Proposed (stream CP, `contracts/agent-runs.md`, "A person's cloud machine") |

- **Screens name the place itself:** "Alex's MacBook Pro", "alex-server", "Acme build box", "Otterflo cloud", "Your cloud machine". They don't say "runner" or "sandbox" to members.
- **Laptops are Macs in v1**, because the desktop app is. Windows and Linux laptops come with the app.
- On a self-hosted server, "Otterflo cloud" is that server's own runners, on Docker or the server's own E2B team. Nothing there uses Otterflo's sandbox time unless the server is linked to the later `sandboxes` service ("Otterflo's sandboxes").

### Billing of a location

The API computes these two fields for every place. Clients never set them.

| Field | Value | Where |
|---|---|---|
| `billing.model` | `plan` | The person's own plan pays the model: their Mac, their server, their cloud machine |
| | `keys` | API keys pay it: in Otterflo cloud, the workspace's providers, Otterflo Cloud models or included models; on a team's server, that server's own keys |
| `billing.compute` | `own` | A computer the person or the team runs: their Mac, their server, a team's server, a self-hosted server's own runners |
| | `otterflo` | Otterflo's sandbox time: hosted Otterflo's runners (E2B) and cloud machines, counted against the plan's included time, then overage ("Otterflo's sandboxes") |

**A placement costs** when, compared with the first place in the person's order, it moves the run onto `model: keys` from `plan`, or onto `compute: otterflo` while the workspace's included sandbox time is used up. Included sandbox time costs no money, so a fallback onto it doesn't cost; the run still says where it went. Included AI is the workspace's allowance of model money, so it counts as `keys`.

## Picking

### A person's run order

One per person and workspace.

| Field | Notes |
|---|---|
| `order` | 1 to 5 places, no repeats, each `{ where }`. A place that stops existing (a Mac turned off, a server removed, a team server closed to members) drops out |
| `whenItCosts` | `wait` (the default), `ask` or `allow`: what a fallback that costs does ("Placing a run") |
| `whenAway` | `move` (the default), `ask` or `wait`: what a working run does when its place goes away ("While it works: moving"). It replaces a Mac's own `whenAway` (`ask` and `wait` keep their meaning) |
| `moveAfterSeconds` | 60 to 1,800, default 120: how long a working run's place may be away before `move` or `ask` acts |

- **The default order is `[cloud]`,** which is how runs go today.
- **Adding a place adds it to the order.** Turning on Run my tasks on this Mac, approving a personal server, or setting up a cloud machine puts that place into the person's order: their own places first (Mac, then server), then their cloud machine, then Otterflo cloud. The person can reorder or remove places. Nothing is ever added after `cloud` by itself, so a new place never makes runs cost.
- **`whenItCosts` starts at `wait`.** A person's plan runs never fall onto the workspace's keys until the person says so.

| Method and path | Body | Returns |
|---|---|---|
| `GET /v1/workspaces/:id/run-order/mine` | | `200` RunOrder, each place filled in as a Place (below) |
| `PUT /v1/workspaces/:id/run-order/mine` | RunOrder | `200`. `400` for a place that isn't the caller's own or open to them ("You can add your own Macs and servers, your cloud machine, Otterflo cloud and the team servers Acme opened to members."), a kind of place the workspace turned off, or a repeat |
| `GET /v1/workspaces/:id/places?agent=<id>` | | `200` Place[]: every place the caller could send that agent's run to, for the picker, each with its state now |

All three need a signed-in person, in a browser or desktop session. An API key gets `403`, because the order belongs to the person.

Place:

| Field | Notes |
|---|---|
| `where` | As a start names it |
| `kind` | `mac`, `server`, `runner`, `cloud` or `machine` |
| `name` | The place's own name |
| `billing` | `{ model, compute }` |
| `state` | `ready`, `asleep`, `offline`, `busy` (online, every slot taken), `signed_out` (the agent's sign-in there is gone), `off` (the workspace turned this kind off) or `unavailable` (with `reason`) |
| `agents` | The harness ids it can run now |
| `reason` | The API's sentence when it can't take the run, as the picker shows it today (`contracts/remote-runners.md`, "Where a run goes") |

### The run picker

The where picker (W102, W119) gains rows, built in code to match its neighbors:

- **"Automatic" comes first** (`where: "auto"`). It names the place it would use now, and why: "Automatic · alex-server now (your MacBook is asleep)". It is picked by default once the person's order holds more than Otterflo cloud, and a chat keeps the last pick, as it keeps its agent.
- **Then each place,** as the picker draws runners and Macs today, with its billing in words: "Your Claude plan", "Acme's keys", "Otterflo cloud time".
- **A place picked by name is that place only.** It doesn't fall back before it starts. If it goes away while working, `whenAway` applies. Automatic is how a person asks for fallbacks.
- **A routine's form** offers Automatic (the workspace's place for runs Otterflo starts), Otterflo cloud and the team servers. Personal places never appear there.

`where: "auto"` is accepted wherever a `where` is:

| Start | Field | Placed by |
|---|---|---|
| `POST /v1/tasks/:taskId/runs` | `where: "auto"` | The starting person's order |
| `POST /v1/chats/:chatId/messages` | `agent.where: "auto"` | The sender's order |
| `POST` and `PATCH /v1/workspaces/:id/routines` | `agent.where: "auto"` | The workspace's `otterfloStarts`, at each firing |
| Any start with an API key, or by an agent's run token | `"auto"` | The workspace's `otterfloStarts`. Personal places refuse these starts anyway |

### What an admin can restrict

`GET /v1/workspaces/:id/run-locations` (any member) and `PATCH` (owners and admins):

| Field | Default | Meaning |
|---|---|---|
| `allow` | `{ mac: true, server: true, machine: true }` | Which personal places people may add and use. Turning one off drops it from every order, grays it in the picker ("Acme doesn't allow runs on personal servers."), and makes starts there `403`. Runs already going finish |
| `keysFallback` | `within_budget` | `within_budget`: a person's fallback may land on the workspace's keys when they allowed it, within their run's budget and the monthly budgets that charge it. `never`: plan runs never fall onto the workspace's money; they wait |
| `otterfloStarts` | `{ where: "cloud", then: null }` | Where runs Otterflo starts go with `auto` (routines, an API key's or an agent's starts): `cloud`, or a team server (`runner:<id>`). `then` is `cloud` or null: where they go when that server is away, or nowhere, so they wait for it |
| `defaultOrder` | `[cloud]` | The order for people who haven't set one. It may hold `cloud` and team servers open to members |

- **A team server gains `members`** (default `false`, "Members can send runs here"). Today only owners and admins can name a runner. With `members: true`, a member may also name it or put it in their order.
- The rest still holds at every place: `maxRunMode`, role caps, monthly budgets, turned-off agents and the start checks of each place.

## The fallback

### When a place counts as away

| Place | Away when |
|---|---|
| A Mac | No heartbeat or poll for 60 seconds (`offline`, as today). Or its last heartbeat said `state: "sleeping"` or `"quitting"`: new, sent by the app as macOS announces sleep or the app quits ("Keeping a Mac awake"), so the API knows at once instead of 60 seconds later |
| Your server, a team's server | No heartbeat or poll for 60 seconds |
| Your cloud machine | `gone`, or no server runner can wake it (stream CP) |
| Otterflo cloud | No server runner reports the agent (`available: false`) |

- **Not taken.** A run queued for a Mac or a server that hasn't claimed it within `CLAIM_WITHIN_SECONDS` (default 30) while the place is away counts as not taken.
- **Busy isn't away.** A place that is online but full (it polls with `runs=0`) gets no fallback: the run waits for a free slot (open question 3).
- **Not ready.** A place whose agent can't sign in there (`signed_out`), or that lacks the agent, is skipped like an away place, with its reason.

### Placing a run

At a start with `where: "auto"`, and again at each reroute, the API walks the order:

1. **Drop the places that can't take it:**
   - places the workspace turned off;
   - places that can't run the agent. Antigravity runs only on a Mac. The built-in agent runs only in Otterflo cloud and on team servers. Codex runs on a Mac or your server until it is verified in the cloud;
   - places whose own start checks refuse it (`contracts/remote-runners.md`, "Where a run goes" and "A person's Mac"; stream CP's "Which runs"; "Starting a run" below). A routine's run, an API key's start or an agent's start never reaches a personal place.
2. **The first place that is `ready` takes the run,** unless placing it there costs ("Billing of a location"). Then the person's `whenItCosts` decides:
   - **`allow`**, and the workspace's `keysFallback` is `within_budget`: it goes there. The start's spend checks apply there (role caps, `budget_spent`, `included_spent`, the sandbox time limit), and a refusal moves on to the next place.
   - **`ask`:** it waits for the first place, and the person gets a card in the Inbox and a notification: "Alex's MacBook Pro is asleep. Run this in Otterflo cloud on Acme's keys?" with **Run it there** and **Keep waiting**.
   - **`wait`:** it waits for the first place. The run shows the same two buttons.
3. **No place is ready:** it waits for the first place, as a Mac's run waits today (up to a day), with a button for any place that could take it.

**Before it starts: rerouting.** A sweep runs every 15 seconds, on one API instance at a time (a Redis lock, as the runners' sweep). Each run placed on a Mac or a server that wasn't taken ("Not taken") is placed again, from the next place in the order. A rerouted run:

- **Keeps its id,** since nothing has run yet. The API prepares it again for the new place as a start would (its `sandbox`, `model`, `budget`, money and session), adds `run.rerouted`, and queues it there.
- **Leaves the old place first:** a claim from there now answers `409`, so two places never both run it.
- Is rerouted at most `MAX_REROUTES` times (default 3). After that it waits where it is.

Only runs started with `auto` are rerouted.

### While it works: moving

When a place goes away while one of its runs is working, the run waits as today: a Mac pauses its agent, and a server's runs keep going if only its connection dropped. Once the place has been away for `moveAfterSeconds`, `whenAway` decides:

- **`move`:** the API moves the run to the next `ready` place, by the same rules. A move that costs follows `whenItCosts`. One exception: when the run changed files inside a repo folder on the Mac, `move` acts as `ask`, because those changes are in the person's own git there, not pushed, and the next place wouldn't have them. The app reports such runs in its heartbeats (`repoRuns`).
- **`ask`:** the person gets the card: "Alex's MacBook Pro went to sleep while Claude Code was working. Finish on alex-server?" with **Finish there** and **Keep waiting**. W119's "Finish in Otterflo cloud" is this card, with Otterflo cloud as the place.
- **`wait`:** it keeps waiting, up to a day for a person's place, as today.

**A move is Finish in Otterflo cloud for any place:** `POST /v1/runs/:runId/move { where }` → `201` the new Run.

- **Rules:** those of `finish-in-cloud` (`contracts/remote-runners.md`, "When the Mac is away"). Only the run's person, signed in, may move it. `409` when the run isn't waiting for a place. `400` when the place can't take it now, saying why. Moving to a place that costs is the person's own yes (`allowedBy: "person"`).
- `POST /v1/runs/:runId/finish-in-cloud` stays, as `move` to `cloud`.
- **The API's own moves** go through the same path, acting as the person.
- **The old run** gets `run.stopped` with `reason: "moved"`. The new run's instruction carries the handoff note ("What a move carries, and what it loses").

### What people see

| When | The person sees | Teammates who can see the run see |
|---|---|---|
| Rerouted, same billing | "Alex's MacBook Pro is asleep, so this ran on alex-server." with "Your Claude plan" | "Ran on Alex's server" |
| Rerouted, allowed to cost | "Alex's MacBook Pro is asleep, so this ran in Otterflo cloud on Acme's keys, within your $5.00 run budget." | "Ran in Otterflo cloud" |
| Waiting, it would cost | "Waiting for Alex's MacBook Pro, which is asleep. Otterflo cloud could run it now on Acme's keys." with **Run it there** and **Keep waiting** | "Waiting for Alex's Mac" |
| Moved while working | "Alex's MacBook Pro went to sleep while Claude Code was working, so it carried on at alex-server. Changes made on the Mac after it slept aren't here yet." | "Moved from Alex's Mac to Alex's server" |
| On the Mac, after it wakes | A notification: "While this Mac was asleep, 1 run moved to alex-server." | |
| Every place away, `wait` | "Waiting for Alex's MacBook Pro · picks up when it wakes" (W119), with a button for each place that could take it | "Waiting for Alex's Mac" |

### Fields and events

- **Run** gains:
  - `location`: `{ where, kind, name, billing }`, where the run is placed or ran. `sandbox` stays as it is.
  - `fallback`: null, or `{ from: { where, name }, reason, billingChanged, allowedBy, at }`. `reason` is `asleep`, `offline`, `not_taken`, `signed_out` or `moved`. `allowedBy` is `setting`, `person` or null (null when nothing changed who pays).
  - `movedFrom`: `{ runId }` on a run a move started, else null.
  - `waiting`: null, or, while the run waits for an away place, `{ for: { where, name }, since, reason, offers: [{ where, name, billing, costs }] }`.
- **New events, written by the API itself** (as it writes `run.stopped`):
  - `run.rerouted`: `{ from, to, reason, billingChanged }`;
  - `run.waiting`: `{ for, reason, offers }`, when a run starts waiting, so clients redraw the card.
  - `run.stopped` gains `reason: "moved"` and `movedTo: { runId, where, name }`.
- **New Inbox kind:** `run_place` for the ask cards, answered by `POST /v1/runs/:runId/move` or dismissed with Keep waiting.
- **Heartbeats** gain `state` (`awake`, `sleeping` or `quitting`; Macs only), `power` (Macs only: `{ source: "ac" | "battery", batteryPercent, keepingAwake }`), `repoRuns` (Macs only: the ids of runs that changed files in a repo folder) and `health` (servers: "Health"). A workspace runner's `state` is ignored.

## Continuity

### Files at the same paths

| Place | Where `/Marketing/plan.md` is | How edits reach the workspace |
|---|---|---|
| Your Mac, workspace folder | `~/Code/acme/Marketing/plan.md` | The sync, within seconds of each save (`contracts/desktop.md`, "Syncing both ways") |
| Your Mac, drive | `~/Otterflo/Acme/Marketing/plan.md` | The drive's sync |
| Your server, a team's server | `/workspace/Marketing/plan.md`: the workspace view on the server, or a copy of the task's folder where FUSE is missing ("The workspace's files there") | Save-back at the end of each run. The session's draft keeps what couldn't be saved |
| Otterflo cloud, your cloud machine | `/workspace/Marketing/plan.md`, the view (`contracts/workspace-view.md`) | Save-back at the end of each run |

- **Workspace paths are the same everywhere.** A task run starts in its folder. The root holds the same generated `AGENTS.md` and `CLAUDE.md` (`contracts/agents-anywhere.md`, "The generated files": a folder's files on a Mac, `agentFiles` as virtual files elsewhere), and one MCP server named `otterflo`.
- **Absolute paths differ** (`~/Code/acme` against `/workspace`). An agent's memory keyed by path, such as Claude Code's per-project folder, doesn't carry from one place to another.
- **Files win over conversation.** When a run moves, the next place reads the workspace as it is now. A Mac's edits are there within seconds. A view's edits are there only after its save-back: a place that went away mid-run keeps its draft, and saves it at its session's next run or eviction. Edits that arrive late meet the conflict rules already in place: "Keep both" for a Mac's sync, `conflicts` for save-back.

### The conversation

- **`history` goes to every place.** Server runners and remote runners get it in the context today. A Mac run doesn't send it ("the chat's history isn't sent"). That changes: when the app starts a new ACP session for a chat with earlier messages, it sends `history` first, as the runner does for a coding agent (`contracts/desktop.md`).
- **Sessions are per place.** A conversation can have a session in several places at once, each with its own sandbox (or the Mac's own agent session), paused between runs.

| Place | Session key |
|---|---|
| Otterflo cloud | `chat:<chatId>:<userId>`, `task:<workspaceId>:<taskId>:<userId>` (as today) |
| Your cloud machine | `machine:<machineId>:chat:<chatId>`, `machine:<machineId>:task:<taskId>` (stream CP) |
| Your server, a team's server | `runner:<runnerId>:chat:<chatId>:<userId>`, `runner:<runnerId>:task:<workspaceId>:<taskId>:<userId>` (new: "Sessions on a server") |
| Your Mac | `mac:<runnerId>:chat:<chatId>`, `mac:<runnerId>:task:<taskId>`, kept by the app with the ACP session's id, which it loads (`session/load`) when the adapter offers it (new) |

- `GET /v1/chats/:chatId/session` and `GET /v1/tasks/:taskId/session` keep answering for the place the latest run went (stream CP's rule). New: `GET /v1/chats/:chatId/sessions` and `GET /v1/tasks/:taskId/sessions?workspaceId=` list the caller's sessions in every place, as `[{ session, place }]`.
- **Start fresh ends the person's sessions in every place.** A Mac's session ends with a control item, `{ type: "session.end", key }`.

**Catching up.** A session whose last run isn't its conversation's last run (another place ran since) is behind. Its run's context gains `session.missed`: the messages after the session's last run, as the person reads them. The runner, or the Mac app, loads the session and puts those messages before the new instruction: "While you were away, this conversation went on at alex-server: …". Without `session/load` support, it starts a new ACP session with `history`, as today. So returning to a place never resumes an agent that thinks no time has passed.

### What a move carries, and what it loses

**Carried:**

- the chat's messages (`history`, or `session.missed`) and the earlier runs' summaries;
- the workspace's files as they are now;
- the task, its comments and its branch, as far as it was pushed;
- the generated `AGENTS.md`, with the person's instructions;
- the run's mode, and its rules as they are now;
- **a handoff note**, added to the new run's instruction after the original one. The API builds it from the stopped run's events as its person reads them, with no model call: the agent's last message (up to 2,000 characters) and the titles of its last 20 steps. "This started on Alex's MacBook Pro, which went to sleep. What it did there: … Carry on from what is in the folder now: changes it made there after it slept aren't here yet." (This extends today's finish-in-cloud sentence.)

**Lost** (it stays at the old place, until that session ends):

- the agent's own conversation state there: tool results, its context, Claude Code's per-project memory and transcripts, Codex's sessions;
- what it installed and the programs it left running;
- scratch files outside the workspace;
- edits not yet synced or saved back;
- uncommitted or unpushed work in a repo folder.

**Approvals:** "Always allow" lasts one run, so the new run asks again. Cards still open on the old run expire with it.

## A personal or team server

### Two kinds

| | Your server (personal) | A team's server |
|---|---|---|
| Row | `runners.kind = 'server'`, with `personal_user_id` | `runners.kind = 'workspace'`: today's runner |
| Who approves its sign-in code | Any member, for themselves, while `allow.server` is on | Owners and admins |
| Who sends runs to it | Its person: task and chat runs they start themselves, signed in | Owners and admins by name. Routines and API-key starts through `otterfloStarts`. Members, when it's open to them (`members: true`) |
| Agents | Claude Code and Codex, signed in on it ("Plan sign-ins") | The agents whose images it has, on its own keys. Never an agent with `personalSignIn` (open question 9) |
| Models and money | The person's plan. No model proxy, no budgets, no slices; `costCents` is stored as 0 | Its own keys. Budgets and slices apply |
| Sign-ins | The person's own, in volumes on that server that only their sandboxes mount | None, ever |
| Data sources | None | As today |
| Repos, secrets | Not in v1 (open question 12) | Not in v1 (open question 12) |
| Away | Its runs wait up to a day, and the person's order decides | Its runs fail after 10 minutes, as today, unless `otterfloStarts.then` sends them on |
| Listed | `GET /v1/workspaces/:id/runners/mine`, beside the person's Macs | `GET /v1/workspaces/:id/runners` |

`server:<id>` start checks, in this order, before anything is saved: a routine's run is `403`. A start that isn't the person's own (an API key, an agent) is `403` ("Only you can send work to your server, from Otterflo itself."). The server must be the caller's own, in the workspace, not removed. The agent must be one its last heartbeat lists with a signed-in account (`signed_out`: "Claude Code on alex-server isn't signed in. Run `sudo otterflo-runner sign-in claude` there."). The workspace's `maxRunMode` applies. The run's `sandbox` is `{ kind: "server", runnerId, name }`, and its model `{ provider, id: "default" }`, as on a Mac.

### Install

One command on the server, which the Settings page shows with the server's own address:

```sh
curl -fsSL https://app.otterflo.com/install/runner | sh
```

On a self-hosted server it is `<WEB_URL>/install/runner`. `GET /install/runner` serves the script for the API's own version, so the runner always matches its server. The script:

1. **Checks the machine:** Linux on x86_64 or arm64 with systemd, and Docker Engine 24 or later (it says how to install Docker if missing, and doesn't do it). It offers `fuse3` for the workspace view, and gVisor for stronger isolation ("Sandboxes on a server"). gVisor is preselected for a team server.
2. **Downloads `otterflo-runner`** for that architecture from the release the server names (`GET /v1/runner/release`: `{ version, assets: [{ arch, url, sha256 }], signature }`). It checks the SHA-256 and the release signature against Otterflo's release key, which is built into the script, and installs the binary at `/usr/local/bin/otterflo-runner`.
3. **Makes its users and folders:**
   - the system users `otterflo-runner` (in the `docker` group) and `otterflo-view` (the workspace view's daemon);
   - `/var/lib/otterflo-runner` (`0700`) for its data;
   - `/etc/otterflo-runner/env` (`0600`) for a team server's model keys.
   Being in the `docker` group is root on that host, which the script says, as `docs/development.md` does for the Docker socket.
4. **Signs the runner in with a code** (next section).
5. **Starts the service:** it writes and starts `otterflo-runner.service` (systemd, `Restart=always`, with `NoNewPrivileges` and `ProtectSystem=strict` except its data folder) and `otterflo-runner-update.timer`.
6. **Pulls the sandbox images** for its agents. Otterflo publishes them without Claude Code or Codex inside: those install at sandbox start from Otterflo's pinned lockfiles, as on E2B (`contracts/agent-runs.md`, "Claude Code at sandbox start").
7. **Says what's next:** "alex-server is connected to Acme as your server. Sign in to Claude Code on it: `sudo otterflo-runner sign-in claude`."

Without systemd, or for a team that wants a container, `docker run … otterflo-runner remote` works as today, with the workspace view off (copy). A Mac as a team server stays the desktop app's "Run agents on this Mac" row (Docker Desktop, copy). A personal server on macOS is not in v1.

### Signing the runner in: a code

The runner never asks for a password and no token is pasted. It uses a device code, the shape of OAuth's device authorization grant (RFC 8628):

| Method and path | Who | Body | Returns |
|---|---|---|---|
| `POST /v1/runner/device-codes` | No sign-in. Rate limited: 10 a minute per address | `{ name, os, arch, version }` | `200 { deviceCode, userCode, verificationUri, verificationUriComplete, expiresIn: 600, interval: 5 }` |
| `GET /v1/runner/device-codes/:userCode` | Signed in (a browser session) | | `200 { name, os, arch, version, askedAt, askedFrom }`: what asked. `404` for an unknown or expired code |
| `POST /v1/runner/device-codes/:userCode/approve` | Signed in, a browser session only | `{ workspaceId, kind: "server" \| "workspace", name }` | `204`. `kind: "workspace"` needs an owner or admin (`403`). `kind: "server"` needs `allow.server` (`403`). `409` once it was answered |
| `POST /v1/runner/device-codes/:userCode/deny` | Signed in | | `204` |
| `POST /v1/runner/device-codes/token` | The runner | `{ deviceCode }` | `200 { token, runner }` once, after the approval. Otherwise `400` with `code`: `authorization_pending`, `slow_down` (it polled faster than `interval`), `expired_token` or `access_denied` |

- **The runner shows the code:** "On a computer signed in to Otterflo, open https://app.otterflo.com/runner and enter WDJB-MJHT. This server will be called alex-server." It keeps polling at `interval`.
- **Codes.** `userCode` is 8 letters from `BCDFGHJKLMNPQRSTVWXZ`, shown as `WDJB-MJHT`. `deviceCode` is `ofdc_` plus 43 characters, stored as SHA-256 only. Both live 10 minutes and work once. A person may try 5 codes a minute.
- **The page** (`<WEB_URL>/runner`, `?code=` filled in) shows what asked: its name, system, architecture, version, address and time. It then asks for the workspace, and for **"Just me"** (runs I start, on my own Claude or ChatGPT plan) or **"Acme"** (a team server: routines and teammates' runs on this server's own API keys; owners and admins only). Then **Approve** or **Deny**. It warns: "Only approve a code shown on a server you set up yourself just now."
- **The token** (`ofrn_…`, as every runner token) goes in `/var/lib/otterflo-runner/token` (`0600`). It is never printed.
- `otterflo-runner login --token-file <file>` takes a token made in Settings › Runners, as today, for automation.

### Sandboxes on a server

Today's Docker provider, as a remote runner, runs on any Linux server. What a server needs beyond it:

- this install and sign-in;
- sessions with pause ("Sessions on a server");
- the workspace view ("The workspace's files there");
- plan sign-ins (personal servers);
- updates and health;
- optionally, stronger isolation.

The backends looked at (2026-11-28, public sources):

| Backend | Isolation | Needs | License and state | Fit |
|---|---|---|---|---|
| **Docker (runc)**, today's provider | Namespaces, `cap_drop: ALL`, `no-new-privileges`, read-only root, tmpfs, a network per run | Docker Engine | Apache-2.0 | Works now. The default |
| **Docker with gVisor** (`runsc`) | A user-space kernel between the agent and the host's kernel | One package (`apt install runsc`, registered as a Docker runtime). No KVM: its default platform, systrap, runs on any VPS ([install](https://gvisor.dev/docs/user_guide/install/), [platforms](https://gvisor.dev/docs/architecture_guide/platforms/)) | Apache-2.0, released 2026-11-23 | Recommended hardening, on any VPS. Costs: slower system calls and small-file I/O ([performance](https://gvisor.dev/docs/architecture_guide/performance/)), and tens of MB more memory a sandbox. `docker pause` and host bind mounts through it are to be confirmed (spike 1) |
| **Self-hosted E2B** ("E2B Embed", [e2b-dev/runtime](https://github.com/e2b-dev/runtime/blob/main/embed/README.md)) | Firecracker microVMs, paused with memory | Linux with `/dev/kvm` (bare metal, or nested virtualization: [AWS](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/amazon-ec2-nested-virtualization.html), GCP's `--enable-nested-virtualization`; not on Hetzner Cloud, for example), Docker 27, about 12 GiB of memory, one host by design ([compose](https://github.com/e2b-dev/runtime/blob/main/embed/compose/README.md)) | Apache-2.0; Embed since 2026-09-14 | Same API as E2B Cloud, so the runner's E2B provider works with two addresses (`E2B_API_URL`, and `E2B_SANDBOX_URL` with E2B's sandbox headers, since Embed has no wildcard domain: [reference](https://github.com/e2b-dev/runtime/blob/main/embed/docs/REFERENCE.md)). For teams with KVM hosts. Later |
| Kata Containers 4.x | A VM per container | KVM. Docker through its containerd shim; its installers aim at Kubernetes ([releases](https://github.com/kata-containers/kata-containers/releases)) | Apache-2.0 | Teams on Kubernetes with bare metal. Not one command |
| microsandbox | libkrun microVMs | KVM on Linux; Apple Silicon on macOS ([repo](https://github.com/superradcompany/microsandbox)) | Apache-2.0; 0.8.x, beta, breaking changes | Watch: one command, real VMs, and it runs on Macs too |
| Firecracker directly | microVMs | KVM. We would build the images, networking, jailer and snapshots ourselves; firecracker-containerd is archived (2026-11-10) | Apache-2.0 | No: that is what E2B already is |
| Daytona | Containers | | AGPL-3.0; the repository was archived on 2026-10-03 ([repo](https://github.com/daytonaio/daytona)) | No |
| Sysbox | User namespaces, no VM | No KVM | Apache-2.0 | No: weaker than gVisor |

**Order:**

1. Docker as today, with what's missing above.
2. gVisor as a setting (`SANDBOX_RUNTIME=runsc`): the default on team servers where the script can install it, and offered on personal servers.
3. Self-hosted E2B on KVM hosts, as a team server's backend.
4. Watch microsandbox (which could also bring sandboxes to Macs) and Kata for teams on Kubernetes.

The provider interface (`apps/runner/src/sandbox.rs`) already covers all of them.

### The workspace's files there

**The workspace view, run on the host.** In Docker, the view's daemon can't run inside a sandbox: Docker sandboxes get no devices and no capabilities. So on a server, the runner runs `otterflo-fuse mount` on the host, as `otterflo-view`, one daemon per session. It mounts at `/var/lib/otterflo-runner/views/<sessionId>/mnt`, and the session's container bind-mounts that folder at `/workspace` (with `rslave` propagation, so a daemon started again is seen).

- The container still gets no device and no capability.
- The token file, the control socket, the chunk cache and the draft live on the host, outside the sandbox, which is stricter than inside an E2B VM.
- Write scope, read reporting, revocation every 20 seconds and save-back work as `contracts/workspace-view.md` "Runs" has them. The holes (repo folders) and virtual files (`agentFiles`) are set by the runner.
- **Copy mode** stays for hosts without FUSE (`fuse3` and `user_allow_other`), for the container install, and for Docker Desktop.

A remote runner reports `view: true` in its heartbeat when it mounts the view. **Its storage tokens then grow** to those of a server runner (`contracts/access-token.md`, "Run tokens"): every root the run's person can open, narrowed for a task run to what its whole team can open, and for an already shared chat to what every reader can open; writes only in a task run's folder. Chat runs get tokens too. Today a remote runner gets a task's share root only, and nothing for a chat. This is a security change (open question 7).

**A full copy of the person's files on the server** (the desktop's mirror, run headless) is not in v1. It would be a personal server's "Keep a copy here" later, for speed. A team server never gets one: a mirror can't narrow per run.

### Sessions on a server

Remote runners keep one sandbox per run today. A server gets sessions as server runners have them (`contracts/agent-runs.md`, "Sessions"), with the Docker provider's pause (memory kept) and its paused cap:

- **The context's `session`** is `{ id, key }` for runs on a runner that reports `sessions: true`. The keys are in "The conversation".
- **The runner's records** move from Redis to `sessions.json` in its data folder (`0600`), beside `runs.json`.
- **State.** `POST /v1/runner/sessions/:sessionId/state` (the runner token, its own sessions only; `404` otherwise) takes the body of `/internal/sessions/:sessionId/state`.
- **Evictions.** `POST /v1/runner/sessions/:sessionId/storage-token` mints the token an eviction saves with.
- **Sessions the API ends** reach the runner as work-poll items: `{ type: "session", session: { id, action: "end", reason } }`.
- **Runner restarts.** A runner that starts again keeps its sessions and their paused containers, as server runners do. Runs it was working on still end, as today.

### Plan sign-ins inside its sandboxes

Personal servers only. Anthropic's terms ([legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)) allow "an end user … signing in to the unmodified Claude Code binary with their own Claude subscription, including where a platform hosts Claude Code". They also say "developers may not collect, store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic's own flow". OpenAI's terms say "You may not share your account credentials or make your account available to anyone else" ([terms of use](https://openai.com/policies/terms-of-use/)). A server the person owns, running only their own runs, is the same case as their Mac, and closer to it than a cloud machine.

1. **Signing in happens on the server, at its own terminal:**
   - `sudo otterflo-runner sign-in claude` asks the running service, over its local socket (`/run/otterflo-runner/control.sock`, `0600`), to start a sign-in sandbox for Claude Code with the person's sign-in volume. It then attaches the person's terminal to `claude auth login --claudeai` in it. Claude Code prints its link. The person opens it in their own browser, signs in at claude.ai and pastes the code.
   - `sudo otterflo-runner sign-in codex` runs `codex login --device-auth`. Device codes must be turned on in the person's ChatGPT security settings ([auth](https://learn.chatgpt.com/docs/auth)).
   - **Nothing of a sign-in passes through Otterflo's API.** A sign-in from the web, over stream CP's relayed terminal, is later.
2. **The sign-in persists on that server only,** in a Docker volume per agent (`otterflo-signin-claude-code`, `otterflo-signin-codex`). Only this person's sandboxes mount it, each session keeping its own conversations (Claude Code's `~/.claude/projects`), as CP's boxes do (spike 3 settles the mounts). The runner never reads or writes a file in it. A sandbox's file calls refuse those paths, as a cloud machine's do.
3. **The account probe** is the CLI's own: `claude auth status`, and Codex's `account/read`. It keeps the method, email and plan, and the heartbeat's `accounts` carries them as a Mac's does. Never a token.
4. **Unmodified and unchanged.** The CLI is installed from npm at sandbox start, pinned by Otterflo's lockfile. The agent's environment is a cloud machine's (stream CP, "A run on the machine", step 4): never an API key, base URL, `CLAUDE_CODE_OAUTH_TOKEN` or `CLAUDE_CONFIG_DIR`, and never `CODEX_API_KEY` or `OPENAI_API_KEY`. Stream CP's hardening applies as shared code: commands can't reach the sign-in, and token-shaped text is refused at Otterflo's doors.
5. **The network.** On an `internal` Docker network, a sandbox reaches the agent's own hosts through the runner's registry proxy, as `CONNECT` tunnels to those names on port 443, never decrypted. For Claude Code: `api.anthropic.com`, `claude.ai` and `platform.claude.com`. For Codex: OpenAI's sign-in and API hosts, which spike 3 confirms. The agent gets `HTTPS_PROXY`, and its model calls never touch the model proxy. This is a security change (open question 8).
6. **Sign out** (`sudo otterflo-runner sign-out claude`) runs the CLI's own logout. Removing the server (`DELETE /v1/runners/:id`, or `otterflo-runner logout`) signs out first, then deletes the volumes.
7. **Never** a teammate's run, a routine's, an API key's or an agent's on these sign-ins. A team server never has sign-in volumes: the runner refuses them in workspace mode. Antigravity never runs on a server: the founder's rule keeps it on the person's own Mac.

### What differs from a cloud machine

| | Your server | Your cloud machine (stream CP) |
|---|---|---|
| Hardware and its bill | The person's | Otterflo's E2B, counted as the workspace's sandbox time |
| Who hosts Claude Code | The person, on their own computer | Otterflo ("where a platform hosts Claude Code") |
| Signing in | At the server's own terminal; nothing passes through Otterflo | A terminal relayed through Otterflo, kept only in memory |
| A conversation's box | A container per session, sharing the person's sign-in volume | A namespace box in one VM |
| Agents | Claude Code and Codex | Claude Code |
| The agent's own hosts | Through the runner's tunnels (`CONNECT`, never decrypted) | E2B's `allowOut` by name, pinned |
| Kept for | Until the person signs out or removes the server | 30 days unused |
| Runner | The person's own, untrusted, with run leases | Otterflo's server runners |
| Files | The view on the host, bind-mounted (or a copy) | The view inside each box |

### Updates

- **The heartbeat's answer** gains `{ latestVersion, minVersion }`.
- **Updating itself.** With `RUNNER_AUTO_UPDATE=on` (the default), the runner updates when it is idle: no run at work, and its sessions paused. It downloads the release the server names, checks it as the script does, swaps the binary and lets systemd start it again. The timer checks daily. `otterflo-runner update` does it now.
- **Too old.** A runner below `minVersion` gets no run items from the work poll, and Settings says "alex-server needs an update."

### Health

- **The heartbeat's `health`:** `{ docker: "ok" | "down", runtime: "runc" | "runsc", view: "fuse" | "copy", sessions: true, diskFreeMb, memoryFreeMb, images: { "<harness>": "ready" | "pulling" | "missing" } }`. On a personal server it adds the sign-ins: `accounts`, as a Mac's.
- **Settings › Runners** shows each server with these, and what to do about each problem.
- **`otterflo-runner doctor`** checks, on the server:
  - Docker, and the runtime;
  - FUSE (`/dev/fuse`, `user_allow_other`);
  - outbound HTTPS to the API, and on a personal server to the agents' own hosts;
  - disk space;
  - the images.
  It prints a fix for each problem it finds.

### Starting a run

A team server keeps today's checks (`contracts/remote-runners.md`, "Where a run goes"), plus:

- **`members`:** a member may name it when it is open to them.
- **No `personalSignIn` agents.** An agent with `personalSignIn` is `400` there: "<agent> works only with its own sign-in, which would be shared by everyone's runs on Acme build box. Run it on your own Mac or server." Today such an agent passes the model check there (open question 9).

A personal server's checks are in "Two kinds".

## Keeping a Mac awake

**What the app can do.** A power assertion, `kIOPMAssertPreventUserIdleSystemSleep` (`IOPMAssertionCreateWithName`; no privileges needed, and it works on battery), keeps the Mac from idle sleep. The display may still sleep ([Apple](https://developer.apple.com/documentation/iokit/kiopmassertiontypepreventuseridlesystemsleep)).

- The app holds one, named "Otterflo is running a task for you", with `kIOPMAssertionTimeoutKey` set to the run's `maxMinutes` plus 5 as a backstop.
- It holds it only while the person's setting says to (below), and releases it when the condition ends.
- People see it in Activity Monitor's Energy tab ("Preventing Sleep") and in `pmset -g assertions`.

**What it can't do:**

- **Lid close, the Apple menu, low battery and heat** still put the Mac to sleep: "it is not possible to prevent forced sleep, only delay it" ([QA1340](https://developer.apple.com/library/archive/qa/qa1340/_index.html)).
- **Closed-display mode** keeps a closed MacBook awake only with power, an external display and a keyboard or mouse connected ([Apple](https://support.apple.com/en-us/102555)).
- **`pmset disablesleep` and scheduled wakes need root** (`IOPMSchedulePowerEvent`: "Must be called as root"). The app never uses them.
- **Power Nap isn't for the app's work.** It is not documented to run third-party work, and the app doesn't rely on it.

**The setting**, on D19's card: "Keep this Mac awake for runs". It is `keepAwake` on the Mac's runner row:

| Value | |
|---|---|
| `running_on_power` (the default) | While a run goes here and the Mac is plugged in |
| `running` | While a run goes here, on battery too, until the battery is at 20% |
| `on_power` | Whenever it is plugged in, runs or not: a Mac left at home as a server |
| `never` | |

The card says what it can't do: "Closing the lid still puts it to sleep. Runs then go to alex-server." (naming the next place in the order).

**On sleep and wake.**

- **When macOS announces sleep** (`NSWorkspace.willSleepNotification`, which may delay sleep up to 30 seconds):
  - the app stops its agents' process groups (`SIGSTOP`);
  - it sends a last heartbeat with `state: "sleeping"` and `repoRuns`, so the API can place queued runs elsewhere at once and start the `moveAfterSeconds` clock.
- **On wake** (`didWakeNotification`):
  - it heartbeats `awake` and polls for control items before it continues anything;
  - a run the API stopped or moved meanwhile ends here at once (its process group is killed), so nothing more of it changes files;
  - any other run continues (`SIGCONT`);
  - it shows the notification when runs moved.
- **On quit,** `state: "quitting"` comes before the runs end, as today's "The app quit" row.

## Otterflo's sandboxes

Otterflo provides two places: Otterflo cloud (hosted Otterflo's runners, on E2B) and a person's cloud machine (stream CP). Plans include some sandbox time; past it is overage. This contract fixes what is counted and where limits are checked. It sets no price. Billing, in the `otterflo-cloud` repository, owns the plans, the included time, the overage switch and its cap, as for the other services (`contracts/cloud-services.md`, "Billing hooks").

### What counts

| Counts | Doesn't count (metered only) |
|---|---|
| A run's session sandbox in Otterflo cloud, from its making or waking to its pause or removal | Paused sandboxes and machines (`paused_gib_hours`) |
| A cloud machine while it runs: its runs, and its sign-in terminals | The warm pool, which is Otterflo's own choice |
| | Dependency caches' builds (open question 14) |
| | Anything on a Mac, a person's server, a team's server or a self-hosted server's own runners |

**The unit is `sandbox_seconds`** of a standard sandbox: 2 vCPUs and 2 GiB. A bigger one counts in proportion, by the larger of `vcpus / 2` and `memoryGiB / 2`. Raw `vcpu_seconds` and `memory_gib_seconds` are recorded beside it.

### Usage records

New rows in the billing hooks' usage records: `{ id, instanceId, workspaceId, service, meter, quantity, unit, dimensions, at, ref }`.

| Service | Meters | Unit | `dimensions` |
|---|---|---|---|
| `sandboxes` | `sandbox_seconds`, `vcpu_seconds`, `memory_gib_seconds`, `paused_gib_hours` (daily gauge) | seconds, hours | `kind` (`run`, `machine`, `sign_in`), `size` (`{ vcpus, memoryMb }`), `provider` (`e2b`), `region`, `sessionId` or `machineId`, `runId` when one was working |

- **Who writes them:** hosted Otterflo's runners, one record per sandbox per minute it runs (`ref`: `<sandboxId>:<minute>`, so a retry is stored once), sent to billing beside the model gateway's. Self-hosted servers write none.
- **Who pays:** hosted's records belong to each workspace's plan. A linked server's would belong to its Otterflo account, once the later `sandboxes` service exists.

### Included time and overage

1. **Checked at the door.** When a run is placed on an `otterflo` place (at a start, a reroute or a move), and when a session or machine wakes, the API asks billing: `limits.check(payer, "sandboxes", "sandbox_seconds", 60)`, cached for a minute, as the other services do.
2. **Used up, overage off:** `403 sandbox_time_spent`, "This month's Otterflo cloud time is used up. An owner can turn on extra time in Billing." As a placement, that place is skipped, and the next one is tried.
3. **Used up, overage on:** it goes, and the time counts as overage, up to the owner's cap. A placement onto overage costs ("Billing of a location"), so a person's fallback lands there only as `whenItCosts` allows.
4. **A run that started finishes.** Its `maxMinutes` bounds it. Time past the included time counts as overage, or, with overage off, as the plan's allowance going over by at most one run.
5. **At 80% and 100%**, billing sends `usage.limit` for `sandboxes` (`contracts/cloud-services.md`, "Events from the cloud"), and owners get the Inbox item the other services send.

### What people see

- Run `usage` gains `sandboxSeconds`, for runs on `otterflo` places (null elsewhere).
- `GET /v1/workspaces/:id/usage` gains `sandbox: { includedSeconds, usedSeconds, overageSeconds }` for the month, and `sandboxSeconds` in `totals`, `byTeam`, `byPerson` and `byAgent`.
- Settings › Billing shows the month's time as a percent of the allowance, as the cloud services' usage does (W126's default).

## Settings

| Variable | Default | Where | Meaning |
|---|---|---|---|
| `CLAIM_WITHIN_SECONDS` | `30` | API | How long an away place has to claim a run before it is rerouted |
| `MAX_REROUTES` | `3` | API | |
| `SANDBOX_TIME` | `off` (`on` for hosted) | API and runner | Whether the deployment's own runners use Otterflo's sandbox time (`billing.compute: otterflo`) and write usage records |
| `RUNNER_DEVICE_CODES` | `on` | API | Whether runners may sign in with a code |
| `RUNNER_RELEASES_URL` | Otterflo's release feed | API | Where `/v1/runner/release` and the install script get the runner's builds |
| `SANDBOX_RUNTIME` | `runc` | Runner | `runc` or `runsc`: the Docker runtime its sandboxes use. `runsc` must be a registered Docker runtime, else the runner says so and refuses to start sandboxes |
| `WORKSPACE_VIEW` | `fuse` on a remote runner where the host has FUSE, else `copy` | Runner | On Docker, `fuse` now means the view runs on the host ("The workspace's files there") |
| `RUNNER_AUTO_UPDATE` | `on` | Runner | |
| `RUNNER_DATA_DIR` | `/var/lib/otterflo-runner` when installed by the script, else `~/.otterflo-runner` | Runner | Its token, `runs.json`, `sessions.json`, `sources.json` |

## Guards

| Guard | Where |
|---|---|
| A routine's run, an API key's start or an agent's start never reaches a personal place (`mac:`, `server:`, `machine`), at a start, a reroute or a move | `RunLocationsService.place`, the places' own start checks |
| Placing never changes who pays unless the person's `whenItCosts` and the workspace's `keysFallback` allow it, or the person pressed the button. Every change is recorded (`fallback.billingChanged`, `allowedBy`) | `RunLocationsService.place` |
| A rerouted run is withdrawn from its old place before it is queued at the new one; a late claim answers `409` | `RunLocationsService.reroute`, `RunnersService.claim` |
| Only the run's person moves it, signed in | `RunsController.move` |
| Device codes: stored as SHA-256, 10 minutes, once; approved only in a browser session; a team server's only by owners and admins; rate limited | `RunnerCodesService` |
| A personal server takes only its person's own task and chat runs; a team server never takes a `personalSignIn` agent, and never mounts a sign-in volume | `RunnerTargetsService.server`, the runner's workspace mode |
| The runner never reads or writes a sign-in volume's files, and refuses them in a sandbox's file calls | the runner's plan sign-ins |
| A remote runner's storage tokens grow to the person's narrowed roots only while it reports `view: true`, and a session's token reaches its folder only | `RunStorageService`, the session token route |
| Sessions on a runner are its own: state, tokens and ends for another runner's sessions answer `404` | `RunnerSessionsController` |
| Usage records of sandbox time are written once per sandbox and minute | `ref` |

## Screens

Built in code, matching their neighbors (the founder, 2026-11-28), with screenshots of every state for review:

| Screen | Where | States |
|---|---|---|
| Where your runs go | A new page in the person's own settings, beside This Mac: `<WEB_URL>/w/<slug>/settings/runs` | The order (drag to reorder, each place with its state and billing words), "When the next place costs money", "When a run is going and its place sleeps", empty (Otterflo cloud only), a place turned off by the workspace |
| Run locations (admin) | Settings › Agents, a new section | Which personal places members may use, fallbacks onto the workspace's keys, where Otterflo's runs go |
| The picker | Composer, task Start, routine form | Automatic with its place now, each place with billing, an away place, a place turned off |
| A run's place | Run header, chat, task activity | Rerouted, moved, waiting with offers, waiting with nothing to offer |
| The ask card | Inbox (`run_place`) | Pending, answered, the run ended meanwhile |
| Servers | Settings › Runners (owners and admins), and "Your servers" beside "Your Macs" | Install command, waiting for the code, online, offline, needs an update, a health problem, signed out of Claude Code or Codex, removing |
| The code page | `<WEB_URL>/runner` | Enter the code, what asked, pick workspace and kind, approved, denied, expired, a team server for a member (not allowed) |
| Keep awake | D19's card, the desktop app | The four values, and the line about closing the lid |
| Sandbox time | Settings › Billing and Usage | Under 80%, 80%, used up with overage off, in overage |

## What changes elsewhere

| Contract | Change |
|---|---|
| `contracts/remote-runners.md` | `runners.kind` (`workspace`, `mac`, `server`); `server:<id>` and its checks; device codes; heartbeat `state`, `power`, `repoRuns`, `health`, `view`, `sessions`; sessions on remote runners and their routes; the view's tokens; a team server's `members`; `personalSignIn` refused on team servers; a Mac's `whenAway` becomes the person's run order, and `keepAwake` joins it; `move` generalizes `finish-in-cloud`; "A default runner for a workspace or a team" (Later) becomes `otterfloStarts` and `defaultOrder` |
| `contracts/agent-runs.md` | Run: `location`, `fallback`, `movedFrom`, `waiting`, `sandbox.kind: "server"`, `usage.sandboxSeconds`; `where: "auto"` and `cloud`; events `run.rerouted` and `run.waiting`, and `run.stopped`'s `moved`; session keys per place, `session.missed`, `GET …/sessions`; "Sessions": remote runners get them |
| `contracts/desktop.md` | Keep this Mac awake; `sleeping` and `quitting` heartbeats; stopping agents on sleep, checking on wake; `history` and sessions per chat on Mac runs; D19's "If this Mac sleeps" moves to the run order (the card keeps a shortcut) |
| `contracts/workspace-view.md` | "Runs": on a server's Docker, the daemon runs on the host and the folder is bind-mounted |
| `contracts/access-token.md` | Remote runners' run tokens with the view |
| `contracts/spend.md` | Fallback runs are charged as any run at their place; Usage gains sandbox time |
| `contracts/cloud-services.md` | The `sandboxes` meters; later, a fifth service for linked servers |
| `contracts/routines.md` | `agent.where: "auto"` |
| `contracts/web-addresses.md` | `/runner`, `/w/{ws}/settings/runs`, `/install/runner` |
| `docs/architecture.md` | "Where a run goes": the order and the fallback |

## Building it

Each stream owns its files and keeps edits to shared ones small. Sizes: S about a day, M two or three, L about a week, XL more.

| # | Stream | Owns | Size | After |
|---|---|---|---|---|
| 0 | **Spikes** (no product code; a scratch branch) | | M | |
| 1 | **Placement (API):** run orders, the workspace's settings, `auto` and `cloud`, placing, the reroute sweep, `move`, `location`, `fallback`, `waiting`, the two events, the Inbox kind, `runners.kind` | `apps/api/src/run-locations/**` (new module); one call each in `src/runs/services/runs.service.ts` (`prepare`) and `src/routines/services/routines.service.ts` (`agentFor`), both hot spots; `src/runners/services/runner-sweeps.service.ts`; a migration | L | |
| 2 | **Servers (API):** `server:<id>` and its checks, device codes, the release route, the install script route, heartbeat fields, `members`, `personalSignIn` on team servers | `apps/api/src/runner-codes/**` (new), `src/runners/**` (shared with MX's Mac code: `lib/runner-types.ts` gains the kind), a migration | L | |
| 3 | **Sessions and the view on remote runners (runner and API):** `sessions.json`, the session routes and poll items, the host view, the widened tokens, `SANDBOX_RUNTIME` | `apps/runner/src/remote/sessions.rs` and `apps/runner/src/host_view.rs` (new); small edits to `docker.rs` (runtime, bind mount), `sessions.rs` (a store seam), `remote/mod.rs`, `config.rs` (hot spots); `apps/api/src/runners/controllers/runner-sessions.controller.ts` (new); `src/runs/services/run-storage.service.ts` | XL | 0 (spikes 1, 2) |
| 4 | **Plan sign-ins on personal servers (runner):** sign-in volumes, the local `sign-in` and `sign-out`, the probes, the agents' tunnels, the CLIs at sandbox start on Docker, the hardening shared with CP | `apps/runner/src/plan_signin/**` (new); small edits to `registry_proxy.rs` and `agent_install.rs` | L | 3; CP's hardening code |
| 5 | **Install, login, updates, doctor:** the script, `login` with a code, systemd units, signed releases and published images, `update`, `doctor` | `apps/runner/src/cli/**` (new), `scripts/install-runner.sh` (new), a release workflow (new) | L | 2 |
| 6 | **Desktop:** keep awake, the sleep and wake handling, `repoRuns`, `history` and sessions per chat | `apps/desktop/src-tauri/src/mac_runs/power.rs` (new); small edits to `mac_runs/mod.rs`, `client.rs` and `run.rs` (MX's files) | M | 1 (the heartbeat fields); MX's agents |
| 7 | **Sandbox time:** the runner's records, the checks at placement and wake, run usage, the Usage fields; the meters in the `otterflo-cloud` repository | `apps/api/src/sandbox-time/**` (new), `apps/runner/src/sandbox_time.rs` (new), one hook in `sessions.rs` and one in CP's machine code | M | 1; CP's machines; the cloud's billing |
| 8 | **Web:** the screens above | `apps/web/src/features/run-locations/**` (new), `features/runners/**` (shared), a line each in `router.tsx` and `settings-layout.tsx` | L | 1, 2 |
| 9 | **Self-hosted E2B as a team server's backend:** `SANDBOX_PROVIDER=e2b` in remote mode, `E2B_SANDBOX_URL` made a supported setting, the proxies' addresses for self-hosters, templates on Embed | `apps/runner/src/remote/mod.rs`, small edits to `e2b.rs`; `docs/self-hosting/sandboxes.md` (new) | M | 3, spike 4 |
| 10 | **Integration and live checks** (PINT): e2e for placing, rerouting, moving, device codes and server runs with the scripted adapters; `make smoke`; live sign-ins on a real server only with the founder's yes | `apps/api/test/run-locations*.e2e-spec.ts` (new) | M | all |

**In parallel:** 1 and 2 right away; 3 after the spikes; then 4, 5 and 8; 6 beside 1; 7 once CP's machines land; 9 last.

**The spikes (0):**

1. **gVisor:** Docker with `runsc` running today's sandbox: `cap_drop`, read-only root, tmpfs, a network per run, `docker pause` and unpause, ACP over stdio, the registry proxy, and `npm ci`, `git clone` and `cargo build` timed against runc.
2. **The view on the host:** `otterflo-fuse` mounted on the host and bind-mounted into runc and runsc containers. Check reads, writes to the draft, save-back, revocation, the daemon started again (`rslave`), and what a container sees when the daemon dies.
3. **Plan sign-ins in Docker:** where Claude Code and Codex keep their sign-in on Linux, the volume's mounts with a per-session `~/.claude/projects`, both CLIs through the `CONNECT` tunnels, and OpenAI's hosts. No real sign-in without the founder's yes: the files' places and the tunnels are checked with signed-out CLIs.
4. **Self-hosted E2B:** Embed on a KVM host, with the runner pointed at it (`E2B_API_URL`, `E2B_SANDBOX_URL`). Check that its sandboxes reach the runner's proxies, pause and resume, and the templates' builds.
5. **The Mac:** the assertion, `willSleep` and `didWake` in a scratch build of the app. Measure how long after `willSleep` the last heartbeat lands.

**What depends on the other builders:**

- **CP:** the cloud machine as a place (`machine`, `plan` and `otterflo`); moving onto it (CP's "Not in v1" lists Finish in Otterflo cloud onto the machine); the hardening that streams 4 and 7 share; machine time for stream 7.
- **MX:** which agents a Mac runs decides which can fall back where. Stream 6 edits `mac_runs`, which MX owns. D19's "If this Mac sleeps" row becomes a shortcut to the run order.
- **SEAM:** `agentFiles` and one `otterflo` MCP server reach every place, a server's host view included (SEAM's stream 10 for the runner). SEAM's "Handing a session over" sketch matches `move` with a handoff note. A local session in the person's own terminal is not a place: nothing here routes it.
- **PINT:** stream 10.

**Tests.** Unit tests beside each file (`__tests__`; Rust in-file and in `tests/`). The e2e tests use the scripted adapters and fake models, with the runner played over HTTP as `remote-runners.e2e-spec.ts` does. The desktop's power code is tested behind a trait with a fake clock and fake sleep notices. No paid model or API calls, and no real Claude or ChatGPT sign-in.

## Open questions for the founder

Each with my recommendation.

1. **Mid-run moves by default** (`whenAway: move` after 2 minutes, except a Mac run with repo changes, which asks). **Recommended:** yes. It is the automatic fallback you asked for, and the repo exception keeps unpushed work from forking.
2. **Fallbacks that cost wait by default** (`whenItCosts: wait`), with "Ask me" and "Go ahead within my budget" one setting away. **Recommended:** yes: never a surprise bill.
3. **A busy Mac** (online, every slot taken) waits instead of falling back. **Recommended:** yes for v1. A "When busy, use the next place" switch can come later.
4. **Places picked by name don't reroute before they start;** only Automatic does. **Recommended:** yes. A person who picked their Mac meant it.
5. **The admin's `keysFallback`,** default `within_budget`, with `never` for workspaces that want plan runs never to touch their keys. **Recommended:** yes.
6. **gVisor:** the default on team servers where the script can install it, offered on personal servers, and `runc` otherwise. This changes the sandboxes' runtime, so it needs your yes. **Recommended:** yes.
7. **The view on servers:** the daemon on the host, bind-mounted, with no device or capability in the container, and remote runners' storage tokens grown to the person's narrowed roots while they mount the view. Two security changes. **Recommended:** yes. Without them, server runs see only a task's folder and chats see nothing.
8. **The agents' own hosts through the runner's tunnels** for plan runs on personal servers (Anthropic's three hosts; OpenAI's to confirm). A network change for those sandboxes only. **Recommended:** yes.
9. **`personalSignIn` agents refused on team servers.** Today such an agent passes the model check there, so whoever signed in on that machine would serve everyone's runs. **Recommended:** yes: it closes an account-sharing gap.
10. **Device codes for runners:** a new sign-in route without a session, rate limited, and the `/runner` page. A security change. **Recommended:** yes, with the page showing what asked and the warning.
11. **Sign-ins on a personal server at its own terminal first;** a web sign-in over CP's relayed terminal later. **Recommended:** yes. Nothing of the sign-in passes through Otterflo.
12. **Repos and secrets on servers.** Not in v1. Next would be checkouts through a git relay with tokens for one run (never a GitHub token on the server), and secrets only on team servers an owner marks trusted. **Recommended:** repos next, after stream 3; secrets later.
13. **"Keep this Mac awake for runs"** defaults to while runs go on power. Never `pmset` and never root. **Recommended:** yes.
14. **Sandbox time:** one unit (a 2 vCPU, 2 GiB sandbox-second); paused time, the warm pool and dependency-cache builds not counted against plans; running runs finish when the time runs out. **Recommended:** yes.
15. **E2B's written consent.** E2B's terms ask for it before reselling its service, or offering it to third parties. Get it before overage is sold, and before linked servers get Otterflo's sandboxes. **Recommended:** ask E2B now; it gates stream 7's overage and the later `sandboxes` service.
16. **Self-hosted E2B** is documented for teams with KVM hosts (stream 9), not the one-command path. **Recommended:** yes. Most rented VPSes have no KVM.
17. **Antigravity stays on the Mac** (your earlier rule), even on a person's own server. **Recommended:** yes.

## Not in v1

- Laptops other than Macs; a personal server on macOS.
- A headless full copy of the person's files on their server ("Keep a copy here").
- Signing in to a server's agents from the web.
- Repos, secrets and data sources on personal servers; repos and secrets on team servers.
- Linked self-hosted servers using Otterflo's sandboxes (a fifth Otterflo Cloud service, `sandboxes`: an E2B-compatible gateway at `cloud.otterflo.com` holding Otterflo's E2B key, with the server's own runner in charge).
- Sandboxes on a Mac itself (microsandbox, or Apple's virtualization).
- Self-hosted E2B on more than one host; Kata and Kubernetes for team servers.
- Falling back when a place is busy; moving a run that is waiting for an approval card.
