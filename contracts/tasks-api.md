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
| `POST /v1/workspaces/:id/projects` | `{ teamId, name, lead?, targetDate?, status? }` | `201` Project. Creates the folder `/<Team>/<Project>/` with `project.md` and an empty `tasks/` folder. `tasks` (in any case) is not a project name: it is the team's tasks folder (`400`) |
| `GET /v1/projects/:projectId` | | Project |
| `PATCH /v1/projects/:projectId` | `{ name?, lead?, status?, targetDate? }` | Project. Renaming renames the folder; not to `tasks` (`400`) |
| `GET /v1/workspaces/:id/tasks` | Query: `teamId`, `projectId`, `status`, `assignee` (`me`, `user:<id>` or `agent:<id>`), `startedBy=me`, `q` | `TaskSummary[]`, from the index |
| `POST /v1/workspaces/:id/tasks` | `{ teamId, projectId?, title, description?, status?, priority?, assignee?, reviewer?, labels?, due?, design? }` | `201` Task. Writes the file and assigns the ID (`MKT-12`) |
| `GET /v1/tasks/:taskId` | | Task. `taskId` is the readable ID, such as `MKT-12` |
| `PATCH /v1/tasks/:taskId` | `{ title?, description?, status?, priority?, assignee?, reviewer?, labels?, due?, design?, rank?, baseVersion? }` | Task. Rewrites the file; a stale `baseVersion` returns `409` with the current task |
| `POST /v1/tasks/:taskId/comments` | `{ content }` | `201` Comment. Comments live in the API, not in the file. `400` for a file that doesn't own its ID ("Index") |
| `GET /v1/tasks/:taskId/activity` | | Comments, runs and file versions, merged by time |
| `POST /v1/tasks/:taskId/runs` | `{ agent, model?, where?, budget?, mode?, fixesCheck? }`. `fixesCheck: { pullRequest, check }` marks a run "Fix the failing check" starts, once the API has checked it on GitHub (`400` otherwise; `contracts/github.md`, "Fixing a failed check") | `201` Run (`contracts/agent-runs.md`, with `kind: "task"`). Moves the task to In progress, assigned to the agent; when the run finishes, it moves to In review, assigned back to the person. `409` while a run is on the task; `403` for a mode above the workspace's `maxRunMode`. See "Agent runs" below |
| `POST /v1/workspaces/:id/tasks/reindex` | owner or admin | `202` `{ "status": "started" }`. Rebuilds the index from the files |
| `POST /v1/workspaces/:id/tasks/repair` | `{ nodeId, baseVersion? }` | Task. Rewrites a task file that doesn't read cleanly. See "Files that don't read cleanly" |
| `POST /v1/workspaces/:id/tasks/check` | `{ path, text }` | `{ task: boolean, error, recovered, fields }`. Reads `text` as the index would read a file at `path`, without saving. See "Files that don't read cleanly" |

## Shapes

- **Project:** `{ id, teamId, name, status, lead, targetDate, path, nodeId, progress: { done, total }, error }`
  - `name`, `path` and `nodeId` are the project's folder. `lead` is `{ type: "user", id, name }` or null.
  - `progress`: `done` counts tasks in Done; `total` counts the project's tasks except canceled ones.
