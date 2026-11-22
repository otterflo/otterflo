# Tasks API

Tasks are Markdown files with front matter, in a project's `tasks/` folder or a team folder's `tasks/` folder (format: `docs/specs/tasks-and-projects.md`). The product API reads and writes them through the storage service, as the person acting, and keeps an index for boards and filters.

## Team keys

- Each team has a `key` of 2–5 uppercase letters, unique in the workspace, used in task IDs.
- The key is derived from the team name when the team is created, and owners and admins can change it.
  - `POST /v1/workspaces/:id/teams` takes an optional `key`; `PATCH /v1/workspaces/:id/teams/:teamId` takes `{ key }`. Keys are upper-cased; a taken key answers `409`.
  - Changing a key doesn't rename existing tasks: they keep their IDs, and new tasks use the new key with the same counter.
- Sample keys: General `GEN`, Marketing `MKT`, Sales `SAL`, Development `DEV`, Customer data `DATA`, Customer success `CS`.
- The API keeps a task counter per team. A task file written by hand with a higher number (`MKT-50`) moves the counter past it.
- Team responses gain `key`.

## Endpoints

| Method and path | Body | Returns |
|---|---|---|
| `GET /v1/workspaces/:id/projects?teamId=` | | `Project[]` |
| `POST /v1/workspaces/:id/projects` | `{ teamId, name, lead?, targetDate?, status? }` | `201` Project. Creates the folder `/<Team>/<Project>/` with `project.md` and an empty `tasks/` folder |
| `GET /v1/projects/:projectId` | | Project |
| `PATCH /v1/projects/:projectId` | `{ name?, lead?, status?, targetDate? }` | Project. Renaming renames the folder |
| `GET /v1/workspaces/:id/tasks` | Query: `teamId`, `projectId`, `status`, `assignee` (`me`, `user:<id>` or `agent:<id>`), `startedBy=me`, `q` | `TaskSummary[]`, from the index |
| `POST /v1/workspaces/:id/tasks` | `{ teamId, projectId?, title, description?, status?, priority?, assignee?, labels?, due? }` | `201` Task. Writes the file and assigns the ID (`MKT-12`) |
| `GET /v1/tasks/:taskId` | | Task. `taskId` is the readable ID, such as `MKT-12` |
| `PATCH /v1/tasks/:taskId` | `{ title?, description?, status?, priority?, assignee?, labels?, due?, rank?, baseVersion? }` | Task. Rewrites the file; a stale `baseVersion` returns `409` with the current task |
| `POST /v1/tasks/:taskId/comments` | `{ content }` | `201` Comment. Comments live in the API, not in the file |
| `GET /v1/tasks/:taskId/activity` | | Comments, runs and file versions, merged by time |
| `POST /v1/tasks/:taskId/runs` | `{ agent, model?, where?, budget?, mode? }` | `201` Run (`contracts/agent-runs.md`, with `kind: "task"`). Moves the task to In progress, assigned to the agent; when the run finishes, it moves to In review, assigned back to the person. `409` while a run is on the task; `403` for a mode above the workspace's `maxRunMode`. See "Agent runs" below |
| `POST /v1/workspaces/:id/tasks/reindex` | owner or admin | `202` `{ "status": "started" }`. Rebuilds the index from the files |

## Shapes

- **Project:** `{ id, teamId, name, status, lead, targetDate, path, nodeId, progress: { done, total }, error }`
  - `name`, `path` and `nodeId` are the project's folder. `lead` is `{ type: "user", id, name }` or null.
  - `progress`: `done` counts tasks in Done; `total` counts the project's tasks except canceled ones.
- **TaskSummary:** `{ id, title, status, priority, assignee, labels, due, rank, teamId, projectId, path, updatedAt, error, running }`
  - `error` is null, or why the file is not a valid task. `id` is null only for a file without an ID.
  - `assignee` is `{ type: "user" | "agent", id, name }`.
  - `running` is `{ runId, agentName, startedFor, startedAt }` while an agent run is on the task (queued, running or waiting for approval), and null otherwise. `startedFor` is the name of the person the run acts for, so the board shows "<agentName> for <startedFor>". `startedAt` is when that person started the run.
- **Task:** `TaskSummary` plus `{ description, nodeId, version, startedBy, createdAt, createdBy, updatedBy }`.
  - `startedBy` is `{ type: "user", id, name }` or null: who started the task's latest run. `createdBy` and `updatedBy` are `{ userId, name, agent: { id, name } | null }`, as the storage service records them.
