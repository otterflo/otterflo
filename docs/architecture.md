# Architecture

## The split in one line

The **storage service** (Rust) owns bytes, the file tree and its history. The **product API** (TypeScript, NestJS) owns people, permissions and everything else. They meet in three places:

1. signed access tokens ([contracts/access-token.md](../contracts/access-token.md));
2. a small internal API ([contracts/storage-api.yaml](../contracts/storage-api.yaml), routes under `/internal`);
3. a stream of change events ([contracts/change-events.md](../contracts/change-events.md)).

```
 Clients                                   Services
┌────────────────┐   REST, MCP         ┌──────────────────────────┐
│ Web app        │ ──────────────────▶ │ Product API (NestJS)     │
│ Desktop app    │                     │ people, workspaces,      │
│ Mobile apps    │ ◀── access token ── │ teams, chats, approvals, │
│ CLI            │                     │ plugins, MCP             │
│ Agents (MCP)   │                     └─────┬──────────▲─────────┘
│                │                           │ internal │ change
│                │   tree, content,          │ API      │ events
│                │   live feed         ┌─────▼──────────┴─────────┐
│                │ ──────────────────▶ │ Storage service (Rust)   │
└────────────────┘                     │ tree, versions, chunks,  │
                                       │ change journal           │
                                       └─────┬────────────────────┘
                                             │
                              ┌──────────────▼───┐   ┌──────────────────────┐
                              │ Object storage   │   │ Postgres             │
                              │ (chunks)         │   │ (one schema per      │
                              └──────────────────┘   │  service)            │
                                                     └──────────────────────┘
```

## Who owns what

| Concern | Storage service | Product API |
|---|---|---|
| File and folder tree | Owns it | Reads it through the storage API |
| File contents (chunks) | Owns them | Never stores bytes |
| Versions and undo | Owns them | Shows them in the UI |
| Live change feed | Owns it | Consumes it as events |
| Live view: who is where, and pages edited together ([contracts/live.md](../contracts/live.md)) | Owns it: sessions, rooms, their Yjs documents and snapshots | Mints the tokens it checks |
| Share roots (the permission unit, below) | Records which root each node is under | Owns who can access each root |
| People, workspaces, teams, roles | No | Owns them |
| Chats, approvals, inbox | No | Owns them |
| Routines: runs that start on a schedule, a change or a webhook ([contracts/routines.md](../contracts/routines.md)) | Emits the changes they hear | Owns them |
| Plugins, runners, mounted tools | No | Owns them |
| Search index, audit log | Emits events | Builds them from events |
| Workspace map: the layout every agent gets ([contracts/workspace-map.md](../contracts/workspace-map.md)) | Emits events, serves the tree | Builds it from the tree, keeps it current from events, filters it per person |

**Rule of thumb:** if it streams bytes or must agree byte for byte with the desktop sync engine, it goes in the storage service. Everything else goes in the API.

## Share roots: the permission unit

Permissions attach to **share roots**, not to individual files. A share root is a top-level folder: a team folder today, and later a channel's folder or a folder shared on its own.

- The storage service records, for every node, which share root it sits under, and keeps that correct when things move.
- The product API decides who can do what in each root, and puts it in the access token.
- Moves inside a root need no extra check. Moves across roots need a move ticket from the API (`contracts/access-token.md`, "Move tickets"): a short-lived signed ticket for that one move, which the storage service checks. Today the API gives one to anyone who can write both roots; later it can ask the data owner first when a move widens who can see something.

## Clients

- **Web app** (`apps/web`): a static React bundle built with Vite. It talks to the API for people and chats, and to the storage service for files.
- **Desktop app** (later): a Tauri shell around the same web bundle, plus a Rust sync engine that mounts the workspace as a folder. It shares `crates/otterflo-chunk` with the server, so client and server always agree on how a file is split.
- **Agents:** Claude Code, Codex and other MCP clients connect to the API's MCP server with a workspace API key and work with the access of the person who owns the key. Proposed 2026-11-28: they sign in with OAuth and follow the person's rules, and the desktop app writes the same read-only `AGENTS.md` a run's sandbox gets (`contracts/agents-anywhere.md`).