- **TaskSummary:** `{ id, title, status, priority, assignee, reviewer, labels, due, design, rank, teamId, projectId, path, nodeId, updatedAt, error, recovered, lastGoodVersion, unreadFields, running, lastRun }`
  - `error` is null, or why the file is not a valid task, in plain words for the person who has to fix it. `id` is null only for a file without an ID.
  - `recovered`, `lastGoodVersion` and `unreadFields`: see "Files that don't read cleanly".
  - `assignee` is `{ type: "user" | "agent", id, name }`.
  - `reviewer` is `{ type: "user", id, name }` or null: who approves the task (a design request's reviewer, `contracts/design.md`, "Design requests"). `design` is the workspace path of the `.design` folder the task tracks, or null. Both are front matter keys, `reviewer: user:<id>` and `design: /Marketing/Spring launch/social-posts.design`; a new file has `reviewer` after `assignee` and `design` after `due`.
  - `running` is `{ runId, agentName, startedFor, startedAt }` while an agent run is on the task (queued, running or waiting for approval), and null otherwise. `startedFor` is the name of the person the run acts for, so the board shows "<agentName> for <startedFor>". `startedAt` is when that person started the run.
  - `lastRun` is `{ status, changedFiles }` for the task's newest agent run, of any status (`queued`, `running`, `waiting_approval`, `finished`, `failed` or `stopped`), and null when it has none. `changedFiles` is how many files the run changed (the Run's `changedFiles`), so In review cards don't read each task's activity. Like `running`, only the file that owns the ID has one.
- **Task:** `TaskSummary` plus `{ description, version, startedBy, createdAt, createdBy, updatedBy }`.
  - `startedBy` is `{ type: "user", id, name }` or null: who started the task's latest run. `createdBy` and `updatedBy` are `{ userId, name, agent: { id, name } | null }`, as the storage service records them.
- **Comment:** `{ id, taskId, content, author: { userId, name, agent }, createdAt }`.
- **Activity item:** `{ type: "comment" | "version" | "run", at, by, comment?, version?, restoredFrom?, changes?, run? }`, oldest first.
  - `changes` lists `{ field, from, to }` for title, status, priority, assignee, reviewer, labels, due, design, rank and id, and `{ field: "description" }` when the description changed. `assignee` and `reviewer` are shown as `{ type, id, name }`.
  - It is empty for the first version, and null for versions older than the 30 newest.
  - A run is one item, at the time it started. `run` is the Run as it is now (`contracts/agent-runs.md`), with its status, summary, error and changed files. `by` is the person it acts for, with its agent. The activity lists the 200 newest runs.
- **Status:** `backlog`, `todo`, `in_progress`, `in_review`, `done` or `canceled`.
- **Priority:** `urgent`, `high`, `medium`, `low` or `none`.
- **Project status:** `backlog`, `planned`, `in_progress`, `paused`, `completed` or `canceled`.

## Index

