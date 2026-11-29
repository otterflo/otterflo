# Workspace map

**Status: built (2026-11-27), API and runner.** Every agent knows the workspace's layout from its first message: which folders exist, what is in each, where the databases and the repositories are mounted, and what each folder's note says. People get the same map over REST, and in the web app as the map page (Paper W116, built 2026-11-27: "The map page"). The desktop app writes it at a workspace folder's root (`contracts/desktop.md`, "The workspace map (`CLAUDE.md`, `AGENTS.md`)"); a drive gets none. Search, whose storage access the map copies, is in `contracts/search.md`; runs in `contracts/agent-runs.md`; the built-in agent in `contracts/builtin-agent.md`; change events in `contracts/change-events.md`.

The map is filtered for each person, because even folder names can be private: **a folder the person can't open never appears, not even its name, and nothing in the answer tells it exists.**

## What the map holds

The tree in its real order: folders sorted by name the way storage sorts a folder (case-insensitive, then by id), at their real paths. Nothing is regrouped: a repository folder stays where it is mounted, beside the other folders. Files are not listed one by one; each folder counts them and names its key files.

### A folder

| Field | Notes |
|---|---|
| `kind` | `folder`, or `repo` for a GitHub repository mounted at this path ("Repository folders") |
| `name`, `path` | As storage spells them. `/` is the top of the workspace, with `name` `""` |
| `team` | `{ id, name, key }`: the team whose folder it is in (its share root's team). Null for `/` |
| `project` | The folder holds a `project.md` (`contracts/tasks-api.md`) |
| `counts` | Everything below the folder, at every depth: `{ folders, files, documents, tasks, designs, code, data, images, media, other }` ("Counts") |
| `size` | Bytes of every file below it |
| `lastActivity` | `{ at, by }`: the newest change below it, and who made it as storage records it ("Alex Morgan", or "Claude Code for Alex Morgan"). Null for an empty folder |
| `note` | `{ file, lines }`: the first lines of the folder's note, its `AGENTS.md`, else its `README.md` ("Folder notes"). Null when it has none |
| `keyFiles` | `[{ name, size, updatedAt }]`, files directly in the folder, at most 10 ("Key files") |
| `databases` | `[{ id, name, kind, status, tables }]`: the data sources mounted in it (`contracts/data-sources.md`, "Placement"). Only team folders have them; `tables` is how many tables and views the last introspection found |
| `repo` | `{ repo, defaultBranch, build, test }` for `kind: "repo"`, else null ("Repository folders") |
| `summary` | Always null for now: the hook for an optional one-line summary written by a model later ("Summaries") |
| `children` | Its folders, in order, as the same shape. Null below the depth asked for (see `counts.folders`) |

### Counts

`files` counts every file below the folder. Each file is one of the types below, so the types add up to `files`; the first that fits wins:

| Type | Files |
|---|---|
| `tasks` | Task files: a Markdown file directly in a `tasks/` folder (`contracts/tasks-api.md`) |
| `images` | `image/*`, or an image extension (png, jpg, gif, webp, svg, …) |
| `media` | `audio/*`, `video/*`, or an audio or video extension |
| `data` | csv, tsv, json, jsonl, xlsx, xls, ods, parquet, sql, sqlite, yaml, yml, xml, toml |
| `code` | Source files by extension (ts, js, py, rs, go, java, rb, sh, css, html, …), `Makefile`, `Dockerfile` |
| `documents` | md, txt, pdf, doc, docx, odt, rtf, ppt, pptx, key, pages, odp, tex, rst |
| `other` | Everything else |

A `.design` folder (`contracts/design.md`) counts once in `designs`, and is neither a folder in `folders` and `children` nor files in `files`; its bytes count in `size`.

### Key files

Files directly in the folder that tell what it is, at most 10, in this order: the folder's notes and agent files (`AGENTS.md`, `CLAUDE.md`, `README.md`, `README`, `README.txt`), `project.md`, project manifests (`package.json`, `pnpm-workspace.yaml`, `Cargo.toml`, `pyproject.toml`, `requirements.txt`, `go.mod`, `Gemfile`, `pom.xml`, `build.gradle`, `Makefile`, `Dockerfile`, `docker-compose.yml`, `compose.yaml`), then the other files, most recently changed first. Names compare without case. The inline map names the first 5.

### Folder notes

A folder's note is its `AGENTS.md`, else its `README.md` (names compare without case), read from storage when the map is built:

- YAML front matter, HTML comments, blank lines and a heading that only repeats the folder's name are skipped; each line is trimmed and cut to 200 characters.
- The map keeps the first 20 lines, at most 2,000 characters. `describe_folder` shows all of them; the inline map the first 3.
- At most 500 notes per workspace, shallowest folders first, each file at most 256 KiB and text (UTF-8, no NUL). A note is read again only when its file's version changes.
- The generated `AGENTS.md` and `CLAUDE.md` a runner writes in a sandbox ("Into runs") are never in storage, so they are never notes.

### Repository folders

GitHub repositories are mounted at their real paths in the tree (`contracts/github.md`, "Repo mounts"). The map marks such a folder `kind: "repo"` with `repo: { repo, defaultBranch, build, test }`: the repository's `owner/name`, its default branch, and the commands to build and to test it (strings, or null when unknown; null for now). Every other folder is `kind: "folder"` with `repo: null`. `RepoFoldersService.forWorkspace` (`apps/api/src/workspace-map/services/repo-folders.service.ts`) reads the mounts at each request, like the data sources, and a repository at a path the person can't open never shows.

### Summaries

`summary` is reserved for an optional one-line summary of each folder, written by a model from the folder's note and names, later. There are no AI summaries yet: it is always null, the inline map never shows it, and nothing calls a model to build the map.

## The inline map

The map as Markdown, for a run's context and the `workspace_map` tool, **at most about 2,000 tokens** (8,000 characters):

```markdown
# Workspace map

Acme, as Alex Morgan can open it, at 2026-11-27 10:04 UTC. Paths are workspace paths. Top levels come first; deeper folders are summarized. Use workspace_map with a path, or describe_folder, for more.

Everything here: 162 files (110 documents, 10 tasks, 4 data, 38 images), 18 folders, 2 designs · 4.6 MB · changed 2026-11-27

- /General/ · team General (GEN) · 42 files (30 documents, 4 data, 8 images), 3 folders · 1.2 MB · changed 2026-11-26
  > Company handbook and shared notes. (AGENTS.md)
  key files: AGENTS.md, handbook.md, logo.png
  databases: Orders (postgres, 12 tables)
  - /General/Company/ · 10 files (10 documents) · 300 KB · changed 2026-11-20
  - … 2 more folders (24 files)
- /Marketing/ · team Marketing (MKT) · 120 files (80 documents, 10 tasks, 30 images), 12 folders, 2 designs · 3.4 MB · changed 2026-11-27
  - /Marketing/Spring launch/ · project · …
```

- **Top levels first.** Folders are taken a level at a time: every folder of a level with its note, key files and databases while they fit, else with its first line only, else as many first lines as fit, in order. Then the next level. What doesn't fit, or is below `depth`, is summarized on one line under its parent: "… N more folders (M files)".
- It is written in tree order: each folder, then its folders, then its summary line.
- A team folder's line names its team and key; a data source that isn't `ready` or `warning` shows its status ("Orders (postgres, 0 tables, untested)").
- A `repo` folder's line says `repo owner/name (branch)` and its build and test commands.
- Counts that are zero are left out; an empty folder says "empty".

## REST

`GET /v1/workspaces/:id/map?path=&depth=&format=`

Any member of the workspace, with a session or an API key. `404` for anyone else.

| Parameter | Meaning |
|---|---|
| `path` | A folder. Default `/`. Names compare without case, as in storage |
| `depth` | Levels of `children`, 1 to 10. JSON: default 3. Markdown: as deep as the size cap allows |
| `format` | `json` (the default) or `markdown` (`text/markdown; charset=utf-8`: the inline map under `path`) |

```json
{
  "path": "/Marketing",
  "depth": 3,
  "builtAt": "2026-11-27T10:04:00.000Z",
  "cursor": "1042",
  "truncated": false,
  "folder": { "kind": "folder", "name": "Marketing", "path": "/Marketing", "team": { "id": "6f1c3d20-…", "name": "Marketing", "key": "MKT" }, "children": [ … ], … }
}
```

- `folder` is the folder at `path` ("A folder"), with `children` to `depth`. At `/`, `counts`, `size` and `lastActivity` add up the team folders the caller can open, and nothing else.
- `cursor` is the storage cursor the map was built at (`contracts/change-events.md`, "Cursors"); `builtAt` when.
- `truncated`: the answer stopped at 2,000 folders; deeper ones have `children: null`.
- **`404` for a path that isn't a folder the caller can open:** nothing there, a file, or a folder in a team folder they can't open. The message is the same for all three ("Nothing at /Finance that you can open."), so the answer never says whether a private folder exists.
- `400` for a bad `depth` or `format`, or a path with `.` or `..`. `503` while the storage service is unavailable.

## MCP tools

Added to the tools in `contracts/product-api.md` and `contracts/search.md`. Both only read (`readOnlyHint`), so they run without asking unless a rule says otherwise (rule keys `workspace_map` and `describe_folder`, in the settings page's "Read files and tasks" group).

| Tool | Input | Result |
|---|---|---|
| `workspace_map` | `{ path?: "/", depth?: 1–10 }` | The inline map under `path`, as Markdown text |
| `describe_folder` | `{ path }` | One folder as JSON: the fields of "A folder" with every note line and every key file, and `children` one level deep (each without `note`, `keyFiles`, `databases` or `children`) |

- They act as the run's person, or the key's owner, with the same filtering as REST. **Task runs** reach their task's team folder only, as their file tools do; another path is "Nothing at X that this run can open." **Chat runs** and API keys reach what their person can open.
- A path that isn't a folder the caller can open is a tool error with REST's message.
- In a shared chat (`contracts/chat-sharing.md`, "Hidden parts"), each counts as using the team folder of its `path`, and `workspace_map` without a path (or at `/`) as using every folder its person can open, as a listing of `/` does.

## Into runs

### The run context

`GET /internal/runs/:runId/context` gains `workspaceMap`: the inline map, as text, or null (`contracts/agent-runs.md`, "Runner protocol"):

| Run | Its map |
|---|---|
| Task run | Its task's team folder, the folder it reaches, as its person can open it. A coding agent's run adds a line naming its folder, which is the sandbox's working folder |
| Chat run, in a chat only its person reads | Every folder its person can open |
| Chat run, in a chat already shared when the context is read | The folders its person can open that every current reader of the chat can open too, with a line saying `workspace_map` lists the others. Readers are the chat's creator and its members, each still in the workspace (`contracts/chat-sharing.md`); owners and admins open every folder, so they narrow nothing |
| Any run, when the map can't be built (storage unavailable), or a task run whose task file wasn't found | `null`. The run goes on without it |

**A chat run's map counts as used** (decided 2026-11-27). The folders a chat run's map shows count as used from the run's start, through the same mechanism as a step that touched them (`contracts/chat-sharing.md`, "The workspace map"). Narrowing a shared chat's map to what every reader can open means nothing is hidden from them needlessly; a reader added later who can't open every folder the map showed gets the run's answers, summary and error hidden, naming the folder. The `workspace_map` tool still counts as using what it returns, like any step. If the API can't record what the map showed, the context has no map (`null`). Task runs record nothing: everyone who sees a task run reaches its task's team.

- The record is made when the context is read, so the map and the record always agree. Reading the context again (a runner that tries again) adds to the record, never takes away.
- The runner reads a run's context before it sends `run.started` (`contracts/agent-runs.md`, "Runner protocol"), and that event carries the record.

### Coding agents (the runner)

Proposed 2026-11-28 (`contracts/agents-anywhere.md`, "In a run"): the context's `agentFiles` carries the whole compiled `AGENTS.md` (Your access, the instruction layers and this map) and `CLAUDE.md`, the same as a person's folder gets, and a team folder's top `AGENTS.md` becomes its team's instructions.

After the run's folder is copied in (`contracts/agent-runs.md`, "A coding agent's run"), and in a chat run's empty working folder, the runner writes the map into the sandbox's working folder, `/workspace`:

| The run's folder has, at its root (names compare without case) | `/workspace/AGENTS.md` | `/workspace/CLAUDE.md` | `/workspace/.otterflo/MAP.md` |
|---|---|---|---|
| Neither `AGENTS.md` nor `CLAUDE.md` | Generated: the map | Generated: says to read `AGENTS.md` | Not written |
| Its own `AGENTS.md` or `CLAUDE.md`, or both | The folder's own, with one line added at its end; or, when it has none, generated: says to read `CLAUDE.md` and `.otterflo/MAP.md` | The folder's own, with one line added at its end; or, when it has none, generated: says to read `AGENTS.md` | Generated: the map |

- Every generated file says so in its first line: `<!-- Generated by Otterflo for this run. It is never saved to the workspace. -->`.
- The added line is `> Otterflo: the workspace map for this run is in .otterflo/MAP.md. This line is never saved.`, after a blank line.
- **Nothing generated is saved back.** Save-back skips the generated files: one the agent changed is reported as "Not saved: <path> (Otterflo made it for this run, so it isn't saved.)". The folder's own `AGENTS.md` or `CLAUDE.md` is saved without the added line, and not at all when that line was all that changed. A generated file the agent deleted is not reported as deleted.
- A run without a map (`workspaceMap` null) gets none of these files.
- **With the workspace view** (`contracts/workspace-view.md`, "Virtual files"), the map is the view's read-only `/workspace/AGENTS.md`, and `/workspace/CLAUDE.md` says to read it. A folder's own `AGENTS.md` or `CLAUDE.md` gets no added line, and nothing is written into the folder.

### The built-in agent

The run file carries `workspaceMap` from the context (`contracts/builtin-agent.md`, "Run file"), and the agent puts it at the end of its system prompt, under "Workspace map".

## The map page

**Built 2026-11-27** from Paper W116 (`apps/web/src/features/workspace-map`). "Map of Acme" is the first row of the Files tree; it opens the map as a tab in Files, at `/w/{ws}/map` (`contracts/web-addresses.md`). It reads `GET /v1/workspaces/:id/map?depth=2`, so it shows exactly what the person can open.

- **Team folders**, in the Files tree's order (General first, then the teams' order). Each row: the team's square, the folder's name, its line, a count, and who it's for.
  - **The line** comes from the folder's own note: its first line that isn't a heading, as plain text. Without a note, what is in it ("12 documents, 3 images"), or "Empty".
  - **The count** is its repositories ("3 repos") when it holds any, else its databases ("1 database"), else its files.
  - **Who it's for:** "Everyone" for General, a head count for a team of four people or fewer ("4 people"), else the team's name.
  - A folder that holds repositories opens on the page, showing its folders: a repository with its `owner/name · branch`, a tasks folder with its tasks, others with their files. A click opens or closes it; any row also shows its folder in the Files tree.
- **What every agent reads first:** a short preview of the same map in monospace: each team folder with a few words of its line, the folders of the open ones, repositories as `repo owner/name, branch` and databases as `database, read-only`. The map agents really read is the inline map; the page's menu copies it ("Copy the map agents read", `format=markdown`).
- **It updates itself:** when the Files tree is newer than the map (its storage cursor), the page reads the map again three seconds later, after the API's own debounce.

## How it is kept current

- **Built from what storage and search already know.** The tree, sizes, versions and last changes come from storage's `GET /v1/tree`, read with the map's own token: every root, `list` and `read` only, as `otterflo-workspace-map` (search's index reads the same way, as `otterflo-search-index`). Task files are told by search's and the task index's path rule; notes are read from storage. Teams, who can open what, data sources and repositories are read at each request, so a change to them applies at once.
- **Cached per workspace** in Redis, `otterflo:workspace-map:<workspaceId>` (a hash: `gen`, `builtAt`, `cursor`, `data`), for 7 days after it was built, with the parsed map also kept in memory per API instance. It holds folders only: up to 20,000, shallowest first; deeper folders still count in their parents' `counts`.
- **Change events.** The consumer group `api-workspace-map` on `otterflo:changes`, made at the stream's end (a map built later reads the tree as it is then, so older events don't matter). Each batch raises the generation of each workspace it touches (`otterflo:workspace-map:gen:<workspaceId>`), and acknowledges at once.
- **Debounced.** After a change, an instance rebuilds a workspace's map once no change has come for 2 seconds, and at most 10 seconds after the first change of a burst; only workspaces that have a map cached are rebuilt.
- **A read** uses the cached map while its generation is current. An older one is built again first, unless it was built in the last second, so a burst of changes is built once. A change shows within about 2 seconds.
- Builds are one at a time per workspace on an instance; a slower build never replaces a newer map.
- Who can open what is never cached: a person who leaves a team stops seeing its folder at once.

## Errors

`{ "error": { "code", "message" } }` as everywhere (`contracts/product-api.md`).

| Status, code | When |
|---|---|
| `400 invalid` | A bad `depth` or `format`, a path with `.` or `..` |
| `404 not_found` | Not a member of the workspace; a path that isn't a folder the caller can open |
| `503 storage_unavailable` | The map isn't cached and storage can't be read |