- **Comment:** `{ id, taskId, content, author: { userId, name, agent }, createdAt }`.
- **Activity item:** `{ type: "comment" | "version" | "run", at, by, comment?, version?, restoredFrom?, changes?, run? }`, oldest first.
  - `changes` lists `{ field, from, to }` for title, status, priority, assignee, labels, due, rank and id, and `{ field: "description" }` when the description changed.
  - It is empty for the first version, and null for versions older than the 30 newest.
  - A run is one item, at the time it started. `run` is the Run as it is now (`contracts/agent-runs.md`), with its status, summary, error and changed files. `by` is the person it acts for, with its agent. The activity lists the 200 newest runs.
- **Status:** `backlog`, `todo`, `in_progress`, `in_review`, `done` or `canceled`.
- **Priority:** `urgent`, `high`, `medium`, `low` or `none`.
- **Project status:** `backlog`, `planned`, `in_progress`, `paused`, `completed` or `canceled`.

## Index

- The index is built from storage change events on `otterflo:changes`, read with its own consumer group `api-tasks` (separate from the activity log's `api`), for files that match `**/tasks/*.md` and `**/project.md`.
  - A task file is a `.md` file directly in a folder named `tasks/` inside a team folder. A project is a folder inside a team folder that holds a `project.md`.
  - A folder that is renamed, moved or deleted brings the rows inside it along.
  - The API's own writes update the index at once, so a board read right after a change shows it.
- It runs milliseconds behind the files.
- A file that fails to parse is listed with an error flag. It is never dropped silently.
  - Two files with the same ID: the older one keeps it, and the newer one is listed with an error. Runs belong to the older one: the copy shows no `running` and no runs in its activity, and can't start one.
- `running` comes from the runs table in the same query, so the board needs one request.

## Inbox

There is no Inbox endpoint. The web app shows two lists side by side:

- `GET /v1/workspaces/:id/approvals?status=pending`: the caller's approval cards (`contracts/agent-runs.md`).
- `GET /v1/workspaces/:id/tasks?status=in_review&startedBy=me`: tasks waiting for review whose latest run the caller started.

`TasksService.listInReviewStartedBy(workspaceId, userId)` gives the second list inside the API.

## MCP tools

Added to the six file tools in `contracts/product-api.md`:

| Tool | Does |
|---|---|
| `list_tasks` | Tasks by team, project, status or assignee |
| `get_task` | One task with its description, properties and recent activity |
| `create_task` | A new task |
| `update_task` | Status, assignee, priority or a comment |
| `next_task` | The next task assigned to this agent that no agent run is working on |

- In MCP tools, `team` is a team's name or key and `project` a project's name, as they appear in paths. `assignee: "me"` is the calling agent.
- `next_task` skips tasks an agent run is working on (queued, running or waiting for approval), so an assistant over MCP doesn't pick up a task a coding agent with the same id is on.
- Tasks with an agent run on them carry `running: "<agent> for <person>"`. `get_task`'s recent activity includes runs.
- `update_task` also changes the title, description, labels and due date, and takes `baseVersion` like `write_file`.
- Changes through MCP are recorded as "<agent> for <person>", like file changes.

## Details

### Files

- New task files are named `<ID> <Title>.md`, such as `MKT-12 Draft launch emails.md`. Characters some desktops can't use in file names are left out; the title in the front matter is kept as written.
- A title change renames the file. Every other change only edits the front matter values it changes, so comments, other keys and the body stay as they were.
- `project.md` front matter holds `name`, `status`, `lead` (`user:<id>`) and `target_date`. The project's name is its folder's name; the API keeps `name` in the file in step.
- `POST /v1/workspaces/:id/projects` on a folder that exists without a `project.md` turns that folder into the project. A folder that already has one answers `409`.

### Defaults and ordering

- A new task is in `todo` with priority `none` unless the body says otherwise, at the end of its column.
- A status change without a `rank` puts the task at the end of its new column.
- Lists are sorted by status column, then rank (compared by character codes), then task number.
- `rank` is a fractional index in the format of the `fractional-indexing` package (`a0`, `a0V`, `a1`). Clients make one between two neighbours with that package.

### Requests

- `lead` is a member's user id; `null` clears it. `assignee` is `"me"`, `"user:<id>"` (a workspace member), `"agent:<id>"`, or `null` to unassign.
- `GET /v1/workspaces/:id/tasks` filters:
  - `status` takes one status or several separated by commas.
  - `assignee` also takes `none`, for unassigned tasks.
  - `startedBy` is the person who started the task's latest run: the file's `started_by`, which every run start sets. It takes `me` or `user:<id>`.
  - `q` matches the ID, title or description, regardless of case.
- `/v1/tasks/:taskId` routes find the task in `?workspaceId=`, or else the active workspace (an API key's workspace). Task IDs are unique within a workspace, not across workspaces.
- A stale `baseVersion` answers `409` `{ "error": { "code": "conflict", "message", "current": Task } }`. Without `baseVersion`, a change applies to the latest version.
- Members see the tasks and projects of General and of their teams. Owners and admins see every team's. A `teamId` the caller can't reach answers `403`.

### Agent runs

`POST /v1/tasks/:taskId/runs` hands a task to an agent. Anyone who can change the task can start one, with their own access as the agent's ceiling.

- **Body.**
  - `agent` is an agent id from the registry (`packages/agent-registry`) that this server can start: `otterflo` always, and a verified coding agent (`opencode`, `claude-code`) while an agent worker can run it (`contracts/agent-runs.md`, "Agent kinds"). Codex stays off until it is verified. An unknown agent, or one this server can't start, answers `400` with a message that names it ("<agent> can't run tasks on this server yet"); so does one the workspace turned off ("<agent> is turned off for this workspace…"). Assistants that work over MCP aren't started (`400`): they are assigned, and pick the task up with `next_task`.
  - `model` is `{ provider, id }`; default: the workspace's default model.
  - `where` is where a coding agent runs, its sandbox kind: `docker`, `runner`, `desktop` or `hosted` (default `docker`). The built-in agent runs inside the agent worker, so it takes none (`400`).
  - `budget` is `{ maxCostCents?, maxMinutes? }`, merged over the workspace's default budget.
  - `mode` is `ask_before_changes` (the default), `accept_edits` or `full_access` (`contracts/agent-runs.md`, "Run modes"). A mode above the workspace's `maxRunMode` answers `403`, and nothing changes.
- **Start.**
  - The task's file must own its ID (not copy another file's) and must parse; otherwise `400`.
  - The API creates the run (`kind: "task"`), then moves the task to In progress as the person, recorded as "<agent> for <person>", with `started_by` set to the person and the assignee set to the agent (`agent:<id>`). Then it queues the run. If the move fails, the run is taken back and the error is returned.
  - If the run can't be queued (Redis is down), the run fails ("The run could not be queued"), the task goes back to the status and assignee it had, and the start answers `503`. A person who changed the task in between keeps their change.
  - The instruction is the task's ID, title and description, the path of its file, and the folder to work in: the project folder, or the team folder for a task without a project. The worker's context has that folder as `folder`; a coding agent works on a copy of it.
  - One run at a time per task: while one is queued, running or waiting for approval, another start answers `409` `{ "error": { "code": "conflict", "message", "runId" } }`. Starts on one task take turns, so two at once can't both win.
- **End.** When the last event of a task run is stored, the task's assignee goes back to the person who started the run (`user:<id>`), so it shows in their My tasks, whether the run finished, failed or was stopped. A person who assigned it to someone else while the run worked keeps that assignee. A newer run on the task has the say instead.
  - `finished`: the task also moves to In review, as the agent for the person, if it is still In progress. A person who moved it elsewhere while the run worked keeps it where they put it.
  - `failed` or `stopped`: the status stays as it is.
  - In every case the run shows in the task's activity, with its summary, error, changed files and conflicts.
  - The run-ended hook fires at least once; repeating it changes nothing.
- **Who sees runs.** Anyone who can reach the task's team sees its runs and their events. Owners and admins can also stop them. Only the person a run acts for answers its approvals (`contracts/agent-runs.md`, "Who can see runs").

The runs service connects through these `TasksService` methods:

- `setStatusAs({ workspaceId, taskId, userId, status?, agent?, startedBy?, onlyFrom?, assignee?, assigneeIf? })` changes the status as that person, recorded as "<agent> for <person>". `startedBy` (a user id) is saved as `started_by`. With `onlyFrom`, the task changes only while its status is one of those. `assignee` (`user:<id>`, `agent:<id>` or null) changes the assignee too; with `assigneeIf`, only while the assignee is still that. Without `status`, only the assignee changes (a failed or stopped run).
- `listInReviewStartedBy(workspaceId, userId)` lists the tasks in In review whose latest run that person started, for the Inbox.
- `forRun`, `folderOf` and `canSeeRuns` read a task for a start, the folder for the worker's context (with its share root, for the run's storage token), and whether someone may see a task's runs.

### What changed on 2026-11-22

- A run's start assigns the task to the agent (`agent:<id>`), and a finished run gives it back to the person who started it.
- A start that can't be queued puts the task back to its status and assignee from before.
- Coding agents can be started while an agent worker can run them.
- A start above the workspace's `maxRunMode` answers `403`.

### What changed in the follow-ups (2026-11-22)

- A failed or stopped run gives the task back to the person who started it, as a finished one does; the status stays.
- `next_task` skips tasks an agent run is working on.
- Codex can't be started until it is verified; an agent the workspace turned off, or an assistant over MCP, answers `400`.