- The index is built from storage change events on `otterflo:changes`, read with its own consumer group `api-tasks` (separate from the activity log's `api`), for files that match `**/tasks/*.md` and `**/project.md`.
  - A task file is a `.md` file directly in a folder named `tasks/` inside a team folder. A project is a folder inside a team folder that holds a `project.md`.
  - A folder that is renamed, moved or deleted brings the rows inside it along. A folder's delete is checked against storage when it is applied: if a folder is at that path again (the deleted one came back, or another was moved or renamed there, and that event was applied first), its files keep their rows, and only the rows of files that aren't there go.
  - The API's own writes update the index at once, so a board read right after a change shows it, and a task can be started the moment it is created. The change events for the same file never take the row away meanwhile: indexing a file removes only a row of the other kind (a task file that became a project.md, or back).
- It runs milliseconds behind the files.
- A file that fails to parse is listed with an error flag. It is never dropped silently.
  - A task file or `project.md` larger than 512 KB is listed with an error ("… is larger than 512 KB, so Otterflo doesn't read it"), by its size, without being read. `GET /v1/tasks/:taskId` shows it with that error; changing it answers `400`.
- **Each ID is bound to one team folder:** the one whose team key issued it (`MKT-12` to the team with the key `MKT`), as the API creates the task or as the index first sees a file with it. A team that changes its key keeps its IDs. An ID is never given out twice, even after its file is deleted.
  - The file that owns an ID is its first file in that team folder. If that file is deleted or leaves the folder, the file there that claimed the ID next owns it. A file claims its ID when it gets it: moving an older file in, or changing a file's `id`, claims it then, so it wins nothing.
  - Comments, runs and the activity's runs belong to the file that owns the ID. Any other file with the ID is listed with an error and gets none of them: no `running`, no comments or runs in its activity, no new comments (`400`), and no runs (`400`).
  - A copy in the same team folder is told which file owns the ID: "MKT-12 is also the ID of /Marketing/tasks/MKT-12 Draft.md. Give this file another id." A copy in another team folder is not, since its person may not reach that folder: "MKT-12 belongs to a task in another team folder. Give this file another id."
  - `/v1/tasks/:taskId` finds the file that owns the ID when the caller reaches it, else a copy they reach.
- Change events apply in any order: each row keeps the last event it took (`seq`), and an older one that comes late is ignored. A file is indexed as storage has it when its event is applied. A failed event is retried, and skipped after 8 failures of its own, counted in Redis per event (`otterflo:tasks-index:failures:<entry id>`, kept a day, deleted once the event is applied or skipped). Failures while storage or Postgres is down don't count, however often the event is delivered meanwhile. If the stream or its consumer group disappears, the API makes the group again.
- A reindex goes on past a file it can't read: that file keeps its row, and the others are rebuilt.
- `running` and `lastRun` come from the runs table in the list's own query, so the board needs one request and one query, however many tasks it shows.
- **Task changes for routines.** When the index stores a task file it had no row for, or a newer version whose status differs and is read from the file (a status shown from the last good read, or one that can't be read, is no change), it tells the routines' task triggers (`task.created`, `task.status_changed`: `contracts/routines.md`, "Event"), in the background, so the index never waits for them. Whichever write stores a version first reports it: the API's own write or the change event. A reindex reports nothing.

## Files that don't read cleanly

People edit task files by hand, in Otterflo's Markdown view, in their own editor through sync, or through an agent, and a slip must never make a task disappear. So the API reads task files forgivingly, never hides one that doesn't read, and can put one right. (The web app hides the front matter from people altogether: `docs/specs/tasks-and-projects.md`.)

**Forgiving reading.** Before a field counts as unreadable, the reader recovers these slips. The task then reads as valid, with `recovered: true`:
- Front matter that isn't valid YAML, such as a colon in a value (`title: Fix: login page`), an unclosed quote or a tab: it is read line by line as `key: value`, split at the first colon. Matching quotes around a value are dropped, and `labels` may be `[a, b]` or `a, b`. A line that isn't `key: value` is a problem only when it holds a field Otterflo reads.
- A missing closing `---`: the front matter ends at the first blank line, or at the first line that isn't `key: value`.
- A missing opening `---`: a run of `key: value` lines at the top of the file is the front matter when it has `id:` and either `title:` or `status:`.
- A `design` path written loosely: without its leading slash, or with repeated or trailing slashes (`Marketing/Spring launch//social-posts.design/`).
- Status words in any case, with spaces, dashes or underscores, and common words for them: `doing`, `wip`, `started`, `active` are `in_progress`; `open`, `new`, `planned` are `todo`; `review`, `reviewing`, `qa` are `in_review`; `finished`, `complete`, `completed`, `closed`, `shipped` are `done`; `icebox`, `later`, `someday` are `backlog`; `cancelled`, `dropped`, `wontfix`, `won't do` are `canceled`. Priority: `p0` to `p3` are `urgent`, `high`, `medium`, `low`, and `normal` is `medium`.
- The file itself isn't changed by reading it. The next change the API makes to it writes it cleanly. Front matter that isn't valid YAML, or lost a `---` line, is rewritten whole, since it can't be edited in place: keys Otterflo doesn't know are kept, and lines it can't read are kept as comments. In valid YAML, a recovered status or priority is written the way Otterflo spells it, in place. A change that changes nothing writes nothing.

**Never hidden: the last good read.** When a field can't be read even so, the row keeps the value it had in the file's last version that read cleanly, and `error` says what's wrong in plain words, without YAML terms ("The status "doing!" isn't one Otterflo knows. Pick Backlog, Todo, In progress, In review, Done or Canceled.").
- `lastGoodVersion` is the file version those values come from (the current version, when it reads cleanly), or null when the file never read cleanly. A version reads cleanly when it has no `error`, recovered or not.
- `unreadFields` lists the fields shown from that version, such as `["status", "title"]`, or `[]`.
- A file that never read cleanly has `lastGoodVersion: null`. Its title comes from the file name, and fields it can't read are null; a null `status` puts it in the board's "Needs fixing" group.
- Recovered values are readable values: `unreadFields` never lists them.

**Repair.** `POST /v1/workspaces/:id/tasks/repair` `{ nodeId, baseVersion? }` writes a clean file, as the person (a new version):
- The front matter is rebuilt from the fields as the row shows them: what reads now, else the last good read, else defaults. A file with no ID gets the next ID from its team's counter; with nothing else to go on, the title comes from its file name and the status is `todo`.
- The description is the text after the front matter, or the whole file when it had no front matter Otterflo could find. Nothing else in it changes. Keys Otterflo doesn't know are kept, and lines it can't read are kept as comments. The file keeps its name.
- It answers the Task. `409` with the current Task for a stale `baseVersion`; `400` for a file that isn't in a `tasks/` folder (or is over 512 KB, or isn't text); `403` for a person who can't write the folder; `404` for a file they can't see. A file that already reads cleanly is rewritten only when it was `recovered`, else returned as it is.
- Going back to the last good version instead is the storage service's restore (`POST /v1/nodes/{nodeId}/restore` with `lastGoodVersion`).

**Checking before saving.** `POST /v1/workspaces/:id/tasks/check` `{ path, text }` reads `text` as the index would read a file at `path`, and saves nothing. It answers `{ task, error, recovered, fields }`: `task` is false for a path that isn't a task file (then the rest is null), and `fields` holds what was read (`id`, `title`, `status`, `priority`, `assignee`, `reviewer`, `labels`, `due`, `design`; `assignee` as written, `user:<id>` or `agent:<id>`, and `reviewer` as `user:<id>`). Any member of the workspace may call it; it reads no file. The web app calls it before saving a task file's raw Markdown. The MCP server's file tools run the same check after writing a task file (`write_file`, and `restore_version` for the version it went back to) and add `taskProblem` (the `error`) to their answer when it doesn't read cleanly, so an agent fixes its own slip in the same run.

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
- `create_task` and `update_task` take `reviewer` (`user:<id>`; `null` clears it in `update_task`) and `design` (a `.design` folder's path). An agent is never a reviewer, so `"me"` isn't taken there. `list_tasks` and `get_task` show them when set.
- Changes through MCP are recorded as "<agent> for <person>", like file changes.

## Details

### Files

- New task files are named `<ID> <Title>.md`, such as `MKT-12 Draft launch emails.md`. Characters some desktops can't use in file names are left out; the title in the front matter is kept as written.
- A title change renames the file. Every other change only edits the front matter values it changes, so comments, other keys and the body stay as they were. (Front matter that reads only with recovery is rewritten whole: "Files that don't read cleanly".)
- `project.md` front matter holds `name`, `status`, `lead` (`user:<id>`) and `target_date`. The project's name is its folder's name; the API keeps `name` in the file in step.
- `POST /v1/workspaces/:id/projects` on a folder that exists without a `project.md` turns that folder into the project. A folder that already has one answers `409`.

### Defaults and ordering

- A new task is in `todo` with priority `none` unless the body says otherwise, at the end of its column.
- A status change without a `rank` puts the task at the end of its new column.
- Lists are sorted by status column, then rank (compared by character codes), then task number.
- `rank` is a fractional index in the format of the `fractional-indexing` package (`a0`, `a0V`, `a1`). Clients make one between two neighbors with that package.

### Requests

- `lead` is a member's user id; `null` clears it. `assignee` is `"me"`, `"user:<id>"` (a workspace member), `"agent:<id>"`, or `null` to unassign.
- `reviewer` is `"me"` or `"user:<id>"` (a workspace member), or `null` to clear it; an agent answers `400`. `design` is the canonical path of a `.design` folder (`/Team/…/name.design`), or `null`; anything else answers `400`. The design isn't looked up: a task can name a design made after it.
- `GET /v1/workspaces/:id/tasks` filters:
  - `status` takes one status or several separated by commas.
  - `assignee` also takes `none`, for unassigned tasks.
  - `startedBy` is the person who started the task's latest run: the file's `started_by`, which every run start sets. It takes `me` or `user:<id>`.
  - `q` matches the ID, title or description, regardless of case.
- `/v1/tasks/:taskId` routes (and `POST /v1/tasks/:taskId/runs`) find the task in `?workspaceId=`. Task IDs are unique within a workspace, not across workspaces, so the session's active workspace never decides (`contracts/product-api.md`, "One workspace per request"): a signed-in person in more than one workspace must pass `workspaceId` (`400` `invalid` otherwise), and one in a single workspace may leave it out. An API key or a run token uses its own workspace.
- A stale `baseVersion` answers `409` `{ "error": { "code": "conflict", "message", "current": Task } }`. Without `baseVersion`, a change applies to the latest version.
- Members see the tasks and projects of General and of their teams. Owners and admins see every team's. A `teamId` the caller can't reach answers `403`.

### Agent runs

`POST /v1/tasks/:taskId/runs` hands a task to an agent. Anyone who can change the task can start one, with their own access as the agent's ceiling.

- **Body.**
  - `agent` is an agent id from the registry (`packages/agent-registry`) that this server can start: `otterflo` always, and a verified coding agent (`opencode`, `claude-code`) while a runner can run it (`contracts/agent-runs.md`, "Agent kinds"). Codex stays off until it is verified. An unknown agent, or one this server can't start, answers `400` with a message that names it ("<agent> can't run tasks on this server yet"); so does one the workspace turned off ("<agent> is turned off for this workspace…"). Assistants that work over MCP aren't started (`400`): they are assigned, and pick the task up with `next_task`.
  - `model` is `{ provider, id }`; default: the workspace's default model.
  - `where` is where a coding agent runs, its sandbox kind: `docker`, `runner`, `desktop` or `hosted` (default `docker`). `runner:<id>` names a remote runner, and `mac:<id>` the person's own Mac, for Claude Code on their own Claude plan (`contracts/remote-runners.md`, "A person's Mac"). The built-in agent runs on the server's own runner or on a remote runner (`runner:<id>`, `contracts/remote-runners.md`); any other `where` is `400`.
  - `budget` is `{ maxCostCents?, maxMinutes? }`, merged over the workspace's default budget.
  - `mode` is `ask_before_changes` (the default), `accept_edits` or `full_access` (`contracts/agent-runs.md`, "Run modes"). A mode above the workspace's `maxRunMode` answers `403`, and nothing changes.
- **Start.**
  - The task's file must own its ID (not copy another file's) and must parse; otherwise `400`.
  - The API creates the run (`kind: "task"`), then moves the task to In progress as the person, recorded as "<agent> for <person>", with `started_by` set to the person and the assignee set to the agent (`agent:<id>`). Then it queues the run. If the move fails, the run is taken back and the error is returned.
  - If the run can't be queued (Redis is down), the run fails ("The run could not be queued"), the task goes back to the status and assignee it had, and the start answers `503` `unavailable`. A person who moved the task in between keeps the status they set; the assignee still goes back while it is the agent. A newer run on the task has the say instead.
  - The instruction is the task's ID, title and description, the path of its file, and the folder to work in: the project folder, or the team folder for a task without a project. The runner's context has that folder as `folder`; a coding agent works on a copy of it.
  - One run at a time per task: while one is queued, running or waiting for approval, another start answers `409` `{ "error": { "code": "conflict", "message", "runId" } }`. Starts on one task take turns, so two at once can't both win.
- **End.** When the last event of a task run is stored, the task's assignee goes back to the person who started the run (`user:<id>`), so it shows in their My tasks, whether the run finished, failed or was stopped. A person who assigned it to someone else while the run worked keeps that assignee. A newer run on the task has the say instead.
  - `finished`: the task also moves to In review, as the agent for the person, if it is still In progress. A person who moved it elsewhere while the run worked keeps it where they put it; the assignee still goes back.
  - `failed` or `stopped`: the status stays as it is. A run someone stopped counts as stopped, even when the agent finished as the stop came.
  - In every case the run shows in the task's activity, with its summary, error, changed files and conflicts.
  - Only the file that owns the task's ID changes.
  - The run-ended hook fires at least once; repeating it changes nothing. When storage is down it is tried again later, until it succeeds. The check for a newer run takes the task's lock, never held across a storage call: the change is saved on the version it read, so a start that moves the task meanwhile makes the hook read and check again.
- **Who sees runs.** Anyone who can reach the task's team sees its runs and their events. Owners and admins can also stop them. Only the person a run acts for answers its approvals (`contracts/agent-runs.md`, "Who can see runs").

The runs service connects through these `TasksService` methods:

- `setStatusAs({ workspaceId, taskId, userId, status?, agent?, startedBy?, onlyFrom?, assignee?, assigneeIf?, guard? })` changes the file that owns the task's ID, as that person, recorded as "<agent> for <person>". `startedBy` (a user id) is saved as `started_by`. With `onlyFrom`, the status (and its rank) changes only while it is one of those; the rest of the change still applies. `assignee` (`user:<id>`, `agent:<id>` or null) changes the assignee too; with `assigneeIf`, only while the assignee is still that. Without `status`, only the assignee changes (a failed or stopped run). `guard` is checked just before each save; false leaves the task as it is.
- `listInReviewStartedBy(workspaceId, userId)` lists the tasks in In review whose latest run that person started, for the Inbox.
- `forRun`, `folderOf` and `canSeeRuns` read a task for a start, the folder for the runner's context (with its share root, for the run's storage token), and whether someone may see a task's runs.