## Storing files

- Small files (64 KiB or less) are stored inline with their version.
- Larger files are split into content-defined chunks (FastCDC, about 1 MiB on average) and hashed with BLAKE3. Saving a changed file uploads only the chunks that changed.
- Chunks live in object storage. Hosted Otterflo stores them through Otterflo Cloud storage (its gateway, a Cloudflare Worker, in front of Backblaze B2), as a linked self-hosted server does; development uses versitygw. Egress matters for a sync product: every device and teammate downloads the files.
- A self-hosted install picks its own with `STORAGE_BACKEND`: a local folder, AWS S3 (or any S3-compatible service), R2, Backblaze B2 or Otterflo Cloud storage for a linked server ([contracts/object-storage.md](../contracts/object-storage.md), [docs/self-hosting/storage.md](self-hosting/storage.md)). Only the storage service holds storage credentials, so nothing else changes with the backend. It checks its storage on start, and `otterflo-storage migrate` copies the chunks from one backend to another.
- With `STORAGE_ENCRYPTION=on` (the default with Otterflo Cloud) the storage service encrypts every chunk before it leaves the server, with a key only it holds (`STORAGE_ENCRYPTION_KEY_FILE`): the store sees ciphertext under HMAC names. The key never goes to the product API, the runner or the cloud.
- Chunks are kept per workspace. There is no deduplication across workspaces, so nothing about one workspace's files can be learned from another's.
- Every change adds a version and an event. Undo, and going back to an older version, add a version, so history is never rewritten.

## Live view

**Built 2026-12-06: [contracts/live.md](../contracts/live.md).** Who is in the workspace and where, and pages several people edit at once. Files stay plain versions: the live layer sits in front of them, so undo, history, search, agents and the Mac drive work as before, and with `LIVE=off` nothing else changes.

- **One socket per tab** to the storage service, `GET /v1/live`, with the access token offered as a WebSocket subprotocol as on the change feed. It carries the workspace's presence and the rooms the tab joins.
- **Presence is cut by access.** Every session sees the others, but which file someone has open (its id and name) goes only to sessions whose token can list its share root, so a private root's files reach only tokens that name it. Each person present gets a color index, the same on every client.
- **A room per open file.** Any file gets awareness: carets, pointers, selections. A page (a markdown file of at most 2 MiB) also gets a Yjs document, which the storage service holds with `yrs`: the first tab that may write builds it from the latest version, every tab syncs with it, and one tab, the writer, turns it back into markdown and saves it through the room. That save is an ordinary version by the person who edited most recently, with everyone who edited in its `editors`.
- **Outside writes** (an agent's version, a run's save-back, a Mac edit, an undo) reach the room through the change feed's hub, and the writer merges them into the document.
- **Snapshots:** each page room's document is kept in `storage.live_rooms` while the room is open and for a day after it closes (30 days with unsaved edits), so a restart or a tab that slept neither loses nor duplicates anything.
- **One instance holds a room**, by a lease in that table. Hosted Otterflo and the default self-hosted setup run one storage instance; several would need the edge to route `/v1/live` by workspace (later).
- Agents don't join rooms: they keep writing versions, and the web app shows them as present from the change feed.

## Agents

Otterflo is agent-neutral, down to its built-in agent. No model vendor is wired into the core.

