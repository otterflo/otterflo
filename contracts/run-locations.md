# Run locations

**Status: Proposed 2026-11-28 (stream RL: contract and research only, nothing built). The founder answered its questions the same day ("Decided"), and stream 0's spikes ran the same day ("What the spikes found"). It stays Proposed until the last two checks report: self-hosted E2B on a KVM host, and one real sign-in in a profile.** The founder's direction, 2026-11-28: "I want to support on my Mac, any server if they want to run it on their own servers, or on a sandbox we provide." A run goes to one of three locations: the person's laptop, a server (the person's own or a team's), or Otterflo's sandboxes. Each person sets an order. A run whose first location is asleep or offline goes to the next one, and it never moves from the person's plan to someone's money unless they allowed that beforehand.

It builds on remote runners and a person's Mac (`contracts/remote-runners.md`), runs, sessions, E2B and a person's cloud machine (`contracts/agent-runs.md`), Run my tasks on this Mac (`contracts/desktop.md`), the workspace view (`contracts/workspace-view.md`), the generated files and one MCP server everywhere (`contracts/agents-anywhere.md`), spend (`contracts/spend.md`) and Otterflo Cloud's billing hooks (`contracts/cloud-services.md`). Those contracts have one-line pointers here until this is built.

The rules above everything else:

1. **Only runs a person starts themselves use their own plan** (Claude, ChatGPT, Google), and only through a sign-in that is theirs alone: on their Mac, their own server, their cloud machine, or their own profile on a team's server ("Profiles on a team server"). One login never serves anyone else's runs. Routines, teammates' runs, and starts made with an API key or by an agent over MCP use API keys, on a team's server or in Otterflo cloud.
2. **Who pays never changes silently.** Every location says whether a run there uses the person's plan or API keys, and whether it uses a computer the person or team runs or Otterflo's sandbox time ("Billing of a location"). A fallback that would start costing money happens only when the person allowed it beforehand; otherwise the run waits, and the person can move it with one tap.
3. **Otterflo never touches a plan's sign-in,** wherever it lives. The agent's own CLI signs in through its maker's own flow, on the machine it runs on, and Otterflo keeps only the method, email and plan it reports.
4. **A run that moved says so:** in the run, its chat or task, and, when someone has to decide, the Inbox.
5. **Admins set the bounds:** which locations people may use, whether fallbacks may spend the workspace's money, and where Otterflo's own runs go.

## Decided (2026-11-28)

The founder answered the open questions on the decisions page. Each is applied below.

| # | Question | Answer |
|---|---|---|
| 1 | Moving a working run when its place goes away | **Move after 2 minutes**; a Mac run with repo changes asks first |
| 2 | Fallbacks that cost | **Wait by default** |
| 3 | A busy Mac | **Waits** |
| 4 | Rerouting before a run starts | **Only Automatic reroutes** |
| 5 | Fallbacks onto the workspace's keys | **Admins can block them** (`keysFallback`) |
| 6 | gVisor | **Yes:** the default on team servers (a security change, approved) |
| 7 | The view's daemon on the server's host, and wider storage tokens for remote runners | **Yes** (security changes, approved) |
| 8 | Sandboxes on personal servers reach the agents' own hosts through the runner | **Yes** (a security change, approved) |
| 9 | Personal-plan agents on team servers | **Allowed, per person** (not refused): each teammate signs in their own account in a profile of their own, used by their own runs only ("Profiles on a team server"). The lead is confirming the shape with the founder; until then, this is the design. One login serving everyone's runs stays out: a reserved setting, off and unbuilt ("One shared login") |
| 10 | The public device-code route and the `/runner` page | **Yes** (a security change, approved) |
| 11 | Signing in on a personal server | **At the server's own terminal first** |
| 12 | Repos and secrets on servers | **In v1** ("Repos on a server", "Secrets on a server") |
| 13 | Keeping a Mac awake | **While runs go and it is plugged in** |
| 14 | Sandbox time | **One standard unit** |
| 15 | E2B's written consent for resale | **Later:** a step before pricing, not before building |
| 16 | Self-hosted E2B | **Documented for KVM hosts only** |
| 17 | Antigravity | **Mac only** |

## The three locations

| Location | Place | `where` | Whose | Agents (v1) | Status |
|---|---|---|---|---|---|
| **Your laptop** | Your Mac | `mac:<id>` | Its person | Claude Code and Codex; Antigravity for chats the person types | Built (`contracts/remote-runners.md`, "A person's Mac") |
| **A server** | Your server | `server:<id>` (new) | Its person | Claude Code and Codex, signed in on that server | New ("A personal or team server") |
| | A team's server | `runner:<id>` | The workspace | What its images hold, on its own keys; Claude Code and Codex on a teammate's own plan through their own profile | Built as remote runners; extended below |
| **Otterflo's sandboxes** | Otterflo cloud | `cloud` (new: the deployment's own runners; `docker` and `hosted` keep meaning the same) | The deployment | Every verified agent | Built |
| | Your cloud machine | `machine` | Its person | Claude Code | Built (stream CP, `contracts/agent-runs.md`, "A person's cloud machine"): listed in `/places` for its person once set up, added to their order before Otterflo cloud, and a working run moves onto it under a start's rules (their own machine, signed in, not off; never a routine's run) |

- **Screens name the place itself:** "Alex's MacBook Pro", "alex-server", "Acme build box", "Otterflo cloud", "Your cloud machine". They don't say "runner" or "sandbox" to members.
- **Laptops are Macs in v1**, because the desktop app is. Windows and Linux laptops come with the app.
- On a self-hosted server, "Otterflo cloud" is that server's own runners, on Docker or the server's own E2B team. Nothing there uses Otterflo's sandbox time unless the server is linked to the later `sandboxes` service ("Otterflo's sandboxes").

### Billing of a location

The API computes these two fields for every place. Clients never set them.

