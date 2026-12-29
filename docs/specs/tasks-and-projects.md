# Tasks and projects

Status: **draft**. The open decision is marked below.

Each team gets a task board. Projects group tasks and own a folder. A task can be assigned to a person or handed to an agent, which works on it in the project's folder with the access of the person who started it and hands it back for review.

## Concepts

| Concept | What it is | Where it lives |
|---|---|---|
| Project | A goal with a lead, a status, a target date and a folder | A folder in the team folder's `Projects/` folder, such as `/Marketing/Projects/Spring launch/`, with its details in `project.md` |
| Task | Title, description, status, assignee (a person or an agent), priority, labels, due date | A Markdown file in the project's `Tasks/` folder, such as `/Marketing/Projects/Spring launch/Tasks/MKT-12 Draft launch emails.md` |
| Board | Board and list views over tasks, by team, by project, or "My tasks" | Built by the product API from an index of task files |
| Run | One agent working on one task | The product API's `runs`, shown in the task's activity |

Tasks without a project live in the team folder's `Tasks/` folder. Folders made before 2026-12-08 were `tasks` and `projects`: they are renamed once, and either case reads the same.

### Task file

```markdown
---
id: MKT-12
title: Draft launch emails
status: in_progress        # backlog | todo | in_progress | in_review | done | canceled
priority: high             # urgent | high | medium | low | none
assignee: agent:claude-code # or user:<id>
reviewer: user:alex       # optional: who approves
started_by: user:alex
labels: [email, launch]
due: 2026-12-04
design: /Marketing/Projects/Spring launch/Social posts # optional: the design it tracks
rank: a0V                  # order within its column
---

Write three emails for the spring launch: announcement, reminder, last call.
Use the dates in ../Q4 roadmap.md.
```

- IDs use the team's key (`MKT`, `SAL`, `DEV`) and a per-team counter kept by the API.
- The UI changes a task by saving its file through the storage service as the person who acted. So every change is a version with a name on it, and can be rewound.
- People never edit front matter in the web app: a task shows a properties block, and the app writes the file for them. Front matter is for agents, and for people who edit the file in their own editor.
- Agents can update a task by editing its file, or through the MCP tools below.

**A slip never makes a task disappear.** The API reads task files forgivingly: front matter that isn't valid YAML (a colon in the title, an unclosed quote, a tab) is read line by line, front matter that lost a `---` line is found anyway, and common words for a status or priority (`doing`, `shipped`, `p1`) are understood. A field it still can't read is shown as it was in the file's last version that read cleanly, with an error in plain words that says what to fix; a task whose status has never read goes in the board's "Needs fixing" group. Repair rewrites the file cleanly, as the person. The rules are in `contracts/tasks-api.md`, "Files that don't read cleanly".

**Open decision: tasks as files or tasks in the database.**

| | Tasks as files (recommended) | Tasks in the database |
|---|---|---|
| Version history and going back | Free, from the storage service | Built separately |
| Desktop sync and offline | Free | Needs its own sync |
| Any agent can read and edit tasks | Yes, as plain files, with no integration | Only through MCP |
| Fast boards and filters | Through an index built from change events (milliseconds behind) | Direct queries |
| Moving a card | Adds a small version, so the history shows card moves | No history noise |

## Agents working on tasks

1. **Start.** On a task, "Start with an agent" (⌘↵) picks three things:
   - the agent: the built-in Otterflo agent, a coding agent (Claude Code, Codex, OpenCode, Cursor, Gemini CLI, Grok Build, Kiro, Pi and more), or a workspace agent. Assistants that work over MCP (ChatGPT, Claude, Gemini and others) can be assigned instead, and pick the task up when they next check in. The picker is designed in W21;
   - the model, from any provider the workspace has set up;
   - where it runs: Otterflo's cloud, the customer's runner, or the person's own Mac through the desktop app.
   The runtime is provider-neutral; see "Agents" in `docs/architecture.md`.
2. **Access.** The run gets a token narrowed to the project folder, plus anything else the person allows. It acts "for" the person who started it.
3. **Work.**
   - The agent reads the task and the project's files.
   - It writes its output into the project folder.
   - It posts progress to the task's activity.
   - It asks for approval before sensitive actions (approval cards).
4. **Review.** When it finishes, the task moves to In review with a summary and the list of changed files. What it changed is there already and stands on the task's page, a row for each thing, where any of it can be undone. The person marks the task done, which finishes its subagents' tasks that are in review too, or says what should change: the same agent starts again on what is there.
5. **On the board.** A task an agent works on shows moving dots and the agent's name. Several tasks can run at once. Stop is ⌘.

Each run has a budget (time and spend) and a full log.

## MCP tools (added to the existing six)

| Tool | Does |
|---|---|
| `list_tasks` | Tasks by team, project, status, assignee or due date |
| `get_task` | One task with its description, properties and recent activity |
| `create_task` | A new task in a project |
| `update_task` | Status, assignee, priority or a comment |
| `next_task` | The next task assigned to this agent, so a local Claude Code can pick up work |

`assignee` and `reviewer` take a member's name: the whole name, or a first name only one person has. A name that fits two people sets neither; the error lists both with their IDs, never an email.

## Screens to design

| Surface | Screens |
|---|---|
| Web and desktop |
| | Team board (kanban by status) |
| | List view |
| | Project page (overview, tasks, files) |
| | Task detail (one line of facts, description, activity, "Start with an agent") |
| | A task with an agent running |
| | A task in review (what changed, "What should change?", Mark done) |
| | Create project, which creates the folder |
| | Quick create task (`C`) |
| | My tasks |
| Mobile |
| | My tasks |
| | Task with the agent's progress |
| | Review an agent's work |
| Components | Status and priority icons, task card, board column, list row, facts, run row, project progress |

## Where it fits in the build order

Agents working on tasks use the same run machinery as agent chat, so tasks come right after agent chat (step 2 in `docs/architecture.md`).