| Piece | How it works |
|---|---|
| Agent runtime | One interface for runs: start, stream events, ask for approval, resume, stop, enforce a budget. Agent kinds plug into it. Runners carry it out ("Runners", below) |
| Built-in agent | Otterflo's own agent, built on the Pi SDK (`@earendil-works/pi-coding-agent`, MIT), so it works the way Claude Code does. Pi provides:<br>• the agent loop, with steering and follow-up messages while it works<br>• its own tools in a sandbox: bash, read, edit, write, grep, find and ls, and code mode, a script that calls the other tools<br>• an MCP client, with tool search for the tools it doesn't declare up front<br>• Anthropic Messages and Chat Completions clients, thinking levels, prompt caching and virtual models for routing<br>We use Pi as a library, in memory: no settings, sessions, extensions, skills or context files from disk or the workspace. Chats, runs, approvals and permissions stay in the product API.<br>It ships as its own sandbox image (`apps/agent`), on the coding agents' base, that speaks ACP, so the runner starts it like any coding agent and in the same sandbox: the workspace at `/workspace`, Python with pandas, numpy and matplotlib, and the document libraries. It writes and runs code there, and delivers finished files (charts, spreadsheets, documents, decks) that it checks itself: saved from its working folder when the runner says that folder is saved (a task's), or with `save_file` through the MCP server's `write_file` otherwise (a chat's), and copied in with `fetch_file`. Its sandbox tools ask the runner, which answers from the run's rules; its Otterflo tools are MCP tools, so a call that needs an approval waits at the API's MCP server until someone answers, as coding agents' calls do |
| Coding agents | Otterflo starts the popular coding agents on a task, the way T3 Code does: Claude Code, Codex, OpenCode (the default), Cursor, Gemini CLI, Grok Build, Kiro, Pi, Muse Code, Antigravity, fx, GitHub Copilot, and any agent that speaks the Agent Client Protocol (ACP). Each runs in the run's sandbox through the best interface it offers:<br>• ACP where it exists<br>• its own SDK or server where that gives better events and permission control (for example the Codex app-server or the Claude Agent SDK)<br>• its CLI otherwise<br>Open-source agents such as OpenClaw, Hermes Agent and nanoclaw can run the same way later; for now they work over MCP. The runner runs each run (sandbox, progress, approvals, budget), and the agent does the work. Every agent is an entry in one registry, so adding one needs no migration. An agent starts only once it has run a task end to end through Otterflo (the registry's `verified`): Codex is wired but stays off until then |
| Agents over MCP | ChatGPT, Claude, Gemini, Grok, Muse, Manus, Perplexity and any other MCP client connect to the MCP server with a workspace key or OAuth, and work with their owner's access. Otterflo can't start them: a task assigned to one waits until it next checks in (`next_task`), so the picker says "Assign" instead of "Start". The ones Otterflo knows are in the registry too, so pickers can list them |
| Sign-in | On the person's own Mac (desktop app) or on a runner, a coding agent can use the person's own subscription: they sign in once with the agent's CLI, as in T3 Code, and the run uses their plan instead of credits. In the cloud, agents use the workspace's API keys |
| Models | Workspace admins add providers with their own keys, or use the deployment's included models, or, on a server linked to Otterflo Cloud, Otterflo Cloud's models through its model gateway. Each agent has a default model, and a run can pick another. An agent's small, quick calls (Claude Code's small fast model) go to the workspace's fast model |
| Sandboxes | Pluggable: Docker on a self-hosted install or on a customer's runner, and a hosted microVM provider (E2B) in the cloud, where many customers' code shares machines. A run on a person's own Mac has none: it is their own Claude Code, in their workspace on that Mac. Each sandbox sits on an internal network of its own, where it reaches only the API's MCP endpoint and the runner's proxies: models, git, the workspace view's storage, and the public package registries (installs only, with a token per run). Sandboxes can't reach each other. Internet access ("egress") follows the run's `webfetch` rule, up to the server's own setting |
| Approvals and budgets | Part of the loop. The workspace's rules (Always allow, Allow in Auto, Ask first, Blocked) decide whether a tool call runs, pauses for an approval card, or is never offered. Changes that can be undone (a new version, a restore, a task, the sandbox's commands) are Allowed by default, and deleting, sending, spending and access changes ask. A run picks one of four modes on top: Ask before changes, Accept edits, Auto (the default) or Full access, up to the highest mode the workspace allows, and the API writes every sandbox tool's rule into the run's context, so runners and Macs never fall back on their own defaults. A run can also plan first: every change tool is Off until its person approves the plan it proposes with the MCP tool `propose_plan`, and then its mode's rules apply for the rest of the run, at the MCP server from its next call and in the runner through a `rules` control, without restarting the agent. A run can ask before each change instead (the Ask permission mode): every tool that changes something is Ask for it, on top of its mode, with Off still holding; with plan first, once its plan is approved. A run's change made without a card shows in the run as "Done · Undo". A coding agent's card that nobody answers expires after a few minutes, and the agent carries on without the tool. Every run has a time budget, plus a spend budget when it uses the workspace's keys, and can be stopped |
| Keys and rules for coding agents | Nothing in a sandbox is trusted: the agent's shell can read whatever is there. So the real model key never enters it: the agent calls its model through the runner's model proxy with a token for the run, and the proxy adds the key and counts the tokens against the budget. And the MCP server applies the run's rules to every call made with the run's token, so a call can't skip its approval by going around the agent's own checks |
| Images | `generate_image` (`contracts/model-routing.md`, "Images") is the API's own call to an image model, for every agent over MCP: Nano Banana 3, else Nano Banana 2.1, served the way the run's model is (the workspace's own Google key, the included image models, or a token Otterflo Cloud mints for the call), so no key reaches a runner or a sandbox. Effort sets the size; the worst case is held from the run's own limit and its budgets before the call and the cost charged after (`contracts/spend.md`, "Images"); the image is saved as a new version and shown in the run as "Done · Undo" with a preview |
| Search answers | Otterflo's answer at the top of search in the ⌘K palette (`contracts/search.md`, "Answers") is the one model call the API makes itself, not a run: no sandbox and no tools, only text from the sources the search finds for the person, with its hidden parts. It uses the workspace's fast model on the key that serves it (its own provider, the included models, or a token Otterflo Cloud mints for the answer), checks private endpoints as the model proxy does, and is priced with the runner's own price table (`packages/model-prices/prices.json`, which both read; shared cases pin their arithmetic). Its worst case is held from the person's and the workspace's budgets before the call and charged at the provider's counts after (`contracts/spend.md`, "Search answers") |
| Web tools | `web_search` and `web_fetch` on the MCP server, for every agent, Claude Code included (`contracts/web-tools.md`): the API calls the web service with the deployment's credentials (Otterflo Cloud's on a server linked with `models` on, or one of the server's own at `WEB_SERVICE_URL`), so agents search and read public pages without their sandbox going online, and no key reaches a sandbox. Addresses are checked before the call and where the page ended up, pages are cut at 50,000 characters, and each call is priced in the budgets through the same holds as plugin calls. A stored `webfetch` rule of Off turns both Off |
| Built-in lookups | Every other lookup of the catalog (`packages/lookups`, `contracts/lookups.md`), a tool of its own on the MCP server while the lookup service can answer it and the workspace's switches (by category, by lookup, by team folder) leave it on: `apps/api/src/lookups`. The lookup service is the web service (Otterflo Cloud's with `models` on, or the server's own at `WEB_SERVICE_URL`); the API asks it which lookups it can answer and at what price, holds a call's worst case from the monthly cap ($20 a workspace until an owner changes it; `lookup_settings`, `lookup_usage`, the web tools counted too) and the budgets, and charges what it cost. A lookup turned off can name a plugin account that answers it instead: agents are told in the server's instructions. Plugins › Lookups reads and changes the switches over REST |

Every run gets an access token narrowed to what it needs, acts for the person who started it, and records each step in the activity of its chat or task.

## Runners

One Rust program, the runner (`apps/runner`), carries out every agent run. It replaced the TypeScript worker, which ran them until 2026-11-23.

A runner holds **connections**, of one kind or both:

- **Server:** the runner sits inside an Otterflo deployment (our cloud, or a self-hosted install) and takes runs for every workspace from the deployment's job queue. It is trusted.
- **Remote:** the runner dials out to the API with a token for one workspace. It runs on a customer's own machine or network, or as the desktop app on a person's Mac (a token for one person). It is not trusted: it only ever sees runs sent to it, and gets tokens scoped to each run. Built for one workspace (2026-11-24): `contracts/remote-runners.md`. The desktop app's token for one person (2026-11-27) runs that person's own task and chat runs with their own Claude Code, without a sandbox: `contracts/remote-runners.md`, "A person's Mac".

One runner can hold both at once, for example a machine that runs a self-hosted install's jobs and is also the runner for a cloud workspace.

```
                    ┌─────────────────────────────┐
                    │ Product API                 │
                    └──▲───────────────────▲──────┘
          job queue    │                   │  outbound HTTPS
   (server connection) │                   │  (remote connection)
   ┌───────────────────┴──────┐   ┌────────┴───────────────────────┐
   │ Runner in the deployment │   │ Runner on a customer's network │
   │ every workspace          │   │ or the desktop app on a Mac    │
   └──┬───────────────────────┘   └──┬─────────────────────────────┘
      │ a sandbox per conversation,  │ a sandbox per run (a Mac runs
      │ paused between runs          │ without one), plus the
      ▼ (microVMs in the cloud)      ▼ workspace's private databases
```

**Where a run goes.** Every run has a `where`: the deployment's runners, a named runner, or a person's Mac. A workspace can use hosted runners, its own, or both. It sets a default per workspace or team, and a run can pick another ("Runs on" in the agent picker). Proposed 2026-11-28 (`contracts/run-locations.md`): three locations (the person's laptop, a server of theirs or the team's, Otterflo's sandboxes), a run order per person with automatic fallbacks that never change who pays without the person's prior yes.

**What a runner does for a run:**

1. Claims the run and fetches its context from the API.
2. Starts a sandbox on a network of its own, or resumes the one its conversation (a chat or a task, plus its person) keeps between runs, then starts the agent inside it (`contracts/agent-runs.md`, "Sessions"). A person's Mac starts no sandbox: it runs their own Claude Code. Every agent, the built-in one included, is started through the best interface it offers, ACP first. The built-in agent ships as its own image, so the runner treats every agent the same way.
3. Serves the model proxy: the agent's model calls go through the runner with a token for the run, and the runner adds the key and counts the tokens against the budget. On a remote runner the person can also use their own agent sign-in or a local model.
4. Sends the agent's MCP calls to the API with the run's token, so the API's rules apply to every call.
5. Streams the run's events to the API, relays approval cards and answers, and stops the run when asked.
6. Keeps a record of each run, so it can pick its runs back up after a restart.

A remote runner also holds the workspace's private databases and serves them as mounts, so their credentials never leave the customer's network ("Mounted tools").

**One protocol.** Claiming runs, context, events, approvals and stop are API calls, so a remote runner uses the same calls over its outbound connection. Server runners start on the internal job queue, and move to the same calls later, so there is one path and no runner needs a token that opens every run.

**How runs moved from the TypeScript worker** (done 2026-11-23):

1. The runner was built beside the worker. Coding agents moved first: sandboxes, harnesses and the model proxy were ported from the worker, with its tests as the spec.
2. The built-in agent moved into its own image (`apps/agent`), speaking ACP. Its approval waits moved from Mastra's durable workflows to the API's MCP server, which holds a call until someone answers, as it does for coding agents. On 2026-12-09 it moved from Mastra to the Pi SDK and into a coding agent's sandbox.
3. The worker was retired. The sandbox images and the agents' versions live in `sandbox/`.

## Mounted tools

Connected tools such as a production database, GitHub or Google Drive will appear in the tree as mounts. A mount entry holds names and sizes only. Opening one goes through the API's source gateway (a connection, or a runner inside the customer's network), never through the storage service. The storage service never holds database rows.

### Code repositories

**Built (backend, 2026-11-27): `contracts/github.md`.** A GitHub repo is mounted at a real path in a team folder (`/Engineering/projects/acme/app`): one tree, where git owns the files inside a repo folder and Otterflo owns the rest. A task run whose folder holds a repo (and a chat run, for the repos its person can read) gets a git checkout at the same path inside its sandbox. It starts on the repo's base branch; the conversation's own branch is made the first time the run changes the repo, and its work leaves as commits, a push and a pull request.

- **Keys stay out of sandboxes.** The sandbox fetches and pushes through the runner's git proxy with a token for its run; the runner serves fetches from its own mirror of the repo and adds the upstream's header on the way out (`contracts/agent-runs.md`, "Git proxy"). Pushes go to the run's branch only, and each is an approval (`git_push`).
- **One seam to GitHub.** A provider does what needs GitHub: the git upstream, the REST calls and webhook intake. `direct` is the server's own GitHub App, for self-hosting; `cloud` is Otterflo's App through Otterflo Cloud, so a self-hosted server registers none (`GITHUB_PROVIDER=auto` picks `direct` when the server has an App, else `cloud`). Both act as the App and share the REST code; the cloud's pass-through, git proxy and webhook routing stand between `cloud` and GitHub. The git proxy, mirrors and approvals stay in the runner either way.
- Pull requests open through the API when a run ends, are linked to their task, and a merge moves the task to Done; a comment or a failed check can start a routine's follow-up run on the same task (`contracts/routines.md`, "GitHub").
- **Reads for people** (a repo's branches, folders, files and pull requests in the web app) come from a runner's mirror when one has the repo, asked over Redis as data sources are, else from the provider's REST calls, cached with their ETags (`contracts/github.md`, "Reads").

### Databases and warehouses

**Built (v1, PostgreSQL, read-only): `contracts/data-sources.md`.** A source is mounted in one team folder; whoever can read the folder can query it, as their audience (a set of teams), and each column is visible, masked or hidden per audience. The connector runs in the runner (`apps/runner/src/sources`), never in a sandbox: agents use it only through the MCP tools `list_sources`, `describe_source` and `query_source`. The API sends each request to the runners over Redis, sealed with a key derived from `AGENTS_SERVICE_TOKEN`, and waits for the sealed reply; it never connects to a runner, so a runner on a customer's network can serve the same requests later by dialing out. The tree's mount entries come later: for now the API lists sources by folder.

The runner reads databases and warehouses through one source interface. For each source it can:
- list what's there (schemas, tables, columns) for the tree;
- run read-only queries, with row and time limits;
- return results with masking applied.

Agents use sources through MCP tools (describe a table, run a read-only query). People see them as mounts.

| | Sources |
|---|---|
| First | PostgreSQL, MySQL (MariaDB and PlanetScale speak it too), SQL Server, and Supabase (Postgres underneath, with its own setup) |
| Next: databases | CockroachDB, Oracle, MongoDB, DynamoDB, Firebase, Elasticsearch, Spanner, Convex, Athena |
| Next: warehouses | BigQuery, Snowflake, Databricks, Redshift, ClickHouse, MotherDuck, PostHog |

- **Read-only and masking are enforced by the database first** where it is set up (layer (a), `enforcement: "database"`). For Postgres, the source's setup script makes a read-only login role and, for each audience, a role and a schema of masked views; the runner sets the asker's audience role in each read-only transaction. Later, MySQL views and SQL Server's dynamic data masking do the same, and hidden rows come from row-level security (Postgres, Supabase, SQL Server); v1 has no hidden rows.
- **The runner adds the layer every source has (b):** its SQL check (sqlparser, PostgreSQL dialect) resolves every column a query names against the live columns, with the asker's levels. Only one SELECT passes; hidden columns don't exist for the asker; masked columns may appear only bare in the outer select list, and their output is masked; `*`, whole rows and functions off an allowlist are refused. Every query runs in `BEGIN READ ONLY` with a statement timeout, through a cursor with row and byte caps, and Postgres' errors are cut down to their SQLSTATE.
- **Warehouses bill by the query.** A query that would cost more than a set limit asks first, using the same rules and budgets as other tools.
- **The same connectors run in two places:** in a remote runner, for private databases whose credentials never leave the customer's network; or in our cloud, as a direct connection to a database that is reachable from the internet.

## Plugins and Otterflo Cloud

**Built 2026-11-28: `contracts/plugins.md`, `contracts/cloud-services.md`** (with a fake Otterflo Cloud and a fake mail client in development and tests). A plugin is anything external a workspace's agents can use: an app account (a mailbox, a Notion workspace), GitHub and its repos, or a database. The Plugins activity lists what is connected, what agents did with each lately and asked for, and the catalog to connect more; each plugin has a page with its reads, changes and triggers, one rule per group. Settings › Plugins keeps the server's Otterflo Cloud link and the plugin agent rules.

- **Otterflo Cloud's connect service holds app accounts:** their OAuth consent through Otterflo's own apps, their tokens and the calls to each provider. Notion is the first provider in its catalog, others as each comes back, and IMAP mailboxes; the server can't tell how an account is held. A self-hosted server reaches it with one key for the server, linked by a server admin (`apps/api/src/cloud`); hosted Otterflo with its service token. The same link carries Otterflo Cloud's models, GitHub App and storage, each optional.
- **Otterflo is the gatekeeper.** Its rules and approval cards apply before any call leaves Otterflo. Agents never see the server's key: they use Otterflo's own tools, and the product API calls the connect service for them.
- **The open-source core doesn't need Otterflo Cloud.** Without a link, GitHub (Otterflo's own GitHub App), databases and IMAP mailboxes on Otterflo's own mail client still work; IMAP stays on the server even when linked.
- **Events come by an outbound long poll:** one API instance (an advisory lock) reads the cloud's queue for the server, so a private server needs no inbound route.
- **Reads run, changes that leave the account ask.** Each account has a rule per ability (read, draft, send, post, organize, refund, spend…): reads, drafts and organizing run by default, everything else asks. A write waits on an approval card that shows exactly what goes out, and can wait in the Inbox for a day past its run. Plugin calls through the cloud are part of the plan until they are priced: no money in Otterflo's budgets.
- **What an agent read through an account is that account's.** In a shared chat, readers who couldn't use the account don't see the calls on it, nor anything the run said after them, as with folders ([contracts/chat-sharing.md](../contracts/chat-sharing.md), "Plugins"). In a task run, what it drew from someone's own account shows to that person only, owners and admins included ([contracts/plugins.md](../contracts/plugins.md), "Task runs").
- **A card's images from other sites** come through the API, for the people who see the card, so the web app's content policy stays strict ([contracts/plugins.md](../contracts/plugins.md), "Images on a card").

## Deploying

- Both services start on one Postgres cluster, in separate schemas with no cross-schema queries. Either can move to its own database later without code changes.
- The storage service keeps no state of its own, so it scales by adding instances. Instances share live events through Postgres `LISTEN`/`NOTIFY`. The live view is the exception: a workspace's live rooms are held in memory by one instance at a time (a lease in `storage.live_rooms`), so more than one instance needs the edge to send each workspace's `/v1/live` to the same one.

## Build order

1. Storage service: tree, uploads, versions, undo, live feed. Product API: accounts, workspaces, team folders, tokens, chats, MCP. Web workbench.
2. Agent chat: agents that answer in chats and work on files, with approvals and an undo for every change.
3. Runner (Rust): agent runs in server mode first (done: it runs every run). Then remote mode on a customer's machine (done: runs and PostgreSQL sources, `contracts/remote-runners.md`), with read-only, masked databases mounted in the tree: PostgreSQL, MySQL, SQL Server and Supabase first, then more databases and warehouses.
4. Desktop app and sync engine, Mac first.
5. More mounted tools and plugins.