### What changed for design requests (2026-11-25)

- Two optional task keys, `reviewer` and `design` (`contracts/design.md`, "Design requests"): in the task file, TaskSummary and Task, the create and change bodies, `create_task` and `update_task`, the check's `fields` and the activity's `changes`. A value that can't be read follows "Files that don't read cleanly". The index stores both (migration `1795413300200`).

### What changed with the file safeguards (2026-11-24)

- Task files and `project.md` are read forgivingly, and a task file that doesn't read cleanly shows its last good read ("Files that don't read cleanly"). Errors are in plain words.
- TaskSummary gains `nodeId`, `recovered`, `lastGoodVersion` and `unreadFields`.
- New: `POST /v1/workspaces/:id/tasks/repair` and `POST /v1/workspaces/:id/tasks/check`; the MCP file tools add `taskProblem`.
- A change to a file whose front matter isn't valid YAML is no longer refused (`400`): it is rewritten cleanly. So is `project.md`'s.

### What changed on 2026-11-22

- A run's start assigns the task to the agent (`agent:<id>`), and a finished run gives it back to the person who started it.
- A start that can't be queued puts the task back to its status and assignee from before.
- Coding agents can be started while a runner can run them.
- A start above the workspace's `maxRunMode` answers `403`.

### What changed in the review fixes (2026-11-23)

- Task IDs are bound to the team folder whose key issued them; only the file that owns an ID gets its comments and runs, and copies elsewhere don't learn its path ("Index").
- A finished run gives the task back even when a person moved it; so does a start that couldn't be queued (`503` `unavailable`).
- Files over 512 KB are listed with an error and never read; old change events are ignored; a reindex goes on past a bad file; `tasks` can't be a project name.
- Lists leave descriptions out of their queries; `list_tasks` stops at its limit in the database.

### What changed in the follow-ups (2026-11-22)

- A failed or stopped run gives the task back to the person who started it, as a finished one does; the status stays.
- `next_task` skips tasks an agent run is working on.
- Codex can't be started until it is verified; an agent the workspace turned off, or an assistant over MCP, answers `400`.
