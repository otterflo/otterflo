# otterflo-save-rules

What an agent's run may save into an Otterflo workspace (`contracts/agent-runs.md`, step 5; `contracts/workspace-view.md`, "Save-back"), in one place for every way a run saves: the runner's copy mode (`apps/runner/src/workspace.rs`), the workspace view's save-back (`crates/otterflo-fuse`, the default on E2B) and the desktop app's runs on a person's own computer (`apps/desktop/src-tauri`, `mac_runs`). Names compare as storage compares them, by their key (`crates/otterflo-names`), its one dependency: `AGENTſ.md` is the team's AGENTS.md here as it is to storage. The desktop app, a Cargo workspace of its own, builds it by path.

License: MIT (`LICENSE`), like `crates/otterflo-chunk`.

## What it holds

| Rule | Where |
|---|---|
| Names never saved from a sandbox (`.git`, `node_modules`, `.venv`, `__pycache__`, `.DS_Store`), and names storage can hold | `NEVER_SAVED`, `is_valid_name` |
| Names a coding agent's sandbox never gets from the workspace, nor saves, in copy mode and the view alike: Claude Code's `.claude` and `.mcp.json`, so a workspace file never changes its settings or MCP servers. A run's change there is said (`HIDDEN_NOT_SAVED`), but for Claude Code's own files | `CLAUDE_CODE_HIDDEN`, `hidden_for`, `is_agent_scratch` |
| A new file goes inside a team folder the workspace has: never at the top, never in a new team folder | `placement_refusal` |
| A helper's scope (names compared as the workspace compares them), and the view's write scope (names compared exactly) | `scope_refusal`, `in_write_scope` |
| Files only Otterflo's own tools change: a team's AGENTS.md, CLAUDE.md and CLAUDE.local.md (Claude Code reads both as instructions), what Otterflo remembers (a top folder's MEMORY.md, or one beside a project.md), and a new project.md beside a MEMORY.md | `kept_from_runs`, `team_file_note`, `new_project_file_note` |
| What the desktop app asks about before an agent's live edit: also any MEMORY.md, Otterflo's own folder, agents' folders (`.claude`, `.agents`, `.opencode`, `.codex`) and `.mcp.json` | `kept_from_agents`, `AGENT_FOLDERS` |
| An `icon:` line in a task file or project.md stays as people set it | `icon` |
| The limits: 10,000 files, 500 MiB, 100 MiB a file | `SAVE_LIMITS`, `Budget` |

Each refusal comes with the words a run's summary shows, the same whichever way the run saved.

## The shared cases

`testdata/save-rules.json` holds the cases: a path, its content before and after the run, and what the save-back does (saved, with the icon line kept or not; skipped, with the reason; deleted; or ignored), what it does instead for a Claude Code run, and what the API's `write_file` and the desktop app do for the same edit. Five suites read them:

- the rules themselves: `tests/cases.rs`;
- the runner's copy mode, end to end against a fake storage and sandbox, as any agent and as Claude Code: `apps/runner/src/workspace.rs`, `saves_back_as_the_shared_cases_say`;
- the workspace view's save-back, end to end against a fake storage, the same two ways: `crates/otterflo-fuse/src/view/tests.rs`, `saves_back_as_the_shared_cases_say`;
- the desktop app's own check of where an agent's edit lands: `apps/desktop/src-tauri/src/mac_runs/run.rs`, `drive_edits_ask_as_the_shared_cases_say`;
- the API's file tools (`checkWrite`, `teamFileRefusal`, `memoryFileRefusal`, `projectFileRefusal`, `keepIcon`): `apps/api/src/mcp/lib/__tests__/save-rules.spec.ts`, and its skills' reserved folders in `apps/api/src/skills/lib/__tests__/skill-file.spec.ts`.

Change a rule in each place, and its cases with it.

## Tests

`cargo test -p otterflo-save-rules`