| Field | Value | Where |
|---|---|---|
| `billing.model` | `plan` | The person's own plan pays the model: their Mac, their server, their cloud machine, or their own profile on a team's server. A team's server is `plan` for a person and an agent they have a signed-in profile for there, and `keys` for everything else, so a place's billing is computed for the agent and the person asking (`GET …/places?agent=`) |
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
- **Busy isn't away.** A place that is online but full (it polls with `runs=0`) gets no fallback: the run waits for a free slot (decided).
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
| Agents | Claude Code and Codex, signed in on it ("Plan sign-ins") | The agents whose images it has, on its own keys. Claude Code and Codex on a teammate's own plan, through that teammate's own profile ("Profiles on a team server") |
| Models and money | The person's plan. No model proxy, no budgets, no slices; `costCents` is stored as 0 | Its own keys, with budgets and slices; a run through someone's profile is their plan, as on their own server |
| Sign-ins | The person's own, in a profile on that server that only their sandboxes mount | One profile per teammate who signs in, each used by that person's own runs only. Never one login for everyone ("One shared login") |
| Data sources | None | As today |
| Repos, secrets | In v1 ("Repos on a server", "Secrets on a server") | In v1, the same |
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
6. **Pulls the sandbox images** for its agents. Otterflo publishes them without Claude Code or Codex inside: those install once per pinned version into a read-only tools volume on the server ("Plan sign-ins inside its sandboxes", step 2), from Otterflo's lockfiles, as E2B sandboxes install them at start (`contracts/agent-runs.md`, "Claude Code at sandbox start").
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
| **Docker with gVisor** (`runsc`) | A user-space kernel between the agent and the host's kernel | One package (`apt install runsc`, or the release tarball with its `gvisor-bin` folder, registered as a Docker runtime). No KVM: its default platform, systrap, runs on any VPS ([install](https://gvisor.dev/docs/user_guide/install/), [platforms](https://gvisor.dev/docs/architecture_guide/platforms/)) | Apache-2.0; release-20261116.0 tested | The default on team servers (decided). Today's flags, per-run internal networks, `docker pause`, stdio and bind mounts all work; network aliases don't resolve, so names are pinned; small-file work is several times slower ("What the spikes found"). Required for profiles: CP's hardening works only under it |
| **Self-hosted E2B** ("E2B Embed", [e2b-dev/runtime](https://github.com/e2b-dev/runtime/blob/main/embed/README.md)) | Firecracker microVMs, paused with memory | Linux with `/dev/kvm` (bare metal, or nested virtualization: [AWS](https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/amazon-ec2-nested-virtualization.html), GCP's `--enable-nested-virtualization`; not on Hetzner Cloud, for example), Docker 27, about 12 GiB of memory, one host by design ([compose](https://github.com/e2b-dev/runtime/blob/main/embed/compose/README.md)) | Apache-2.0; Embed since 2026-09-14 | Same API as E2B Cloud, so the runner's E2B provider works with two addresses (`E2B_API_URL`, and `E2B_SANDBOX_URL` with E2B's sandbox headers, since Embed has no wildcard domain: [reference](https://github.com/e2b-dev/runtime/blob/main/embed/docs/REFERENCE.md)). For teams with KVM hosts. Later |
| Kata Containers 4.x | A VM per container | KVM. Docker through its containerd shim; its installers aim at Kubernetes ([releases](https://github.com/kata-containers/kata-containers/releases)) | Apache-2.0 | Teams on Kubernetes with bare metal. Not one command |
| microsandbox | libkrun microVMs | KVM on Linux; Apple Silicon on macOS ([repo](https://github.com/superradcompany/microsandbox)) | Apache-2.0; 0.8.x, beta, breaking changes | Watch: one command, real VMs, and it runs on Macs too |
| Firecracker directly | microVMs | KVM. We would build the images, networking, jailer and snapshots ourselves; firecracker-containerd is archived (2026-11-10) | Apache-2.0 | No: that is what E2B already is |
| Daytona | Containers | | AGPL-3.0; the repository was archived on 2026-10-03 ([repo](https://github.com/daytonaio/daytona)) | No |
| Sysbox | User namespaces, no VM | No KVM | Apache-2.0 | No: weaker than gVisor |

**Order:**

1. Docker as today, with what's missing above.
2. gVisor as a setting (`SANDBOX_RUNTIME=runsc`): the default on team servers, and required for profiles there; offered on personal servers, and the default on one where plan sign-ins are used, since CP's hardening needs it. Under `runsc` the runner pins its proxies' names in each sandbox's `/etc/hosts` (`extra_hosts`, with their addresses on the run's network), because Docker's embedded DNS doesn't answer through gVisor's network stack.
3. Self-hosted E2B on KVM hosts, as a team server's backend.
4. Watch microsandbox (which could also bring sandboxes to Macs) and Kata for teams on Kubernetes.

The provider interface (`apps/runner/src/sandbox.rs`) already covers all of them.

### The workspace's files there

**The workspace view, run on the host.** In Docker, the view's daemon can't run inside a sandbox: Docker sandboxes get no devices and no capabilities. So on a server, the runner runs `otterflo-fuse mount` on the host, as `otterflo-view`, one daemon per session. It mounts at `/var/lib/otterflo-runner/views/<sessionId>/mnt`, and the session's container bind-mounts the session's folder (`…/views/<sessionId>`) with `rslave` propagation, so a daemon started again is seen there without a new container. `views` is its own shared mount, as `rslave` needs.

- **The mount point is `0700`, owned by `otterflo-view`.** While the daemon is alive, the view's own modes apply (`allow_other`). When it dies, the agent gets `ENOTCONN`, and once it is unmounted, `EACCES`: never an empty folder it could take for a workspace whose files were deleted. The runner's liveness check stops the run either way (`contracts/workspace-view.md`, "A run with the view", step 4).
- The container still gets no device and no capability.
- The token file, the control socket, the chunk cache and the draft live on the host, outside the sandbox, which is stricter than inside an E2B VM.
- Write scope, read reporting, revocation every 20 seconds and save-back work as `contracts/workspace-view.md` "Runs" has them. The holes (repo folders) and virtual files (`agentFiles`) are set by the runner.
- **Copy mode** stays for hosts without FUSE (`fuse3` and `user_allow_other`), for the container install, and for Docker Desktop.

A remote runner reports `view: true` in its heartbeat when it mounts the view. **Its storage tokens then grow** to those of a server runner (`contracts/access-token.md`, "Run tokens"): every root the run's person can open, narrowed for a task run to what its whole team can open, and for an already shared chat to what every reader can open; writes only in a task run's folder. Chat runs get tokens too. Today a remote runner gets a task's share root only, and nothing for a chat. A security change, approved by the founder on 2026-11-28.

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

On a personal server, and in each teammate's own profile on a team server ("Profiles on a team server"). Anthropic's terms ([legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)) allow "an end user … signing in to the unmodified Claude Code binary with their own Claude subscription, including where a platform hosts Claude Code". They also say "developers may not collect, store, or intermediate Claude.ai credentials or session tokens — sign-in to a Claude account must complete through Anthropic's own flow", and they don't allow routing "requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users". OpenAI's terms say "You may not share your account credentials or make your account available to anyone else" ([terms of use](https://openai.com/policies/terms-of-use/)). A sign-in that is one person's alone, used only by runs that person starts, is the same case as their Mac.

**A profile** is one person's sign-ins on one server. A personal server has one, its person's. A team server has one for each teammate who signs in there.

| | |
|---|---|
| Its user | A host user id of its own, from a range the install script reserves (`PROFILE_UID_BASE`, default 200000, one id per profile). Never the runner's id, never another profile's, never reused while its folders exist |
| Its folders | `/var/lib/otterflo-runner/profiles/<profileId>/` (`0700`, owned by that id; the `profiles` folder is `0711` root's): `claude-code/` and `codex/`, the CLIs' own config folders, and `sessions/<sessionId>/`, each session's own conversations (Claude Code's `~/.claude/projects`) |
| Its sandboxes | Every sandbox of that person's plan runs runs as the profile's id, with its agent's folder mounted at the CLI's own config place and the session's folder over `~/.claude/projects`, and nothing of any other profile |
| What reads it | Only the CLI, in that person's sandboxes. The runner's own user can't (another id, `0700`), and its code never reads or writes a file there; a sandbox's file calls refuse those paths, as a cloud machine's do |

1. **Signing in is the person's own:**
   - **On a personal server, at the server's own terminal** (decided): `sudo otterflo-runner sign-in claude` asks the running service, over its local socket (`/run/otterflo-runner/control.sock`, `0600`), to start a sign-in sandbox in the profile, and attaches the terminal to `claude auth login --claudeai` in it. Claude Code prints its link; the person opens it in their own browser, signs in at claude.ai and pastes the code. `sudo otterflo-runner sign-in codex` runs `codex login --device-auth` (device codes must be on in the person's ChatGPT security settings: [auth](https://learn.chatgpt.com/docs/auth)). Nothing of it passes through Otterflo's API.
   - **On a team server, from the web,** because teammates have no shell there, and a sign-in must never pass through someone else's terminal: the code a person pastes would be on another person's screen. Stream CP's relayed terminal ("Signing in", `contracts/agent-runs.md`) is extended to remote runners ("Profiles on a team server").
2. **The CLI is pinned and unmodified.** Docker sandboxes can't run the runner's own commands as root, so instead of installing at each sandbox's start, as on E2B, the runner installs each pinned version once per server: into a volume of its own (`otterflo-tools-claude-code-<version>`, `npm ci` from Otterflo's lockfile in a helper container, through the registry proxy). It mounts that volume read only in sandboxes. It is installed on that server as npm would install it there; nothing is redistributed.
3. **The account probe** is the CLI's own: `claude auth status`, and Codex's `account/read`. It keeps the method, email and plan, which go in the heartbeat's `accounts` (a personal server) or the profile's row (a team server). Never a token.
4. **The agent's environment** is a cloud machine's (stream CP, "A run on the machine", step 4): never an API key, base URL, `CLAUDE_CODE_OAUTH_TOKEN` or `CLAUDE_CONFIG_DIR`, and never `CODEX_API_KEY` or `OPENAI_API_KEY`. Secrets with those names are left out.
5. **Hardening, as CP's, needs gVisor.** Stream CP's code runs every command Claude Code runs in a namespace where the config folder is empty and only the command's own processes exist, and refuses token-shaped text at Otterflo's doors. Under `runsc` that works with today's flags; under `runc`, Docker's seccomp profile refuses the user namespace it needs, and loosening seccomp and `/proc`'s masked paths for it is not an option ("What the spikes found"). So **profiles on a team server need `runsc`**, and a personal server with plan sign-ins defaults to it. A personal server on `runc` still runs its person's plan runs, without the hardening, and says so: "Commands Claude Code runs here can read its sign-in. Turn on gVisor to keep them from it."
6. **The network** (decided): on an `internal` Docker network, a sandbox reaches the agent's own hosts through the runner's registry proxy, as `CONNECT` tunnels to those names on port 443, never decrypted. For Claude Code: `api.anthropic.com`, `claude.ai` and `platform.claude.com`. For Codex: OpenAI's sign-in and API hosts, to be listed when its sign-in is tried for real (unverified). The agent gets `HTTPS_PROXY`, and its model calls never touch the model proxy.
7. **Sign out** runs the CLI's own logout (`sudo otterflo-runner sign-out claude`, or Sign out on the profile's row). Forgetting a profile, removing the server (`DELETE /v1/runners/:id`, or `otterflo-runner logout`), or the person leaving the workspace signs out first, then deletes the profile's folders.
8. **Never** a routine's run, a teammate's, an API key's or an agent's on a profile. A run mounts only the profile of the person it acts for, and only for a run that person started themselves. Antigravity never runs on a server: the founder's rule keeps it on the person's own Mac.

### Profiles on a team server

Decided 2026-11-28 ("Allow it"), in this shape until the lead confirms it with the founder: **each teammate signs in their own account, in a profile of their own, used by their own runs only.**

| Method and path | Who | Body | Returns |
|---|---|---|---|
| `GET /v1/runners/:runnerId/profiles/mine` | Any member who may send runs to that server | | `200 { profile }`, or `null`: `{ id, agents: [{ harness, signIn, account: { method, email, plan } }], lastUsedAt, createdAt }` |
| `POST /v1/runners/:runnerId/profiles/mine` | The same, while the server has `profiles: true` | | `201` Profile; `200` with the one the caller has |
| `POST /v1/runners/:runnerId/profiles/mine/sign-in` | Its person | `{ agent: "claude-code" \| "codex" }` | `201 { terminal: { id, expiresAt } }`: the relayed sign-in terminal. `409` while one is open, or when that agent is signed in already |
| `POST /v1/runners/:runnerId/profiles/mine/sign-out` | Its person | `{ agent }` | `202` |
| `DELETE /v1/runners/:runnerId/profiles/mine` | Its person | | `202`: Forget my profile here. Runs going on it end first |
| `GET /v1/runners/:runnerId/profiles` | Owners and admins | | `200 [{ person: { userId, name }, agents: [{ harness, signIn }], lastUsedAt }]`: that profiles exist and whether they are signed in. Never an email or a plan: those are the person's own |
| `DELETE /v1/runners/:runnerId/profiles/:profileId` | Owners and admins | | `202`: removes someone's profile, signing it out first. The person is told |

All of them need a signed-in person in a browser or desktop session. An API key or a run token gets `403`.

- **The server's switch:** `profiles` on a team server (owners and admins; default `true`). It needs `runsc`: on `runc` the server reports `profiles: false`, and turning it on is `400`, "Profiles need gVisor on Acme build box. Run `sudo otterflo-runner runtime runsc` there."
- **Signing in from the web.** The profile's row (Settings › Runners, the server, "Your plan here") opens CP's relayed terminal, which now reaches remote runners too:
  - the API puts `{ type: "terminal.open", profileId, agent, terminalId }` in the runner's work poll (ids only);
  - the runner starts a sign-in sandbox in the profile, running only `claude auth login --claudeai` (or `codex login --device-auth`), in a pseudo-terminal;
  - it connects back for the two streams at `/v1/runner/terminals/:terminalId` (the runner token, that terminal only).
  The bytes stay in memory, as CP's do: never in an event, a log or a store. The terminal closes after 10 minutes, when the person closes it, or when the command exits.
- **Which runs use it:** the person's own task and chat runs that they start themselves, signed in, with Claude Code or Codex, on that server, when their profile has that agent signed in. Those runs are `billing.model: plan`: no money, `costCents` 0, "Your Claude plan". Everything else on the server (routines, teammates' runs for others, API keys, agents over MCP, and the person's own runs with other agents) uses the server's keys.
- **What keeps one person's sign-in from another's runs** (each checked in stream 0, "What the spikes found"):
  1. separate profile user ids and `0700` folders, so even a profile mounted by mistake into someone else's sandbox can't be read;
  2. a sandbox per session, each with its own process namespace, so no other person's process, environment or memory is visible;
  3. a network per run, so sandboxes can't reach each other;
  4. gVisor, between the sandbox and the host's kernel, which is shared by every profile;
  5. CP's hardening inside each sandbox, so even the person's own agent's commands can't read their sign-in.
- **A profile ends** when its person forgets it, an owner or admin removes it, the person leaves the workspace or can no longer send runs to that server, the server turns `profiles` off or is removed, or after `PROFILE_RETENTION_DAYS` (default 30) unused. It signs out first, then its folders are deleted.

### One shared login (reserved; off; not built)

`PLAN_SHARED_LOGIN` is reserved for one login on a team server serving everyone's runs. **It is off, and nothing reads it.** The runner refuses to start with any value but `off`: "PLAN_SHARED_LOGIN is reserved and not built." It would make one person's plan answer other people's requests, which the terms quoted above don't allow ("route requests through … plan credentials on behalf of their users"; "make your account available to anyone else"). Building it needs the founder's yes and counsel's. It is named here so the switch, if it ever exists, is one clearly marked setting and nothing else.

### What differs from a cloud machine

| | Your server | Your cloud machine (stream CP) |
|---|---|---|
| Hardware and its bill | The person's | Otterflo's E2B, counted as the workspace's sandbox time |
| Who hosts Claude Code | The person, on their own computer | Otterflo ("where a platform hosts Claude Code") |
| Signing in | A personal server: at its own terminal, nothing through Otterflo. A team server's profile: the relayed terminal, kept only in memory | A terminal relayed through Otterflo, kept only in memory |
| A conversation's box | A container per session, running as the person's profile id and mounting only their profile | A namespace box in one VM |
| Agents | Claude Code and Codex | Claude Code |
| The agent's own hosts | Through the runner's tunnels (`CONNECT`, never decrypted) | E2B's `allowOut` by name, pinned |
| Kept for | A personal server: until the person signs out or removes it. A team server's profile: 30 days unused | 30 days unused |
| Runner | The person's own, untrusted, with run leases | Otterflo's server runners |
| Files | The view on the host, bind-mounted (or a copy) | The view inside each box |

### Repos on a server

Decided for v1. A task run on a server works on a checkout of its folder's repos, as in Otterflo cloud (`contracts/github.md`, "Checkouts"), **through the deployment's own git proxy**, as E2B sandboxes reach it. No GitHub token or upstream header ever reaches the server.

- **The context's `repos`** stops being `[]` for remote runners. Each repo comes with the git proxy's public address (`GIT_PROXY_PUBLIC_URL`) and the run's `ofg_` token for it. The server's runner clones and fetches through that address, and its sandbox reaches it through the runner's registry proxy as a `CONNECT` tunnel (one more allowed name).
- **Every rule stays in the trusted proxy:** fetches from its mirror, pushes to the run's branch only, each push a `git_push` approval, the lease on what the branch was, and the end of run's commit and push (`contracts/agent-runs.md`, "Git proxy"). A server can't skip an approval: it never holds anything that could push.
- **The proxy takes tokens for remote runs too.** Today it takes a token only for a run active in its own runner. It now also asks the API whether the run is active and held by a remote runner's lease (`GET /internal/runs/:runId/github/remote`, cached for a minute).
- **Without `GIT_PROXY_PUBLIC_URL`** (a self-hosted server that never set it), servers' runs keep `repos: []`, and a task with repos is refused there: "alex-server can't check repos out: this Otterflo server's git proxy has no public address." Hosted Otterflo has the address already, for E2B.
- **Pull requests** open through the API at the run's end, as for any run.
- **Not on servers in v1:** dependency caches. A run installs its repos' dependencies itself, and the session keeps them for its next run.
- **A Mac is unchanged:** a workspace folder's repos are the person's own git clones.

### Secrets on a server

Decided for v1. A server's runs get secrets as cloud runs do (`contracts/secrets.md`): the same scopes, `uses`, ask cards, masking and audit.

- **The route:** `POST /v1/runner/runs/:runId/secrets`, with the run's lease, mirrors `/internal/runs/:runId/secrets`. It gives the values for that run alone, right before its sandbox starts, and records each one as a use.
- **Whoever controls a server's host can read its runs' secrets.** A value in a sandbox's environment is readable from the host. So owners choose where secrets may go: the workspace setting `secretsOnServers` (owners only):
  - `team` (the default): team servers, which the workspace's owners and admins install;
  - `all`: personal servers too;
  - `none`.
- **A secret that may not go to the run's server** is left out and named in the instruction, as other refusals are: "Not given: STRIPE_SECRET_KEY (Acme doesn't send secrets to personal servers)."
- **Masked twice.** The server's runner masks values as every runner does. The API masks the events it takes from a remote runner again, with the values it sent that run, because a remote runner isn't trusted to.
- **Never a model or plan credential.** Secrets named `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_BASE_URL`, `CLAUDE_CODE_OAUTH_TOKEN`, `CODEX_API_KEY` or `OPENAI_API_KEY` are left out of a plan run, as on a cloud machine.
- **A Mac still gets none.** Secrets reach sandboxes only, and a Mac run has none.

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
- **A plan run goes through the starting person's own profile.** Claude Code or Codex, started by the person themselves (signed in, not an API key or an agent), uses their profile on that server when it has that agent signed in. Otherwise it runs on the server's keys, as today.
- **Agents that work only with their own sign-in** (`personalSignIn`: Cursor, Kiro, …) aren't in profiles in v1. They are `400` on a team server: "<agent> works only with its own sign-in, which can't be shared on Acme build box. Run it on your own Mac." Today such an agent passes the model check there, so one sign-in on the machine could serve everyone's runs.
- **A routine's run, a teammate's run for someone else, an API key's or an agent's start** never uses a profile, whoever's it is.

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
| | Dependency caches' builds |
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
| `RUNNER_DATA_DIR` | `/var/lib/otterflo-runner` when installed by the script, else `~/.otterflo-runner` | Runner | Its token, `runs.json`, `sessions.json`, `sources.json`, and `profiles/` |
| `PROFILE_UID_BASE` | `200000` | Runner | The first host user id for profiles; the script reserves the range |
| `PROFILE_RETENTION_DAYS` | `30` | API and runner | How long a team server's profile lasts unused: set it the same in both |
| `PLAN_SHARED_LOGIN` | `off` | Runner | **Reserved, not built** ("One shared login"): any other value stops the runner from starting |
| `GIT_PROXY_PUBLIC_URL` | | API and server runners | Now also how servers' runs reach repos ("Repos on a server"); without it they get none |

## Guards

| Guard | Where |
|---|---|
| A routine's run, an API key's start or an agent's start never reaches a personal place (`mac:`, `server:`, `machine`), at a start, a reroute or a move | `RunLocationsService.place`, the places' own start checks |
| Placing never changes who pays unless the person's `whenItCosts` and the workspace's `keysFallback` allow it, or the person pressed the button. Every change is recorded (`fallback.billingChanged`, `allowedBy`) | `RunLocationsService.place` |
| A rerouted run is withdrawn from its old place before it is queued at the new one; a late claim answers `409` | `RunLocationsService.reroute`, `RunnersService.claim` |
| Only the run's person moves it, signed in | `RunsController.move` |
| Device codes: stored as SHA-256, 10 minutes, once; approved only in a browser session; a team server's only by owners and admins; rate limited | `RunnerCodesService` |
| A personal server takes only its person's own task and chat runs; a team server takes a `personalSignIn` agent only through the starting person's own profile (none in v1 but Claude Code and Codex) | `RunnerTargetsService.server`, `RunnerTargetsService.runner` |
| The runner never reads or writes a profile's files (another user id, `0700`), and refuses them in a sandbox's file calls | the runner's profiles |
| A remote runner's storage tokens grow to the person's narrowed roots only while it reports `view: true`, and a session's token reaches its folder only | `RunStorageService`, the session token route |
| Sessions on a runner are its own: state, tokens and ends for another runner's sessions answer `404` | `RunnerSessionsController` |
| Usage records of sandbox time are written once per sandbox and minute | `ref` |
| A sandbox mounts only the profile of the person its run acts for, and only for a run that person started themselves; it runs as that profile's own user id | the runner's profiles, `RunnerTargetsService` |
| Profiles on a team server need `runsc`, and every plan run's commands run under CP's hardening there | the runner's profiles |
| An admin sees that a profile exists and whether it is signed in, never its email or plan | `ProfilesService` |
| `PLAN_SHARED_LOGIN` is anything but `off`: the runner doesn't start | the runner's settings |
| Servers' runs reach repos only through the deployment's git proxy, which takes a remote run's token only while the API says a lease holds that run | `git_proxy.rs`, `GET /internal/runs/:runId/github/remote` |
| Secrets go to a server only as `secretsOnServers` allows, and the API masks a remote runner's events again with the values it sent | `RunSecretsService`, `remote-events.ts` |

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
| Your plan on a team server | Settings › Runners, the server's row (members it's open to), "Your plan here" | No profile, signing in (the relayed terminal), signed in with the plan, signed out, forgotten; profiles off (gVisor missing); owners' and admins' list of profiles, with Remove |
| Secrets on servers | Settings › Secrets (owners) | Team servers only, every server, none; a run told a secret wasn't given |

## What changes elsewhere

| Contract | Change |
|---|---|
| `contracts/remote-runners.md` | `runners.kind` (`workspace`, `mac`, `server`); `server:<id>` and its checks; device codes; heartbeat `state`, `power`, `repoRuns`, `health`, `view`, `sessions`; sessions on remote runners and their routes; the view's tokens; a team server's `members` and `profiles`; profiles (per-person plan sign-ins) and their routes, with CP's relayed terminal reaching remote runners (`terminal.open` poll items, `/v1/runner/terminals/:id`); `personalSignIn` agents outside profiles refused on team servers; repos and secrets for remote runners; a Mac's `whenAway` becomes the person's run order, and `keepAwake` joins it; `move` generalizes `finish-in-cloud`; "A default runner for a workspace or a team" (Later) becomes `otterfloStarts` and `defaultOrder` |
| `contracts/agent-runs.md` | Run: `location`, `fallback`, `movedFrom`, `waiting`, `sandbox.kind: "server"`, `usage.sandboxSeconds`; `where: "auto"` and `cloud`; events `run.rerouted` and `run.waiting`, and `run.stopped`'s `moved`; session keys per place, `session.missed`, `GET …/sessions`; "Sessions": remote runners get them |
| `contracts/desktop.md` | Keep this Mac awake; `sleeping` and `quitting` heartbeats; stopping agents on sleep, checking on wake; `history` and sessions per chat on Mac runs; D19's "If this Mac sleeps" moves to the run order (the card keeps a shortcut) |
| `contracts/workspace-view.md` | "Runs": on a server's Docker, the daemon runs on the host and the folder is bind-mounted |
| `contracts/access-token.md` | Remote runners' run tokens with the view |
| `contracts/spend.md` | Fallback runs are charged as any run at their place; Usage gains sandbox time |
| `contracts/cloud-services.md` | The `sandboxes` meters; later, a fifth service for linked servers |
| `contracts/routines.md` | `agent.where: "auto"` |
| `contracts/secrets.md` | Remote runners' runs get secrets (today "not in v1"), by `secretsOnServers`, masked again by the API |
| `contracts/github.md` | Remote runners' runs get checkouts through the deployment's git proxy (today `repos: []`) |
| `contracts/web-addresses.md` | `/runner`, `/w/{ws}/settings/runs`, `/install/runner` |
| `docs/architecture.md` | "Where a run goes": the order and the fallback |

## What the spikes found (2026-11-28)

Stream 0, with no product code. A Linux server was stood in for by an E2B sandbox: 2 vCPUs, 2 GiB, Debian 13, no KVM, the way most rented servers are. It ran Docker 26.1.5 from Debian and gVisor release-20261116.0 on its default platform, systrap. The Mac check ran on a Mac, plugged in. No real sign-in and no model call.

**gVisor (spike 1).**

| Check | `runc` | `runsc` |
|---|---|---|
| Today's flags: `cap_drop: ALL`, `no-new-privileges`, read-only root, tmpfs, a pid and memory limit, a non-root user | Work | Work (`CapEff` 0, `NoNewPrivs` 1) |
| A per-run internal network | No internet; a peer by name | No internet; a peer by address and by a name in `/etc/hosts`, but **not by a network alias**: Docker's embedded DNS doesn't answer through gVisor's network stack, so the runner pins its proxies' names ("Sandboxes on a server") |
| `docker pause`, then unpause | 24 ms and 24 ms; the same process, its memory kept | 30 ms and 28 ms; the same |
| stdio over `docker exec -i`, as ACP uses it | Works | Works |
| A host bind mount, both ways, and the host's edits seen at once | Yes | Yes |
| An idle sandbox's memory | 0.3 MiB in its cgroup | 9 MiB in its cgroup, and about 30 MB of gVisor's processes on the host |

Timings, the median of two rounds, each in a fresh sandbox with its work in tmpfs:

| Work | `runc` | `runsc` | Ratio |
|---|---|---|---|
| Write 5,000 small files | 45 ms | 312 ms | 7× |
| Read them back | 74 ms | 1,019 ms | 14× |
| `tar` them | 82 ms | 408 ms | 5× |
| `npm install` of three packages (1,968 files) | 8.3 s | 14.3 s | 1.7× |
| `git clone --depth 1` of a small repo | 196 ms | 687 ms | 3.5× |
| `git status` there | 9 ms | 116 ms | 13× |
| `cargo build` of a new crate | 331 ms | 779 ms | 2.4× |
| A CPU-bound Node loop | 3.1 s | 4.0 s | 1.3× (noisy) |
| `tsc --version` | 172 ms | 373 ms | 2.2× |

So work that is mostly computing is close to native, and work with many small files (installs, git, builds) is two to fourteen times slower. A typical install takes 1.7 times as long.

**The view on the host (spike 2).** bindfs stood in for `otterflo-fuse`: the same kernel path, mounted on the host by `otterflo-view` with `allow_other`.

- **Reads and writes work** through a host FUSE mount bind-mounted into the sandbox, under both runtimes. A `runc` sandbox has no `/dev/fuse` and no capability. A `runsc` sandbox shows gVisor's own `/dev/fuse`, which the agent can't mount with, since it has no capability.
- **A mount made again** after the sandbox started is seen in it, with `rslave` and `views` as a shared mount, under both runtimes.
- **A killed daemon** gives `ENOTCONN`. Once it is unmounted, the agent gets `EACCES` with a `0700` mount point owned by `otterflo-view`. Before that fix it saw an empty folder.
- **Not covered:** `otterflo-fuse`'s own draft, save-back and revocation, which don't change. Stream 3 runs its tests on a host mount.

**Profiles (spike 3).** A scripted stand-in for the CLI wrote a credentials file and held a token in its environment, as a signed-in CLI does. Alex and Sam each had a profile with its own user id.

| Check | `runc` | `runsc` |
|---|---|---|
| From Sam's sandbox: Alex's token in any file it can read, or any environment it can see | None | None |
| The processes it can see | Its own only | Its own only |
| Alex's profile mounted into Sam's sandbox by mistake, each profile with its own id | `EACCES` | `EACCES` |
| The same mistake with one id for everyone (as runs use today: 1000) | **Read** | **Read** |
| A command Alex's own agent runs, plain | Reads the file and the CLI's environment | The same |
| The same in `bwrap`, the config folder masked, a PID namespace of its own (CP's hardening) | **Refused:** Docker's seccomp profile blocks the user namespace. With seccomp unconfined, `/proc` still can't be mounted, because of Docker's masked paths | **Works:** the folder is empty, it sees 5 processes, no token |

So each profile needs its own user id, and `runsc` for the hardening.

**Not checked:** a real Claude Code or Codex sign-in (the founder's, by hand), and the CLIs through the tunnels.

**Keeping a Mac awake (spike 5).** A scratch crate in the desktop crate's style, with no dependencies.

- **No privileges needed.** `IOPMAssertionCreateWithDescription` (`PreventUserIdleSystemSleep`, a name, a reason, a timeout and `TimeoutActionRelease`) takes 0.6 to 0.8 ms.
- **People can see it.** `pmset -g assertions` lists it by name, under the app's process. A release removes it.
- **The timeout is a backstop:** a 2-second timeout dropped it without a release.
- **The power source** (`IOPSGetProvidingPowerSourceType`, "AC Power") reads without privileges.
- **Not checked:** sleep and wake, which would have put this Mac to sleep, and how soon the last heartbeat lands after `willSleep`. Stream 6 measures both on a test Mac.

**Self-hosted E2B (spike 4), desk only: no KVM here.** From Embed's own docs ([compose](https://github.com/e2b-dev/runtime/blob/main/embed/compose/README.md), [reference](https://github.com/e2b-dev/runtime/blob/main/embed/docs/REFERENCE.md)):

- one Linux host with `/dev/kvm`, about 12 GiB of memory, `HUGEPAGES` sized for the sandboxes;
- plain HTTP;
- 12 ports on every interface, 9 of which must not be reachable, among them `5008`, an unauthenticated control API that makes and kills sandboxes;
- by default 10 sandboxes at once and a 1-hour lifetime, raised in its Postgres;
- running sandboxes end when its orchestrator restarts;
- envd answers at `:3002`, by the `E2b-Sandbox-Id` and `E2b-Sandbox-Port` headers;
- sandboxes go out through the orchestrator's firewall proxy.

**Unverified:** whether a sandbox can reach the host's own addresses, `5008` among them. That is the first check on a KVM host, before stream 11 documents it.

## Building it

Each stream owns its files and keeps edits to shared ones small. Sizes: S about a day, M two or three, L about a week, XL more.

**Two builders are in the tree now:** the Antigravity builder, in `apps/api/src/runners/**`, `apps/api/src/runs/**`, the desktop's `mac_runs/*` and the web's `features/desktop` and `features/runners`; and a sample-name sweep across the repo. A stream's new files can start now. Its lines in their files wait until they are done ("Start now" below).

| # | Stream | Owns | Size | After | Start now |
|---|---|---|---|---|---|
| 0 | **Spikes** | Scratch only | M | | Done but 4 and one real sign-in |
| 1 | **Placement (API):** run orders, the workspace's settings, `auto` and `cloud`, placing, the reroute sweep, `move`, `location`, `fallback`, `waiting`, the two events, the Inbox kind, `runners.kind` | `apps/api/src/run-locations/**` (new module); one call each in `src/runs/services/runs.service.ts` (`prepare`) and `src/routines/services/routines.service.ts` (`agentFor`); `src/runners/services/runner-sweeps.service.ts`; a migration | L | | The module, its DTOs and tests; the hooks wait |
| 2 | **Servers (API):** `server:<id>` and its checks, device codes, the release and install-script routes, heartbeat fields, `members` | `apps/api/src/runner-codes/**` (new); `src/runners/**` (`lib/runner-types.ts` gains the kind); a migration | L | | Device codes (`runner-codes`); the rest waits |
| 3 | **Sessions and the view on remote runners (runner and API):** `sessions.json`, the session routes and poll items, the host view (`0700` mount point, `rslave`, shared `views`), the widened tokens, `SANDBOX_RUNTIME` and name pinning under `runsc` | `apps/runner/src/remote/sessions.rs`, `apps/runner/src/host_view.rs` (new); small edits to `docker.rs` (runtime, bind mount, `extra_hosts` under `runsc`), `sessions.rs` (a store seam), `remote/mod.rs`, `config.rs`; `apps/api/src/runners/controllers/runner-sessions.controller.ts` (new); `src/runs/services/run-storage.service.ts` | XL | | The runner side |
| 4 | **Profiles and plan sign-ins (runner):** profile ids and folders, the tools volume per CLI version, the local `sign-in` and `sign-out`, the probes, the agents' tunnels, CP's hardening under `runsc`, `PLAN_SHARED_LOGIN` refused | `apps/runner/src/profiles/**` (new); small edits to `registry_proxy.rs` and `agent_install.rs` | L | 3's seams; CP's hardening code | Folders, ids, tools volume, the CLI's local sign-in |
| 5 | **Profiles (API) and the relayed terminal on remote runners:** the profile routes, the owners' list, `profiles` on team servers, `terminal.open` poll items and `/v1/runner/terminals/:id`, retention | `apps/api/src/runner-profiles/**` (new); CP's terminal relay (shared with CP); a migration | L | 2; CP's relay (M1) | The module |
| 6 | **Install, login, updates, doctor:** the script, `login` with a code, systemd units, signed releases and published images, `update`, `doctor` | `apps/runner/src/cli/**` (new), `scripts/install-runner.sh` (new), a release workflow (new) | L | 2's routes (as contracted) | Yes |
| 7 | **Repos on a server:** `repos` in remote runners' contexts, the remote runner's clone through `GIT_PROXY_PUBLIC_URL`, the git proxy taking remote runs' tokens, `GET /internal/runs/:runId/github/remote` | `apps/runner/src/git_proxy.rs` (a check), `remote/mod.rs` (checkouts); `apps/api/src/github/**` (one route); the context in `src/runs` | L | 3 | The runner's clone path |
| 8 | **Secrets on a server:** `POST /v1/runner/runs/:runId/secrets`, `secretsOnServers`, the API's second masking | `apps/api/src/secrets/**` (the setting and the route's service); `src/runners/controllers` (one route); `src/runs/lib/remote-events.ts` (masking) | M | 3 | The setting |
| 9 | **Desktop:** keep awake (spike 5's code), the sleep and wake handling, `repoRuns`, `history` and sessions per chat | `apps/desktop/src-tauri/src/mac_runs/power.rs` (new); small edits to `mac_runs/mod.rs`, `client.rs` and `run.rs` | M | 1 (the heartbeat fields) | `power.rs` with its tests; the hooks wait |
| 10 | **Sandbox time:** the runner's records, the checks at placement and wake, run usage, the Usage fields; the meters in the `otterflo-cloud` repository | `apps/api/src/sandbox-time/**` (new), `apps/runner/src/sandbox_time.rs` (new), one hook in `sessions.rs` and one in CP's machine code | M | 1; CP's machines; the cloud's billing | The records and their tests |
| 11 | **Self-hosted E2B as a team server's backend:** `SANDBOX_PROVIDER=e2b` in remote mode, `E2B_SANDBOX_URL` made a supported setting, the proxies' addresses for self-hosters, templates on Embed, the firewall rules its docs ask for | `apps/runner/src/remote/mod.rs`, small edits to `e2b.rs`; `docs/self-hosting/sandboxes.md` (new) | M | 3, spike 4 | No |
| 12 | **Web:** the screens above | `apps/web/src/features/run-locations/**` (new), `features/runners/**` (shared), a line each in `router.tsx` and `settings-layout.tsx` | L | 1, 2, 5 | `features/run-locations` |
| 13 | **Integration and live checks** (PINT): e2e for placing, rerouting, moving, device codes, profiles, repos and secrets on servers, with the scripted adapters; `make smoke`; one real sign-in in a profile with the founder | `apps/api/test/run-locations*.e2e-spec.ts` (new) | M | all | No |

**First:**

- **Right away,** none of it in the busy builders' files: 3's runner side, 4, 6, 9's `power.rs`, the new modules of 1 and 2 (device codes), 10's records and 12's new folder.
- **Once the Antigravity builder is done** with `runners/**` and `runs/**`: the hooks of 1, 2, 3 (API), 7 and 8.
- **Last:** 5 (after CP's relay), 11 (after spike 4) and 13.

**What depends on the other builders:**

- **CP:**
  - the cloud machine as a place (`machine`, `plan` and `otterflo`), and moving onto it (CP's "Not in v1" lists Finish in Otterflo cloud onto the machine);
  - the hardening, shared by streams 4 and 10;
  - the relayed terminal, which stream 5 extends to remote runners;
  - machine time, for stream 10.
- **MX and the Antigravity builder:** which agents a Mac runs decides which can fall back where. Stream 9 edits `mac_runs`. D19's "If this Mac sleeps" row becomes a shortcut to the run order.
- **SEAM:** `agentFiles` and one `otterflo` MCP server reach every place, a server's host view included (SEAM's stream 10 for the runner). SEAM's "Handing a session over" sketch matches `move` with a handoff note. A local session in the person's own terminal is not a place: nothing here routes it.
- **PINT:** stream 13.

**Tests.** Unit tests beside each file (`__tests__`; Rust in-file and in `tests/`). The e2e tests use the scripted adapters and fake models, with the runner played over HTTP as `remote-runners.e2e-spec.ts` does. Profiles' tests use a scripted CLI that writes a fake credential, as spike 3's did, under both runtimes. The desktop's power code is tested behind a trait with a fake clock and fake sleep notices, and live as spike 5 was. No paid model or API calls, and no real Claude or ChatGPT sign-in.

## As built (streams 1, 2 and 10, API, 2026-11-28)

The modules: `apps/api/src/run-locations/**`, `run-locations/moves/**`, `runner-codes/**`, `sandbox-time/**`; migrations `1795913700100-RunLocations`, `…200-RunnerDeviceCodes`, `…300-SandboxTime`. Wired in (2026-11-28, second pass): `RunsService.prepare` places every start (`auto`, `cloud`, `server:<id>`, named places), `insert` records it, `enqueue` announces a wait; `where` takes `auto|cloud|server:<id>` at task runs, chat messages and routines; Run gains `location`, `fallback`, `movedFrom` and `waiting`; nginx routes the app host's `/install/runner` to the API.

- **Routes as contracted:** run order (`GET`/`PUT …/run-order/mine`; `PUT` keeps fields left out), `GET …/places?agent=`, `GET`/`PATCH …/run-locations`, `POST /v1/runs/:runId/move`, the five device-code routes.
- **Added:** `POST /v1/runs/:runId/keep-waiting` (`204`; the card leaves Needs you, and the sweep stops moving or rerouting that run), `GET /v1/workspaces/:id/inbox/run-places?status=open|all` (the `run_place` cards: `{ runId, kind, runKind, taskId, chatId, agent, working, waiting, message, keptWaitingAt }`), `GET /v1/runner/me` (the runner token's `{ runner: { id, name, kind, workspaceId, workspace: { id, name }, person, version } }`, read only: it doesn't mark the runner online) and `DELETE /v1/runner/me` (`204`, `otterflo-runner logout`: as removing it in Settings), and `GET /install/runner` (the script with `DEFAULT_API_URL="<API_PUBLIC_URL>"`; `RUNNER_INSTALL_SCRIPT` overrides where the API reads it).
- **The walk:** a place that costs under `ask` or `wait` becomes an offer and the walk goes on, so a free place later in the order still takes the run; only when nothing free is ready does it wait. A busy place takes the run. With `keysFallback: never` onto-keys places aren't offered; `move` still goes there (an explicit pick).
- **Adding a place:** the order remembers the person's own places it has seen (`run_orders.known`). A Mac or server set up since joins once, before team servers and `cloud`; one the person took out stays out. No hook in `runners/**` is needed for it.
- **Device codes:** `GET :userCode` adds `expiresAt` and `status`; the token's `runner` is `{ id, name, kind: "server" | "workspace", workspaceId, workspace: { id, name } }`. The runner row is made only when the token is fetched. An unknown `deviceCode` is `expired_token`. A person's same-named server is turned off at approval. `RUNNER_DEVICE_CODES=off` answers `404`.
- **`runners.kind`** is nullable: null keeps today's meaning (no person: `workspace`; a person: `mac`). `runners.members` defaults to false.
- **Sandbox time:** records arrive at `POST /internal/sandbox-time/records` (service token; `{ records: [{ ref, workspaceId, kind, size, provider, region, sessionId, machineId, runId, userId, seconds, at }], paused: [{ ref, workspaceId, gibHours, at }] }` → `202 { accepted, duplicates }`). There are three rows a minute, unique by meter and `ref`. A smaller sandbox counts as one standard unit. The limit comes from `usage.limit` for `sandboxes`/`sandbox_seconds`, per workspace (the event's `workspaceId`, else the instance), read with `data.overage`, `data.capReached` and `data.includedSeconds` (proposed fields).
- **`run.stopped` for a move** carries `movedTo: { where, name }` without the new run's id (that run starts after the stop); the new run's `movedFrom` links back.
- **`server:<id>`** is checked as "Two kinds" says (routine `403`, API key or agent `403`, someone else's `403` "You can send work only to your own server.", not connected `400`, `signed_out` `400` with the sign-in command). Its run is `sandbox: { kind: "server", runnerId, name, plan }`, the agent's `{ provider, id: "default" }` model, and no money. A server runs Claude Code and Codex only. A kind the workspace turned off (`allow.mac`, `allow.server`) makes a start there `403`.
- **Team servers:** `PATCH /v1/runners/:runnerId { members }` (owners and admins; a team server's only, `400` otherwise). A member naming one that isn't open gets the same `403` as before. A start `otterfloStarts` sends to a team server takes it whoever's routine it is. Runner gains `kind`, `members`, `health` (servers, team servers) and `state` (Macs).
- **Heartbeats** take `state`, `power`, `repoRuns` (Macs), `health`, `view`, `sessions` (servers and team servers), each cleaned, never refused. A server keeps `accounts` for Claude Code and Codex, and no models or sources. The answer adds `latestVersion` and `minVersion` once this API has read its release feed. Below `minVersion` (a known version under a known minimum; pre-releases sort before their release), the work poll answers `426 upgrade_required` with `{ version, minVersion }` and "<name> runs otterflo-runner 0.3.2, and this Otterflo server gives work only to 0.4.0 or later. Update it: run `sudo otterflo-runner update` there." Heartbeats still go through.
- **`GET /v1/runner/release`** (no sign-in) relays the release document at `RUNNER_RELEASES_URL` (an http(s) address or a file; default `https://releases.otterflo.com/runner/latest.json`), shape-checked, kept five minutes: `{ version, assets, signature }`, plus the feed's own `minVersion`. The API never signs; `503` while the feed can't be read. No release workflow publishes that feed yet.
- **`keepAwake`** (migration `1795918200100-RunnerKeepAwake`): `PATCH /v1/runners/:runnerId { keepAwake }` takes `running_on_power`, `running`, `on_power` or `never`, for a Mac's own person only (anyone else `404`, an API key `403`, any other runner `400`). Runner returns it for Macs (`running_on_power` on a Mac from before it), null otherwise.
- **Routines:** `agent.where: "auto"` is kept on the routine and checked at save against `otterfloStarts`; `cloud` is stored as the deployment's runners; `server:<id>` is `403`.
- **Sandbox time at the door:** a start on the deployment's own runners checks it (`403 sandbox_time_spent`). Run `usage.sandboxSeconds` (null on remote places) and Usage's `sandbox` and `sandboxSeconds` (totals, byTeam, byPerson, byAgent) appear only with `SANDBOX_TIME=on`.
- **Web (stream 12, 2026-11-28):** `<WEB_URL>/runner` (enter or confirm the code; Just me or the workspace; name; Approve or Deny; done, denied, expired, used already, invalid), Settings › Where runs go (`/settings/runs`: the run order, what costs and what moves, the person's servers; for owners and admins the bounds, `otterfloStarts` and team servers open to members), Runners rows with "Open to members", health and "Update needed" (Runner gains `needsUpdate`), the Inbox's `run_place` card (Run it there or Finish there, Keep waiting), and keep awake on D19's card (`setKeepAwake`). `/dev/run-locations` shows every state in development.
- **Pickers and run cards (2026-11-28, third pass):** the task's Start, the chat composer's agent menu and the routine form list `GET …/places?agent=` with Automatic first (`features/run-locations/choices.ts`); a server without places keeps the runners and Macs. A Mac, a person's server and their cloud machine hide the model and the budget. The task's Start remembers the pick; a chat keeps it in `otterflo.chats.place.<workspaceId>`. A routine offers Automatic (`otterfloStarts`), Otterflo cloud and team servers, and saves `auto`. Task and chat run cards show the run's note, and a task's activity Runs carry `location`, `fallback`, `movedFrom` and `waiting` too. Both cards redraw the note when `run.waiting` or `run.rerouted` arrives, and keep it through `run.started`, whose Run leaves the place fields out. As built, `run.waiting` also carries `since`, and `run.rerouted`'s `to` is the whole location (`kind` and `billing`), with `allowedBy` and `at`. A queued run says where it waits in one line: the note when it went elsewhere, else "Waiting for alex-server to start it".

## As built (stream 3, runner side, 2026-11-28)

The runner's side of "Sandboxes on a server", "The workspace's files there" and "Sessions on a server", checked on an E2B stand-in server (Debian 13, Docker 26, gVisor release-20261116.0: `apps/runner/scripts/e2b-server.sh`, `tests/server.rs`).

- **A runner on the host** (`SANDBOX_RUNNER_ON_HOST=true`, with `SANDBOX_NETWORK=per-run`): there is no runner container to attach to each sandbox's network, and a sandbox on an `internal` network reaches one host address only, its own network's gateway (checked under `runc` and `runsc`: docker0, the host's public address and other networks' gateways are refused). So each network is made with a known gateway (its subnet's first address), the model proxy's name (`MODEL_PROXY_URL`'s host, which also serves the MCP relay) is pinned to it in the sandbox's `/etc/hosts`, and a relay listens on that gateway at the proxy's port and passes connections to the proxy on the host's loopback (`MODEL_PROXY_HOST=127.0.0.1`). Nothing of the runner listens on the host's other addresses. A paused sandbox woken after the runner started again gets its relay back (`host_reach.rs`).
- **`SANDBOX_RUNTIME=runsc`:** sandboxes run under gVisor, checked registered with Docker at the first sandbox ("SANDBOX_RUNTIME is runsc, but Docker … has no runsc runtime …"). In a container install the attached containers' names are pinned in `/etc/hosts` with their addresses on the run's network.
- **Sessions:** `sessions.json` (`0600`) beside `runs.json`, and each session's copy of its folder in `sessions/<id>.json`; the state and eviction-token calls with the runner token (`POST /v1/runner/sessions/:sessionId/state`, `…/storage-token`); `{ type: "session", session: { id, action: "end", reason } }` poll items end them at the next sweep; heartbeats say `sessions: true`; a restart keeps the sessions' paused sandboxes and removes the rest.
- **The view on the host:** `otterflo-view-helper.service` runs `otterflo-runner view-helper` as root, because the runner's own service (`NoNewPrivileges`) can't make `fusermount3` or a switch of user work. On its socket (`/run/otterflo-view-helper/helper.sock`, `0660`, root and the runner's user only) it makes `views` a shared mount, prepares a key's folders (the mount point `0700`, `otterflo-view`'s), starts `otterflo-fuse mount` as `otterflo-view` from fields it checks (the storage proxy on loopback, the agent's ids, names to hide, where it may write), relays five control requests, and unmounts. The runner writes the token and map files itself in `/run/otterflo-view/<key>` (setgid `otterflo-view`). The sandbox bind-mounts `<data dir>/views/<key>` at `/view` with `rslave`, and the agent works in `/view/mnt`: a bind of the mount point itself misses a later mount under gVisor, its parent's doesn't. A dead daemon is `ENOTCONN`, an unmounted one `EACCES`, and one started again is seen in the same sandbox (checked under both runtimes). Heartbeats say `view: true`. Its storage proxy is on loopback (`STORAGE_PROXY_PORT`, default 4312).
- **Install:** the data folder is `0711`, not `0700`: `otterflo-view` must pass through it to the mount points (checked: it can't mount under a `0700` one), and lists nothing. A release's build per architecture may be a `.tar.gz` holding `otterflo-runner` and `otterflo-fuse` and nothing else (one SHA-256, one signature, as the API's one asset per architecture needs); the script and `otterflo-runner update` install both. The script writes `SANDBOX_NETWORK=per-run`, `SANDBOX_RUNNER_ON_HOST=true`, `MODEL_PROXY_HOST=127.0.0.1`, `MODEL_PROXY_URL=http://models.otterflo.internal:4310`, and `WORKSPACE_VIEW=fuse` where FUSE, `user_allow_other` and `otterflo-fuse` are there.
- **Chat runs** mount the view on a server as task runs do, now that a `view: true` runner's chat runs get storage tokens (stream 3, API): the whole tree at `/view/mnt`, where the agent works, and no write folder for the daemon. A task run's view shows its token's roots. The helper sets its parent folders (`/var/lib/otterflo-view`, `/run/otterflo-view`) to root's `0711` itself, so a umask can't keep `otterflo-view` from its own folders. Repo folders in a server's view: "As built (streams 7 and 8, runner side)".

## As built (streams 7 and 8, API, 2026-11-28)

The API's side of repos and secrets on servers. The runner's side is the wire spec below, for the servers builder.

**Repos (stream 7):** `GithubRunsService.reposFor`, `GET /internal/runs/:runId/github/remote`, `POST /internal/runs/:runId/github/push-approval`, and `GIT_PROXY_PUBLIC_URL` in the API's settings.

- **The context's `repos`** for a server's task run (a person's own server, or a team's) are a run's repos, as for Otterflo cloud, with `gitProxyUrl: "<GIT_PROXY_PUBLIC_URL>/<owner>/<name>.git"` and the run's `ofg_` `gitToken`; never an upstream, a header or a GitHub token. A person's Mac still gets `[]`.
- **Without `GIT_PROXY_PUBLIC_URL`,** a server's task run whose folder holds repos gets `400` on its context: "build-box can't check repos out: this Otterflo server's git proxy has no public address." (at the context, when the run starts there, not at the start check; a task without repos runs).
- **`GET /internal/runs/:runId/github/remote`** (`AGENTS_SERVICE_TOKEN`), for the deployment's git proxy: `200` `{ runId, runnerId, workspaceId, agent: { id, name }, person: { userId, name }, gitPush, repos }` while the run goes and a lease of the runner it went to holds it (that runner not revoked); `repos` are the context's (each `gitToken`), `gitPush` the run's rule for `git_push` with its mode (`allowed`, `ask`, `off`, or null: it asks), `workspaceId` the run's workspace (added 2026-11-28 for the runner side: a server keeps its repos' mirrors per workspace). `404` for any other run (a Mac's, the deployment's own, unknown); `409` once it ended.
- **`POST /internal/runs/:runId/github/push-approval`** (`AGENTS_SERVICE_TOKEN`) `{ title, details, input }` (the proxy's own card words and input, as for its own runs' pushes): the same `git_push` card in the run's person's Inbox, held as the MCP server holds a call (`McpApprovalsService.hold`: the run's clock stops, the hold ends at `MCP_APPROVAL_TIMEOUT_SECONDS`) → `200` `{ decision: "allow_once" | "always_allow" | "deny", message, expired }`. The proxy hanging up ends the hold.
- `POST …/github/upstream` and `…/github/pushes` take a server's run as any run.

**Secrets (stream 8):** `SecretRunsService` (`refsFor`, `remoteValues`, `sentTo`, `serverSetting`), `SecretsRemoteController`, `SecretSettingsService` and its controller, `lib/server-secrets.ts`, `RemoteEventMasks` in the runs module, and migration `1795924234876-WorkspaceSecretSettings` (`workspace_secret_settings`: `secrets_on_servers` `team` | `all` | `none`; no row: `team`).

- **`GET`/`PATCH /v1/workspaces/:id/secret-settings`** `{ secretsOnServers }`: members read; owners change, signed in (admins, members, keys and runs `403`).
- **The context's `secrets`** for a server's run list every secret that applies, as for a cloud run; those `secretsOnServers` keeps from it (a personal server under `team`, any server under `none`, a model or plan credential on a plan run) come with `ask: false`. A Mac's run: `[]`. A plan run is one on a person's own server, or one with `sandbox.plan`.
- **`POST /v1/runner/runs/:runId/secrets`** with the run's lease `{ refs }` → the internal route's answer for that run alone, recorded as uses; a kept-out ref is `refused` with `reason: "not_on_servers"` and `message` ("Acme doesn't send secrets to personal servers", "Acme doesn't send secrets to servers", "a model or plan credential never goes to a plan run").
- **Masked twice:** every remote runner's events (`POST /v1/runner/runs/:runId/events`) are masked by the API with the values recorded as that run's uses (`secret_uses`, opened again, kept a minute in memory): each value and its JSON-escaped form, in strings and keys, becomes `[secret: NAME]`, longest first. A value split across two `message.delta` events isn't caught by this second masking: the runner's own holds text back for that.

**The runner's side (wire spec, for the servers builder):**

| The runner | Does |
|---|---|
| A server's runner | Clones and fetches its task run's repos from each repo's `gitProxyUrl` with the run's `gitToken`, sent as a sandbox sends it to the deployment's proxy today; its sandboxes reach that host as one more allowed name of the registry proxy (`CONNECT`). Fetches its secrets at `POST /v1/runner/runs/:runId/secrets` (its API client's remote prefix), and words a refusal with its `message` when there is one: "Not given: NAME (message)." |
| The deployment's git proxy (`git_proxy.rs`) | A token it doesn't know: `GET /internal/runs/:runId/github/remote` for the run the token names, kept a minute (a `404` or `409` is kept too), then takes the run's `repos` as its own run's, with `gitPush` as the rule. A push that asks: `POST …/push-approval`, with a long enough timeout (the hold lasts up to `MCP_APPROVAL_TIMEOUT_SECONDS`), and `always_allow` stops asking for the rest of that run. The end of a server's run commits and pushes as for its own runs, reported with `…/pushes`; the pull request opens through the API at the run's end, as for any run |

## As built (stream 3, API, 2026-11-28)

The API's side of "Sessions on a server" and of the wider tokens in "The workspace's files there", for the runner side above. `SessionsService` (a server's sessions, their ends, the runner's own calls), `RunnerSessionsController` (in the sessions module, `src/sessions/controllers/runner-sessions.controller.ts`, which imports RunnersModule for the runner token's guard and the inbox), `RunStorageService.storageToken` and the work poll's `session` items. No migration.

- **Which runners:** a person's server or a team's server, not removed, whose last heartbeat says `sessions: true` (sessions) or `view: true` (the view's tokens). Never a Mac. Each is read where it is used: a run's session as the run is made or placed again and at its context, the view at each token.
- **The context's `session`** for such a runner's run is `{ id, key }`, with the keys in "The conversation" (`runner:<runnerId>:chat:<chatId>:<userId>`, `runner:<runnerId>:task:<workspaceId>:<taskId>:<userId>`). It is made with the run (and when a reroute places a run there), or at the context when the run has no live one there yet. A new folder or `SESSION_TTL_HOURS` starts it over, as in Otterflo cloud. A runner that keeps no sessions gets `session: null` and its runs no `sessionId`; a run rerouted onto one leaves its old place's session.
- **`POST /v1/runner/sessions/:sessionId/state`** (the runner token) takes the body of `/internal/sessions/:sessionId/state` and answers as it does: `204`, nothing changes on an ended session, an unknown state is `400`. **`POST /v1/runner/sessions/:sessionId/storage-token`** answers as `/internal/sessions/:sessionId/storage-token`: the session's folder's share root only; a chat's session `400`, `403` once its person can't reach the folder, `404` once it ended. Both answer `404` unless the session is the runner's own: its key names the runner, and a run leased to the runner was in it. They count against a new limit of 600 `session` calls a minute.
- **Ends reach the runner** as work-poll items, `{ type: "session", session: { id, action: "end", reason } }`, with `reason` the session's `endReason`, never through `otterflo:sessions:ended`. A poll without `after` (a runner that started again) also lists the runner's sessions that ended in the last day, at most 100, and answers at once when there are any. What ends them:
  - Start fresh (`DELETE …/session`), now in every place: Otterflo cloud, cloud machines and servers (`start_fresh`). `GET …/session` answers for the place the latest run went: a server's own session, or null when it went to a Mac or to a server that keeps none.
  - As in Otterflo cloud: someone who leaves or is removed, a chat no longer shared with them or a folder whose team they left (`access_lost`); a deleted chat or task (`deleted`); a new folder or the TTL, at the next run (`folder_changed`, `expired`).
  - The sweep, each minute: a session on a person's server in a workspace whose `allow.server` is off ends `access_lost`; one on a runner that was removed or turned off ends `sandbox_lost`, since nothing reaches its sandbox now (that runner's poll answers `401`).
- **The view's tokens:** while a run's runner says `view: true`, its storage token (`POST /v1/runner/runs/:runId/storage-token`) is a server runner's: what its person can open, narrowed for a task run to what its whole team can open and in an already shared chat to what every reader can open, with writes in a task run's folder only. Chat runs get tokens too. The narrowing is worked out when the remote run's context is read, as for a server runner's run. A runner that stops saying `view: true` gets folder-only tokens from its next one, and none for a chat (`400`).
- **Not in this stream:** `session.missed` and `GET /v1/chats/:chatId/sessions` (every place's sessions, "The conversation").

## As built (streams 7 and 8, runner side, 2026-11-28)

The runners' side of "Repos on a server" and "Secrets on a server", checked with real git (`tests/git_proxy.rs`) and on the E2B stand-in server (`apps/runner/scripts/e2b-server.sh`, `tests/server.rs`, under `runc` and `runsc`).

- **The run's id comes with its token.** An `ofg_` token is a MAC of the run and mount ids, so it names no run. A server's checkout sends `Otterflo-Run: <runId>` beside `Authorization: Bearer ofg_…`, both in the run's settings file for the git proxy's URL alone. The deployment's proxy asks the API about that run only when it doesn't know the token. A token it took goes by the run it was taken for, whatever id comes with it.
- **The deployment's git proxy** (`git_proxy.rs`, `take_servers_runs`): for a token it didn't open, `GET /internal/runs/:runId/github/remote`, kept a minute (a `404` or `409` too). It takes the run's repos with `gitPush` as the rule, keeps its accesses across answers (so `always_allow` and a push under way carry on), checks the runs it took again every minute, and drops an ended run's tokens and push repos. An API it can't reach answers git `503`, and nothing is kept. Mirrors are per workspace (`workspaceId` in the answer). Without one they are per runner (`runner-<runnerId>`), which never mixes workspaces either. A push that asks goes to `POST …/github/push-approval` once, with an 11-minute wait (the hold lasts at most `MCP_APPROVAL_TIMEOUT_SECONDS`, 540). A failure refuses that push ("the push couldn't be put to Alex Morgan: …"), since a second try would make a second card.
- **A server's runner** (`git_worktree::server_checkouts`): each repo is checked out in the run's sandbox at its `gitProxyUrl`, with its `gitToken`, by the same checkout and finish scripts as everywhere. The server holds no mirror and nothing that could push. A session keeps its checkout for its next run. A server's checkouts are never sparse, since it can't size a mirror it doesn't have.
- **The registry proxy on a server:** a remote runner with Docker and `SANDBOX_NETWORK=per-run` starts it (`REGISTRY_PROXY_PORT`, default 4313, beside the model proxy), and a runner on the host relays its port on each network's gateway too. A run's token reaches the git proxy's name as one more host, on 443 (`open_with_hosts`), resolved to any address because the API named it. The checkout's settings give git that proxy for the git proxy's URL alone (`http.<url>.proxy`, `proxyAuthMethod = basic`). A sandbox with the internet reaches the git proxy directly. The proxy also gives servers' internal sandboxes the package registries, as on Otterflo's own runners.
- **Repo folders in a server's view:** the view helper makes each repo's folder on the host, named by its mount (`/var/lib/otterflo-view/<key>/repos/<mountId>`, `0700`, `otterflo-view`'s). It passes them to a new daemon as `--hole`, and to a session's daemon mounted already with a `hole` request. The runner names no host path. No dependency cache is moved in on a server.
- **Secrets:** a remote runner fetches its run's values at `POST /v1/runner/runs/:runId/secrets` with the run's lease. A refusal's `message`, when there is one, is the reason in the instruction's "Not given: NAME (message)." line, and `not_on_servers` without one says "this workspace doesn't send secrets to this server". Values are masked in the runner's events as on every runner.
- **Asked of the API:** `workspaceId` in `GET …/github/remote`'s answer, so a server's runs share their workspace's mirrors.

## Open questions for the founder

The 2026-11-28 answers are in "Decided". New with them, each with my recommendation:

1. **Confirm the profile shape** ("Profiles on a team server"): one profile per teammate, its own user id and folders, used only by runs that person starts. **Recommended:** yes, as written.
2. **Profiles need gVisor.** A team server on `runc` offers no profiles: its hardening can't work there, and loosening Docker's seccomp for it is no. **Recommended:** yes.
3. **A personal server on `runc`** still runs its person's plan runs, without the hardening, with a notice; gVisor is its default. **Recommended:** yes. It is their own machine, as their Mac is.
4. **Team servers' profiles sign in from the web,** over CP's relayed terminal reaching remote runners (a new path: the runner connects back with its token, for one terminal, bytes only in memory). A security change. **Recommended:** yes. A teammate has no shell there, and no one else's terminal may carry their sign-in.
5. **Admins see that a profile exists and whether it is signed in, and can remove it, but never see its email or plan.** **Recommended:** yes.
6. **Profiles last 30 days unused.** **Recommended:** yes, as cloud machines do.
7. **Secrets on servers default to team servers only** (`secretsOnServers: team`), since whoever controls a host can read its runs' secrets. **Recommended:** yes.
8. **Repos on servers go through the deployment's own git proxy,** so push rules and approvals stay with a runner Otterflo trusts, and no server ever holds a credential that could push. It needs `GIT_PROXY_PUBLIC_URL` on self-hosted servers. **Recommended:** yes.
9. **The CLIs install once per version per server,** into a read-only tools volume, rather than in each sandbox. The same reasoning as installing at sandbox start on E2B: npm installs it on the operator's own machine, and Otterflo redistributes nothing. **Recommended:** yes. Counsel's question about Claude Code covers it too.
10. **Self-hosted E2B:** before stream 11 documents it, check on a KVM host that sandboxes can't reach the host's unauthenticated control port. **Recommended:** yes, a hard gate.

**Before pricing** (decided as later): E2B's written consent for resale, before overage is sold and before linked servers get Otterflo's sandboxes.

## Not in v1

- Laptops other than Macs; a personal server on macOS.
- A headless full copy of the person's files on their server ("Keep a copy here").
- Signing in to a personal server's agents from the web (a team server's profiles do).
- Data sources on personal servers; dependency caches on servers.
- Agents that work only with their own sign-in (Cursor, Kiro, …) in profiles.
- One shared login on a team server (`PLAN_SHARED_LOGIN`: reserved, off).
- Linked self-hosted servers using Otterflo's sandboxes (a fifth Otterflo Cloud service, `sandboxes`: an E2B-compatible gateway at `cloud.otterflo.com` holding Otterflo's E2B key, with the server's own runner in charge).
- Sandboxes on a Mac itself (microsandbox, or Apple's virtualization).
- Self-hosted E2B on more than one host; Kata and Kubernetes for team servers.
- Falling back when a place is busy; moving a run that is waiting for an approval card.
