# Agent swarms

**Status: Proposed 2026-11-28 (stream SW: contract and plan only, nothing built).** A run can split its work into pieces and start other agent runs, **helpers**, to do them in parallel, then combine what they bring back. The run that starts them is the **lead**. "Helper" is the working word; the product word is an open question ("Open questions", 1).

The rules above everything else:

1. **A helper is an ordinary task run.** Each piece of work is a task, and each helper is a normal task run on it, in its own sandbox and session, with its own Keep or Rewind review. Budgets, modes, approvals, task-run privacy, checkouts, push approval and run locations all apply as they are. There is no new kind of run with rules of its own, and no second permission system.
2. **A helper never has more access than its lead.** The same person, the same tool rules, a mode no higher than the lead's, and reads narrowed to what both the lead could use and what every member of the helper's task's team could use.
3. **Budgets nest.** Helpers draw on their lead's cost and time budget: reserved when they start, given back when unused. Monthly budgets still apply to each of them.
4. **Approvals go to the person.** A lead never answers a helper's card.
5. **The supervisor lives in the API's database,** never in a sandbox. A lead that waits for its helpers holds nothing: it ends its turn, and Otterflo wakes it when they finish.
6. **Someone's own plan only where they are.** A helper uses a person's own subscription only when that person started the lead themselves, the helper runs on that same Mac or cloud machine, and the person said yes to it. Never for a routine. Otterflo never collects, pools, moves or switches anyone's sign-in.

It builds on tasks (`contracts/tasks-api.md`), runs, sessions, approvals and a person's cloud machine (`contracts/agent-runs.md`), spend (`contracts/spend.md`), task-run privacy (`contracts/plugins.md`, "Task runs"; `contracts/access-token.md`, "Run tokens"), hidden parts (`contracts/chat-sharing.md`), GitHub (`contracts/github.md`), a person's Mac (`contracts/remote-runners.md`, `contracts/desktop.md`), the built-in agent (`contracts/builtin-agent.md`), routines (`contracts/routines.md`), and two proposals written beside this one: run locations (`contracts/run-locations.md`) and agents anywhere (`contracts/agents-anywhere.md`).

## Words

| Word | Meaning |
|---|---|
| **Lead** | A run, or a local agent connected over Otterflo MCP, that starts helpers. Any chat or task run can be a lead while helpers are on and its depth allows ("Limits") |
| **Helper** | A task run that a lead started with `start_helpers`, on a task made for it. On screens: "OpenCode, helper of Claude Code, for Alex Morgan" |
| **Helper task** | The task a helper works on. It is a normal task file in a team's `tasks/` folder, made by the same call that starts its run |
| **Swarm** | A lead and its helpers, with the limits, the budget pool and the state the API keeps for them. Screens say "helpers", never "swarm" |
| **Slice** | The part of the lead's budget a helper may spend: `{ maxCostCents, maxMinutes }` |
| **Scope** | The paths a helper may change: `{ write, shared }` ("Files, scopes and conflicts") |
| **Waiting for helpers** | A lead whose turn ended while helpers still work. Its run's status is `waiting_helpers`: no runner holds it, its sandbox pauses with its session, and its tokens don't work until it is woken |
| **Wake** | The API starts the lead's next turn, in the same run and session, with what its helpers brought back |
| **Combine** | How the lead brings helpers' work together: their files are in the workspace already; their code comes in on branches or pull requests ("Repos") |

## The model

```
Alex Morgan
  └─ Lead: Claude Code on DEV-12 "Rebuild the pricing page"      (task run, depth 0)
       ├─ Helper: OpenCode on DEV-13 "Pricing table component"    (task run, depth 1)
       ├─ Helper: OpenCode on DEV-14 "Plan comparison copy"       (task run, depth 1)
       └─ Helper: Otterflo on DEV-15 "Check prices against Stripe"(task run, depth 1)
```

- **The lead** is a chat run, a task run, or a local agent's connection (OAuth or an API key, `contracts/agents-anywhere.md`). It may be started by a person or by a routine ("Routines").
- **Each helper** is started by one `start_helpers` call, which makes its task and starts its run together ("The MCP tools"). The run is made through the same path as `POST /v1/tasks/:taskId/runs`, acting for the lead's person, with `parentRunId` set.
- **Helper tasks live where the lead works:**
  - a task lead's helpers go in its own team, in its project, with `parent: DEV-12` in their front matter. A task run reaches its own team only (`contracts/product-api.md`, "MCP server"), so it can't put helpers anywhere else;
  - a chat lead's, or a local agent's, go in a team the call names (`team`, and optionally `project`), where the person may create tasks. They have no `parent`: a chat is not a task.
- **The lifecycle.** The lead starts helpers, keeps working or ends its turn. Ending its turn while helpers work puts it in `waiting_helpers`. When they finish (or one fails), the API wakes it with their results. It combines them, maybe starts more, and finishes. **A lead never finishes while its helpers work:** a turn that ends with helpers going always waits for them ("Waiting and waking").
- **Depth.** A lead's helpers are depth 1. By default they can't start helpers of their own; a workspace may allow depth 2 ("Limits"). `rootRunId` names the top lead of the tree.

## Access and privacy

A helper is the person's own task run, so the existing rules decide almost everything. This section says how they combine with the lead's.

| | A helper gets |
|---|---|
| Person | The lead's person (a routine-led lead's: the routine's owner). Starts, cards, versions and comments are theirs |
| Tool rules | The person's rules, as for every run of theirs |
| Mode | The mode the call asks for (default: the lead's), at most the lead's mode, capped by `maxRunMode`. A start above the lead's mode is a tool error (`mode_above_lead`) |
| Reads (files, the map, data sources) | The share roots in both narrowings: what the lead's run may read (`run_storage_scopes`), and what every member of the helper's task's team could open (`contracts/access-token.md`, "Run tokens"). Data sources follow their folders |
| App accounts | The accounts in both sets: those the lead could use, and those every member of the helper's task's team could use (`contracts/plugins.md`, "Task runs"). Worked out at the helper's own moment and kept in its `run_storage_scopes.plugin_accounts` |
| Secrets | The same kind of use as its lead: `tasks_that_change_it` for a task lead's helpers, `chats` for a chat lead's (each one asks, as in chats), `routines` for a routine's. The secret's scope must also reach the helper's own folder (`contracts/secrets.md`, "Which runs") |
| Writes | Its scope only, inside its task's folder ("Files, scopes and conflicts") |
| Tools it doesn't get | `create_routine` and `update_routine` (tool error: "A helper can't create or change routines."), and the helper tools once its depth is the workspace's `maxDepth` |

**Who sees a helper.** A helper's run is a task run: everyone who can reach its task's team sees it and its events, owners and admins see it, and only the person answers its cards (`contracts/agent-runs.md`, "Who can see runs"). Someone who reads the lead but can't see a helper's task (a shared chat's reader outside that team) gets the helper's row as `{ hidden: true, team: "Sales" }`.

### A private chat starting team tasks

A lead in a private chat may have read the person's own folders, their own Gmail, or a data source only they may see, and its `instructions` for a helper are written into a task file the whole team reads. Narrowing the helper's reads doesn't stop that: the leak is the lead's own words.

**The rule (recommended): a helper's task is a share of the lead's context with the helper's team.** Before `start_helpers` runs, the API makes the share-check it makes before a chat is shared (`POST /v1/chats/:chatId/share-check`, `contracts/chat-sharing.md`, "Endpoints"), for every member of each helper's team: the chat's folders, data sources and app accounts used so far (attachments, steps, earlier runs, and helpers' results read since, "Results flow back"), against what that member could open.

- **Nothing would be hidden from anyone in the team:** the call follows its rule, as any tool does ("Approvals").
- **Something would be hidden from someone:** the call **always asks**, whatever its rule and the run's mode, as `use_secret` does. Off still holds. The card says what the team couldn't open and that they will see the tasks: "This chat used /Finance and sam@acme.example, which some of Sales can't open. Everyone on Sales will see these 3 tasks and what their helpers do." with the instructions in full. Allowed is the person's own decision to publish them.
- **A task lead** starts helpers in its own team only, whose members already read everything it read: no check is needed.
- **A local agent** (`contracts/agents-anywhere.md`) is the person's own writing: Otterflo can't see what it read on the computer, so the check can't run. Its `start_helpers` follows the connection's rule, Ask by default, and its card always says who will see the tasks.

### Results flow back

What a helper brings back is safe for its lead, since the helper read nothing the lead couldn't. But a lead in a shared chat may have readers who can't open what a helper used. So **reading a helper's result counts as using everything the helper used:** when the lead is woken with results, or calls `get_helper_result`, the API adds the helper's share roots, data sources and app accounts (its `run_roots`) to the lead's `run_roots` at that event's `seq`. The lead's later messages then hide from those readers by the rule that is there already (`contracts/chat-sharing.md`, "Hidden parts").

## Budgets and limits

### Nesting

**A lead's budget is the pool for its whole tree:** its `maxCostCents` and `maxMinutes` cover its own work and every helper's.

- **Reserved at start.** Each helper's slice is reserved from the pool when `start_helpers` starts it. A slice fits when, for money and minutes alike:
  `lead's own spend so far + slices reserved by helpers going + spend of helpers that ended + this slice ≤ the lead's budget`.
- **Given back when unused.** When a helper ends, its reservation becomes what it spent; the rest goes back to the pool.
- **The lead's own spending** fits in what the pool has left. The model proxy already borrows a run's money in slices (`contracts/spend.md`, "Slices"), and the API grants a lead's slice only up to its pool minus what its helpers reserved, so a lead can't spend its helpers' money. The runner keeps checking `maxCostCents` for the lead's own calls as it does today.
- **Minutes are working minutes,** summed. A lead's clock stops while it waits for helpers, as it stops for an approval. Helpers running at once multiply sandbox time, so four helpers with 15-minute slices reserve 60 minutes of the pool.
- **Monthly budgets apply to every helper,** as to any task run: each charges its person, its own task's team and the workspace, borrows its own slices, and is stopped when one is refused. Its slices are also capped by its reservation.
- **Role caps** need no check of their own: a slice is at most what the lead has left, and the lead's budget was capped when it started.
- **Usage.** Each helper counts as its own run in Usage, under its own team. Its spend also rolls up to its lead: Run's `swarm.spentCents`, and Usage's `topRuns` gains `helpers` and `treeCostCents` on a lead's row.

**Default slices.** For each helper in a call that gives no `budget`: the lead keeps a reserve for combining (a fifth of its budget, at least $0.50 and 5 minutes, at most what is left), and the helpers in the call share the rest equally, rounded down to whole cents and minutes. A helper needs at least 10 cents (on keys) and 3 minutes; below that, the call answers `helper_budget` with what is left ("This run has $0.80 and 6 minutes left for helpers. Start fewer helpers, or give each one less."). A `budget` given for a helper is used as asked, when it fits.

**Over budget.**

| What | What happens |
|---|---|
| The pool can't hold the slices asked for | `helper_budget` tool error. Nothing starts |
| A monthly budget is spent at a helper's start | `budget_spent` tool error with the budget's message, as at any start. The budget's owners get its Inbox item, as today |
| A helper's slice is spent | The helper stops at its spending limit, as any run does (`stopped`), and its lead is woken with it |
| A monthly budget refuses a helper's slice mid-run | The helper stops (`stopped`, "Stopped: Marketing's budget for November is spent."), its lead is woken, and the person may ask to go over from the helper's task (`contracts/spend.md`, "Asking to go over"). Allowed, the new run joins the swarm as a retry of that helper while the lead is still going and has room, else it starts as an ordinary task run |

**Plan helpers** (on the person's own plan, "Plans") reserve minutes and no money: a plan pays nothing in Otterflo's budgets. A Mac doesn't enforce `maxMinutes` today, so the swarm sweep stops a Mac helper whose working time, read from its events, passes its slice.

**Sandbox time.** Helpers on Otterflo's sandboxes count sandbox seconds like any run, and are checked against the plan's included time when they are placed (`contracts/run-locations.md`, "Otterflo's sandboxes"). The estimate shows it ("Where helpers run").

### Limits

Workspace settings, in the agent settings' new `helpers` field (owners and admins; "REST"):

| Setting | Default | The most a workspace may set | Counts |
|---|---|---|---|
| `enabled` | `true` | | Whether runs and local agents get the helper tools at all |
| `maxPerLead` | 8 | 50 | Helper runs a tree may start, retries and follow-up runs included |
| `maxAtOnce` | 4 | 16 | Helpers working at once in a tree. More wait in the swarm, `pending`, and start in order as one ends |
| `maxDepth` | 1 | 2 | How deep a tree may go. At 1, helpers get no helper tools |
| `retries` | 2 | 5 | Runs of one helper task after its first |
| `routines` | `{ maxPerLead: 4, maxAtOnce: 2 }` | the values above | A routine-led tree's limits ("Routines") |
| `plans` | `allowed` | | `allowed` or `off`: whether helpers may ever use a person's own plan ("Plans") |

- **One `start_helpers` call** starts 1 to 8 helpers.
- **Limits count the whole tree**, from its root lead, so depth 2 can't multiply them.
- **A local agent's swarm** has the same limits, and a connection's helpers working at once, over all its swarms, are capped by `maxAtOnce` too.
- **A place's own limit** still holds: a Mac runs 2 runs at once, a cloud machine `MACHINE_RUNS` (2), a runner `RUNNER_CONCURRENCY`. A helper over it waits there as any run does, and its time waiting doesn't count against its slice.
- **Queued too long.** A helper no runner picks up within 10 minutes fails, as every run does (`contracts/agent-runs.md`, "Queued too long"); its lead is woken with it.
- A setting lowered while trees run applies to their next start.

## Approvals

- **Every card goes to the person,** as for any run of theirs: the helper's own sandbox tools, its MCP calls, its pushes and its plugin writes. Only that person answers, signed in (`POST /v1/approvals/:approvalId`).
- **A lead can't answer them.** No tool answers a card. A helper's summary says a helper is waiting for "an approval for git_push", never the card's id, and `check_approval` (`contracts/agents-anywhere.md`) refuses a card that isn't the caller's own call (`404`).
- **Grouped under the lead in the Inbox.** Approval gains `lead: { runId, connectionId, agent, kind, chatId, taskId, title } | null`, so the Inbox shows a helper's card inside its lead's group ("What people see").
- **The `start_helpers` card** shows what the call would start, so the person decides with the whole picture: each helper's title, agent, model, team, scope and slice, where it runs and who pays, and the estimate ("Start 3 helpers? Up to $3.00 and 45 minutes of Otterflo cloud time, from this run's $5.00 and 60 minutes."). Its input is the call's, cut as cards are (64 KiB). **The card is the plan's approval:** the person sees the whole split before anything starts. Deny takes a note, which goes back to the lead as the reason ("Split the copy into two helpers, and leave the table alone."), so the lead can propose again. Editing the helpers on the card itself is "Later".
- **Cards that always ask,** whatever the rule and the mode (Off still holds): a start whose helper's team can't open what the chat used ("A private chat starting team tasks"), and a start of a helper on the person's own plan ("Plans").
- **Expiry** is as for any card. A routine's lead's card waits for its owner and expires unanswered as any card does; the lead hears the server's words and carries on.

## Agents and plans

### A helper's agent

- **The lead picks it** with `agent`, from the agents the workspace has on and that can run where the helper goes (`GET /v1/workspaces/:id/agents`: `available` and `enabled`). The built-in agent and every verified coding agent can be helpers. An assistant over MCP can't (`agent_unavailable`): it isn't started, it is assigned.
- **Never Antigravity.** Its runs on a Mac are chats only, where the person types every prompt (the founder's rule). A helper's instruction, a follow-up and a wake would all be prompts Otterflo wrote, so Antigravity is never a helper (`agent_unavailable`), and its runs get no helper tools, so it never leads either.
- **Default:** the lead's own agent when it can run where the helper goes, else the workspace's default agent. **Model:** the call's `model`; else the lead's model when the helper's agent can use its provider; else the workspace's default model for that agent.
- **Harness-agnostic.** A helper is a run, so its agent's harness doesn't matter to the swarm: the built-in agent on Mastra today, another engine if one is tried later, or any coding agent over ACP. A lead of any harness uses the same Otterflo MCP tools.
- **The lead's instructions.** The runner adds a few lines to a lead's instruction (and the built-in agent's prompt says the same): "You can split work into helpers with start_helpers: each gets a task, its own sandbox and a part of your budget. Give each one a scope. When you've started helpers and have nothing else to do, end your turn: Otterflo wakes you with their results." A helper's instruction is its task's, plus: "You are a helper of <lead agent> for <person>. You may change only <scope>. Shared files change only through write_file with baseVersion. End with a short summary: it goes back to <lead agent>."

### An agent's own subagents inside one run

Separate from helpers: some coding agents start subagents of their own inside a run, in the same sandbox, with the same model proxy.

- **OpenCode's are off** (unchanged): they follow their own agent's rules, not the run's (`docs/specs/coding-harness-spike.md`; `apps/runner/src/rules.rs`, the `subagent` deny).
- **Claude Code's, in Otterflo's own sandboxes, are on today without anyone deciding it.** Its `Agent` tool (formerly `Task`) needs no permission, and the managed settings the runner writes (`claude_managed_settings`, `apps/runner/src/agents.rs`) name no rule for it, so every Claude Code run on the workspace's keys can start subagents. What Claude Code's documentation says, checked 2026-11-28:
  - **They follow the run's rules.** Managed-settings restrictions apply to every subagent; deny rules block in every mode; a tool matched by an explicit ask rule is never auto-approved in any mode; `bypassPermissions` and `auto` stay off under `disableBypassPermissionsMode` and `disableAutoMode`, which the runner sets. A repository's own subagent with `permissionMode: acceptEdits` can't skip the runner's explicit asks for `Edit`, `Write` and `Bash`. Its frontmatter hooks and inline MCP servers don't load in a folder never trusted, as in a run.
  - **Their asks reach the runner.** The runner's ACP client declares no `subagents` capability, so the adapter keeps a subagent's tool calls and permission requests on the run's own session: they become steps and cards like the agent's own.
  - **They stay in the run's budget.** They call the model through the same proxy with the run's token, so the proxy counts them, puts the run's model in their calls, and holds the run to 4 calls at once and its `maxCostCents`.
  - **But background subagents outlive the turn.** Subagents start in the background by default, and on ACP v1 the prompt's turn ends while a background subagent still works. The runner then ends the run under it: its later edits aren't saved, and its asks come after the run ended. Nothing leaks and no money is spent past the end (the proxy token closes), but work is lost.
  - Also on the same tool list: `Workflow` (many background subagents), agent teams' teammates, and `SendMessage`, which can reach the person's other Claude Code sessions, a channel past a run's narrowing on a cloud machine where the person signed in.
- **Recommended: off now in Otterflo's sandboxes, foreground only later.** Now: the managed settings of runs on the workspace's keys deny `Agent`, `Workflow` and `SendMessage` (stream SW5, a small runner change). Helpers are the supported way to fan out. Later, once the check below passes: allow `Agent` with `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` (Claude waits for subagents before it goes on), `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH=1`, and `Agent(isolation:*)` denied, so a subagent never works in a worktree that save-back doesn't read ("Open questions", 10).
- **The check** (`apps/runner/tests/claude_subagents.rs`, opt-in with Docker; Claude Code's image against a scripted Anthropic model, as its smoke does: no Claude sign-in, no model calls):
  1. a scripted turn calls `Agent`; the subagent's scripted turn calls `Bash`, `Edit` and an Otterflo MCP tool: each arrives as a step on the run's session, and the runner answers its permission request by the run's rules (Ask makes a card, Off denies);
  2. a managed deny holds inside the subagent;
  3. a repository's `.claude/agents/<name>.md` with `permissionMode: acceptEdits`, `bypassPermissions` or `auto` skips no ask;
  4. every model call, the subagent's included, reaches the proxy with the run's token and is counted; an `Agent` call asking for `model: opus` gets the run's model;
  5. with `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`, `session/prompt` doesn't answer before the subagent ends; without it, the test records that it does (the reason for the setting);
  6. a stop ends the subagent, and nothing reaches the proxy after the run ends;
  7. `Agent(isolation:*)`, `Workflow` and `SendMessage` are refused.
- **Codex** isn't offered in Otterflo cloud yet; its own delegation gets the same check before it is verified.
- **The built-in agent** doesn't use Mastra's supervisor agents in v1. In-run, read-only fan-out with them may come later ("Later").

**On the person's own place, it is the agent's own feature.** When the person's own Claude Code, Codex or Antigravity runs subagents or a swarm of its own inside a run on their Mac (or Claude Code on their cloud machine), that is the agent's feature on their own plan, not Otterflo's helpers:

- **Otterflo doesn't count it.** No helper tasks, slices or helper limits, and no Otterflo budget sees it: it costs the workspace nothing, and the plan's own limits are what bound it. It is all one run, with the run's own time and end.
- **The run's rules still apply to every tool call that reaches Otterflo.** Every permission request the adapter sends over ACP, a subagent's included, is answered by the run's rules, as the Mac app answers its agent's own (`contracts/desktop.md`, "A run on this Mac"). Every Otterflo MCP call, from any subagent, carries the run's token and is checked by the MCP server. Otterflo adds no setting to the person's own agent to turn the feature off.
- **The session panel shows what the adapter reports.** Today Otterflo's ACP clients declare no subagents capability, so a subagent's tool calls arrive on the run's own session and show as the run's steps. Once the clients take the adapter's subagent sessions (ACP's subagents), each shows as a row nested under the run, with its state. Otterflo never guesses them from text.
- **The cloud machine's one exception:** its managed settings deny `SendMessage`, which could carry what one conversation's box read into the person's other Claude Code sessions, past the box's narrowing (`contracts/agent-runs.md`, "Conversations on a machine").
- **When the run ends,** the agent's own subagents end with it, as the app and the runner end the agent's processes today. Work they hadn't saved is lost: the person's agent, not Otterflo, decides whether to wait for them.

### Plans

**Recommended default: helpers use the workspace's API keys,** through the model proxy, on a place that uses keys. A person's own plan is an opt-in ("Open questions", 2).

A helper runs on a person's own plan (Claude Code on their Mac or their cloud machine, Codex on their ChatGPT plan on their Mac, and on their own server once that place exists) only when all of these hold, checked at each start:

1. The workspace allows it (`helpers.plans: "allowed"`).
2. The person turned on **"Helpers of my runs may use my plan"** (their run order's `helpersOnMyPlan`, off by default: `contracts/run-locations.md`, "A person's run order").
3. The lead acts for that person and they **started it themselves, signed in**: not a routine, an API key, an agent's start, a teammate, or a local agent's connection.
4. The lead runs on that person's Mac or cloud machine, and **the helper runs on the same one** (`where: "lead"`). Never another place of theirs, never a teammate's.
5. The helper's agent is one signed in there (the Mac's `accounts`, the machine's `signIn`).
6. **The person answers the `start_helpers` card themselves.** No mode or rule skips it, so every plan run still starts from the person's own yes.
7. The place's own limit: a Mac's 2 runs at once, a machine's `MACHINE_RUNS`.

- **One plan's limits, several sessions.** The card warns: "This runs 3 helpers on your Claude plan at once, with this run: 4 sessions drawing on one plan's 5-hour limit." Anthropic's terms say advertised plan limits assume ordinary, individual use, which is one more reason keys are the default.
- **A plan helper that hits its plan's limit** fails with `planLimit`, as a Mac or machine run does, and its lead is woken. It never falls onto keys unless the person's own run order allows a fallback that costs (`whenItCosts`).
- **Never:** a routine-led helper on a plan; collecting or storing anyone's tokens (no `claude setup-token`, no `CLAUDE_CODE_OAUTH_TOKEN` in any container); moving a sign-in between places; pooling accounts; switching accounts when a limit runs out.

## Where helpers run

Each helper's `where`:

| `where` | Goes to |
|---|---|
| `lead` (the default) | The lead's place, when that place takes the helper: Otterflo cloud; a team server the person may name (`contracts/run-locations.md`, "What an admin can restrict"); the person's own Mac or cloud machine for a plan helper ("Plans"). A lead on a personal place without a plan helper: the workspace's `otterfloStarts`, as for every agent's start |
| `auto` | Placed as an agent's start: the workspace's `otterfloStarts`. Never a personal place |
| `cloud`, `runner:<id>` | That place, with its start checks |

- **Run locations apply** as to any run: reroutes and moves, `whenItCosts` and the guards. A personal place is reachable only as "Plans" allows.
- **Checkouts** exist only on the deployment's own runners today, a cloud machine's boxes included (`contracts/github.md`, "Runs"). A helper on a Mac or a remote runner gets `repos: []`, and the card says so: "No repo checkout on Alex's MacBook Pro."
- **The estimate.** Every `start_helpers` answer, and its card, carries `estimate`, computed by the API from the slices and the places: `{ helpers, maxCostCents, maxMinutes, sandboxMinutes, places: [{ where, name, billing, helpers }], plan: { name, sessionsAtOnce } | null, includedMinutesLeft }`. In words: "Up to 4 helpers · up to $4.00 and 60 minutes · in Otterflo cloud on Acme's keys · up to 60 of the 540 included minutes left this month". A plan's: "on your Claude plan · 3 sessions at once with this one".

## Files, scopes and conflicts

**Each helper has its own copy of the work:** its own sandbox and session, the workspace view (or a copy of its folder) for documents, and a checkout on its own task's branch for each repo in its folder. That checkout is its worktree: no two helpers share one.

### Scope

A helper's `scope` is set by the lead at start and never changes during the run:

| Field | Paths | How it is kept |
|---|---|---|
| `write` | Folders or files inside the helper task's folder (default: the whole folder) | Only this helper changes them while it works |
| `shared` | Text files several helpers may change, inside the folder | Changed only through `write_file` with `baseVersion`, never in the sandbox |

- **No overlap in the workspace's files.** A start whose `write` overlaps the `write` or `shared` of a helper still going in the same tree answers `scope_overlap`, naming the other helper ("/Marketing/Spring launch/copy is DEV-14's until it ends."). A path inside another's `write` overlaps it. Two helpers with the default scope in the same folder overlap, so a lead starting several gives each a scope.
- **Inside a repo folder, scopes may overlap:** each helper works on its own branch, so their changes meet only when they are merged ("Repos"), as two people's branches do.
- **The lead stays out of a working helper's scope:** its own `write_file` and other writing tools there answer `scope_held` while that helper works.
- **Paths outside the helper task's folder** answer `scope_outside`.

**Writes outside the scope are refused** (recommended over asking: "Open questions", 7). Each place says so to the agent, so it can name what it needed in its summary:

| Where the write happens | What refuses it |
|---|---|
| The workspace view | `--write-under` with the scope's `write` paths: files elsewhere are read only, and changes fail with `EACCES` (`contracts/workspace-view.md`, "Write scope"). `shared` files are read only in the view too |
| A copy of the folder | Save-back skips the change: "Not saved: <path> (outside this helper's scope)" |
| Otterflo's MCP tools (`write_file`, `restore_version`, `convert_document`, the design and comment tools) | A tool error: "This helper may change only /Marketing/Spring launch/copy. Say what else needs changing in your summary." `ScopedWorkspaceFiles` (`apps/api/src/mcp/lib/workspace-files.ts`) takes the scope's paths |
| A repo | The push: commits that change files outside the scope's paths inside the repo are refused before anything leaves (`ng`, naming the files), through the git proxy's existing push checks ("Repos") |

### Two helpers, one document

- **Recommended pattern** (in the lead's instructions): split the document, one part file per helper in its own `write` scope (`sections/2-pricing.md`), and let the lead combine the parts with `write_file` once they are back.
- **When several must edit the same file,** the lead puts it in each one's `shared`. They change it only through `write_file` with `baseVersion`: each save is a new version; a stale `baseVersion` answers the existing tool error with the current version ("Not saved: … changed after version 6. It is now at version 7 (saved by OpenCode for Alex Morgan at …). Read it again, then write with baseVersion 7."), and the agent reads, merges and writes again. Every step is a version, so Keep and Rewind work per version, and nothing is ever overwritten unseen.
- **A conflict anyway** (a person saved a file in a helper's `write` scope meanwhile) follows save-back's rule: the helper's version isn't saved, the path is in its `conflicts`, and its draft stays in its session. Its result lists the conflict, and the lead resolves it with `write_file` on the current version, or starts the helper again.

## Repos

A helper task gets its own branch per repo, `otterflo/<TASK-ID>-<slug>`, as every task does (`contracts/github.md`, "Branches and pull requests"). How helpers' code comes together is the call's `combine`:

| `combine` | Default for | What happens |
|---|---|---|
| `lead_branch` | A task lead whose folder holds the repo | The helper's branch starts at the lead's branch as pushed (else the mount's default branch), and its base is recorded as the lead's branch. At the helper's end its work is committed and pushed to its own branch as today, asking under `git_push`. **No pull request opens for it.** The lead's next turn gets each helper's branch and head in its results; it fetches them through its own checkout (`git fetch origin otterflo/DEV-13-pricing-table-component`: the git proxy serves fetches of any ref from the mirror), merges them into its branch, resolves conflicts, and pushes once. One pull request opens at the lead's end, its body listing the helpers and their tasks |
| `pull_requests` | Every other lead (chat runs get no checkouts, so a chat lead can't merge) | Each helper's run end opens its own pull request, as any task run does; a merge moves its task to Done |

- **Push approval is unchanged:** each push asks under `git_push`, from the person, with the card as today. Accept edits doesn't cover it; Full access does. The Inbox groups a tree's push cards ("What people see"; "Open questions", 9).
- **A helper's repo scope** is its `write` paths inside the repo folder, or the whole repo when its folder holds the repo and no narrower path is given.
- **Merge conflicts** under `lead_branch` are the lead's to resolve, in its own checkout, as a person would. A lead that can't resolve one leaves its branch as it was, and its summary names the helper branches and files that conflict; the helper branches stay for the person. Under `pull_requests`, conflicts are GitHub's, as for any pull request.
- **After the push** the lead's pull request is reviewed and merged like any task's: its checks show on the lead's task, "Fix the failing check" starts a run on the lead's task (`contracts/github.md`, "Fixing a failed check"), and a merge moves the lead's task to Done, and with it its `lead_branch` helpers' tasks that are in In review. Otterflo never merges on its own.
- Helper branches that `lead_branch` merged stay on GitHub, as task branches do today.

## The MCP tools

A new tool group, `helpers` ("Start and manage helpers" in Settings · Agent rules):

| Tool | With no rule | Notes |
|---|---|---|
| `start_helpers` | Ask | Starts helpers: money, sandbox time and tasks the team sees. Accept edits doesn't cover it; Full access does. Some starts always ask ("Approvals") |
| `list_helpers`, `get_helper`, `get_helper_result`, `wait_for_helpers` | Allowed | Only read |
| `message_helper` | Allowed | Writes only into the lead's own helpers. A message to a helper that ended starts a follow-up run: that follows `start_helpers`' rule |
| `stop_helper` | Allowed | Stops only what the lead started, and spends nothing |

**Who gets them.** A run token's run, while helpers are `enabled`, the run's depth is below `maxDepth` and its agent isn't Antigravity; a local agent's connection or API key, while helpers are `enabled`. A helper at the depth limit gets none of them. They work the same for every caller. The differences are which swarm a call belongs to (a run's own; a connection's, by `swarm`) and how `wait_for_helpers` waits.

**Handles.** A helper is named by its task's ID (`DEV-13`), unique in the workspace. Every answer carries `swarm.id`.

### Helper

```
{
  "helper": "DEV-13",
  "task": { "id": "DEV-13", "title": "Pricing table component", "path": "/Engineering/tasks/DEV-13 Pricing table component.md", "team": "Engineering" },
  "state": "pending" | "queued" | "working" | "needs_person" | "finished" | "failed" | "stopped",
  "run": { "id", "status", "attempt", "startedAt", "finishedAt" } | null,
  "agent": { "id": "opencode", "name": "OpenCode" }, "model": { "provider", "id" }, "mode": "accept_edits",
  "where": { "where": "cloud", "name": "Otterflo cloud", "billing": { "model": "keys", "compute": "otterflo" } },
  "scope": { "write": ["/Engineering/web/src/pricing"], "shared": [] },
  "combine": "lead_branch",
  "slice": { "maxCostCents": 120, "maxMinutes": 15 }, "spent": { "costCents": 41, "minutes": 6 },
  "progress": { "steps": 14, "lastStep": "Edit PricingTable.tsx", "lastEventAt" },
  "waitingFor": null | { "kind": "approval", "tool": "git_push" } | { "kind": "place", "name": "Alex's MacBook Pro" } | { "kind": "sign_in", "agent": "Claude Code" } | { "kind": "slot" },
  "review": null | { "files": 3, "kept": 1, "rewound": 0, "lines": { "added": 142, "removed": 8 }, "pullRequest": { "number", "state", "checks": "passing" | "failing" | "pending" | null } | null }
}
```

| `state` | Screens say | It means |
|---|---|---|
| `pending` | Waiting for a place | The tree is at `maxAtOnce`; it starts when one ends (`waitingFor.kind: "slot"`) |
| `queued` | Starting | Its run waits for a runner, or for its place (an asleep Mac: `place`; a signed-out plan: `sign_in`) |
| `working` | Working · 14 steps | Its run is at work |
| `needs_person` | Needs you | A card waits for the person (`waitingFor.kind: "approval"`, with the tool). The only "needs you" a helper has: agents can't ask questions in a run |
| `finished` | Ready for review · 3 files, or PR open, checks failing | Its run finished. `review` says what is left: files not kept or rewound, its pull request and checks. Done once every file is reviewed, or its pull request merged |
| `failed`, `stopped` | Failed, Stopped | Its run's, with `stoppedBy` in its result |

States come only from the runs' own events and the API's records (structured ACP and runner events, cards, pull request webhooks), never from reading an agent's text.

### HelperResult

```
{
  "helper": "DEV-13", "status": "finished" | "failed" | "stopped",
  "summary", "error",
  "changedFiles": ["/Engineering/web/src/pricing/PricingTable.tsx"],
  "conflicts": [{ "path", "reason" }],
  "skipped": [{ "path", "reason": "outside this helper's scope" }],
  "branches": [{ "repo": "acme/web", "path": "/Engineering/web", "branch": "otterflo/DEV-13-pricing-table-component", "headSha", "pushed": true }],
  "pullRequests": [{ "repo", "number", "url", "state", "draft" }],
  "usage": { "costCents", "minutes", "inputTokens", "outputTokens" },
  "stoppedBy": null | { "kind": "person" | "lead" | "budget" | "lead_ended", "name" },
  "planLimit": null | { "window", "resetsAt" }
}
```

`summary` and `error` are cut to 8,000 characters each (`truncated: true` then). Reading a result counts as using what the helper used ("Results flow back").

### `start_helpers`

| Input | Notes |
|---|---|
| `helpers` | 1 to 8 items, each one of the two below |
| A new helper: `title` | 1–200 characters, one line: the task's title |
| `instructions` | 1–20,000 characters, Markdown: the task's description, and what the helper is told |
| `agent`, `model`, `mode` | Optional ("A helper's agent"; "Access and privacy") |
| `where` | Optional, default `lead` ("Where helpers run") |
| `scope` | Optional `{ write?: [path], shared?: [path] }`, at most 20 paths each; default `{ write: [<the task's folder>], shared: [] }` |
| `budget` | Optional `{ maxCostCents?, maxMinutes? }`; default "Default slices" |
| `team`, `project` | A chat lead's and a local agent's (required `team`); a task lead's are its own and can't be named (`team`) |
| `combine` | Optional `lead_branch` or `pull_requests` ("Repos") |
| A retry: `retry` | A helper of this swarm that ended (`DEV-13`): a new run on its task, in its session, with its scope and agent. Optional `instructions` (added after the task's), `budget`. Counts against `retries` and `maxPerLead`; a helper the person stopped can't be retried (`stopped_by_person`) |
| `swarm` | A local agent's only: the swarm to add to. Without it, a new swarm |
| `pool` | A local agent's new swarm only: `{ maxCostCents?, maxMinutes? }`. Default: the person's role cap for one run, and 4 × the workspace's default `maxMinutes`. A local agent has no run budget, so the pool stands in for one |

Answer:

```
{
  "swarm": { "id", "left": { "costCents", "minutes" }, "going": 3, "pending": 1, "total": 4, "limits": { "maxPerLead": 8, "maxAtOnce": 4, "maxDepth": 1 } },
  "started": [Helper],
  "estimate": { … },
  "note": "Started 3 helpers; DEV-16 waits for a free place. End your turn when you have nothing else to do: Otterflo wakes you with their results."
}
```

The call is all or nothing: every helper is checked (limits, slices, scopes, agents, places, monthly budgets) before any task is made, as a routine's task action checks budgets first (`contracts/routines.md`, "Actions"). Then the tasks are made and their runs started, each as `POST /v1/tasks/:taskId/runs` does. A run that can't be queued fails as any run does, and its task stays for the lead to retry.

### `list_helpers`, `get_helper`, `get_helper_result`

| Tool | Input | Answer |
|---|---|---|
| `list_helpers` | `{ state?: [state], swarm? }` | `{ swarm, helpers: [Helper] }`, in the order they were started |
| `get_helper` | `{ helper }` | Helper, plus `recent`: its last 10 steps' titles with their times |
| `get_helper_result` | `{ helper }` | HelperResult, once it ended; while it works, the tool error "DEV-13 is still working. Use wait_for_helpers." |

### `wait_for_helpers`

| Input | Notes |
|---|---|
| `helpers` | Optional: which ones (default: every helper of the swarm going now) |
| `until` | `all` (default): when every one ended, or as soon as one fails or is stopped, so the lead can retry it. `any`: when one ended |
| `swarm` | A local agent's only |

How it waits depends on the caller:

- **A run** (run token): it never holds. When the condition is met already, it answers `{ status: "done", ended: [Helper], going: [] }`. Otherwise it answers at once `{ status: "yield", going: [Helper], message: "End your turn now. Otterflo wakes you with their results when they finish; you hold nothing while you wait." }` and tells the runner (`yield` on `otterflo:run-control`). The lead's next end of turn parks it ("Waiting and waking"). An agent that keeps working instead has its turn ended by the runner after 60 seconds of working time, so a lead never polls.
- **A local agent** (a connection or an API key): it holds as `check_approval` does (`contracts/agents-anywhere.md`, "Waiting"): the shorter of 540 seconds and the client's tool timeout less 10 seconds, with a progress notification every 15 seconds when the client sent a `progressToken` (`progress`: helpers ended, `total`: helpers waited for, and a message: "2 of 3 helpers finished · DEV-15 is working"). Then it answers `{ status: "done", … }`, or `{ status: "waiting", going, message: "Call wait_for_helpers again to keep waiting." }`. A local agent can't be woken, so it waits this way, or comes back later: results keep.

### `message_helper`

| Input | Notes |
|---|---|
| `helper` | One of the lead's helpers |
| `text` | 1–8,000 characters: what the lead tells it |
| `mode` | `queue` (default): given to the helper at the end of its current turn, before its run would finish. `interrupt`: the runner ends the helper's turn now (ACP `session/cancel`, which stops a tool call going) and gives the message as its next prompt |

Answer: `{ delivered: "queued" | "interrupting" | "new_run", helper }`. To a helper that ended, the message starts a follow-up run on its task, in its session ("new_run"), counted as a retry and following `start_helpers`' rule. The helper's session shows the message as `run.follow_up` ("Events"), from "<lead agent> (lead)".

### `stop_helper`

`{ helper, reason? }` → `{ stopped: true, helper }`. The helper stops as a person's stop does: it saves back, and its run ends `stopped`, with `stoppedBy.kind: "lead"`. A pending helper is taken out of the queue and never starts.

### Errors

Tool errors, with a plain message the agent can act on, and `_meta: { "otterflo": { "error": "<code>" } }` beside the text:

| Code | When |
|---|---|
| `helpers_off` | Helpers are off in this workspace, or for this routine |
| `depth` | This run is at the workspace's `maxDepth` |
| `limit_total`, `limit_retries` | The tree reached `maxPerLead`, or the helper its `retries` |
| `helper_budget` | The pool can't hold the slices asked for ("Over budget") |
| `budget_spent`, `included_spent`, `sandbox_time_spent`, `model_unpriced` | A start check of `contracts/spend.md` or `contracts/run-locations.md`, with its message |
| `scope_overlap`, `scope_outside`, `scope_held` | "Scope" |
| `agent_unavailable`, `agent_off` | The agent can't start where the helper goes, or the workspace turned it off |
| `mode_above_lead` | A mode above the lead's |
| `team` | A task lead naming another team, or a team the person can't create tasks in |
| `place` | The place can't take the helper now, saying why |
| `plan_not_allowed` | A plan helper that a rule of "Plans" refuses, naming which |
| `not_found` | A helper that isn't in this swarm |
| `ended`, `stopped_by_person` | The helper ended (for `stop_helper`), or a person stopped it (for a retry) |

## REST

### Run

New fields (`contracts/agent-runs.md`, "Run"):

| Field | Notes |
|---|---|
| `parentRunId` | The run that started this one, or null: a top-level run, or a local agent's helper |
| `rootRunId` | The tree's top lead, or null for a top-level run and a local agent's helper |
| `depth` | 0 for a top-level run, 1 for a helper, 2 for a helper's helper |
| `swarmId` | The swarm a helper belongs to; null otherwise. The swarm a run leads is `swarm.id` (a depth-1 helper at depth limit 2 has both) |
| `helper` | On helpers: `{ swarmId, lead: { runId, connectionId, agent: { id, name }, kind, taskId }, scope, combine, slice, attempt }`; null otherwise. `lead.taskId` is null for a chat lead, and its chat is never named |
| `swarm` | On leads: `{ id, counts: { pending, queued, working, needsPerson, finished, failed, stopped }, reservedCents, reservedMinutes, spentCents, spentMinutes }`; null otherwise |
| `status` | Gains `waiting_helpers` |
| `helpersWait` | While `waiting_helpers`: `{ since, until, helpers: [helper] }`; null otherwise. (Run locations' `waiting` is a different field, for a run waiting for its place) |

`waiting_helpers` counts as a run that is still going wherever that matters: a task's `running`, `next_task`, one run at a time on a task or in a chat, `GET …/runs?status=active`, the routines' `still_running`. It is not at work: it takes no runner place, its MCP token is refused ("This run is waiting for its helpers."), and its clock is stopped.

### Task

- TaskSummary gains `parent`: `{ id, title } | null` (the front matter's `parent: DEV-12`), and `helperOf`: `{ runId, swarmId, leadAgent, leadTaskId, startedFor } | null` for the newest helper run on the task. A chat lead's is shown as "a chat run for Alex Morgan", never its chat.
- `GET /v1/workspaces/:id/tasks?parent=DEV-12`: the helper tasks of a task lead.
- `parent` is written only by `start_helpers`. A file edited by hand keeps whatever it says; it grants nothing.

### Routes

| Method and path | Who | Body | Returns |
|---|---|---|---|
| `GET /v1/runs/:runId/helpers?state=` | Who can see the run | | `200` `{ swarm, helpers: [Helper] }`, with rows hidden from readers who can't see a helper's task (`{ hidden: true, team }`). `state` takes states separated by commas, or `going` |
| `GET /v1/swarms/:swarmId` | The swarm's person; who can see its lead run | | `200` `{ swarm, lead, helpers }`. A local agent's swarm is its person's only |
| `POST /v1/runs/:runId/stop` | As today | | `202` `{ helpersStopping }`. **Stopping a lead stops its helpers too**, pending ones included ("Stopping") |
| `POST /v1/swarms/:swarmId/stop` | The swarm's person; owners and admins | | `202` `{ helpersStopping }`: every helper of a local agent's swarm (or a lead's, without stopping the lead) |
| `POST /v1/runs/:runId/review-all` | The run's person | `{ decision: "keep" \| "rewind" }` | `200` `{ files: [{ path, nodeId, runId, decision, result: "kept" \| "rewound" \| "conflict" \| "not_found" }], tasks: [{ id, status }] }`. Every file the lead and its helpers changed ("What people see", Review all). `409` while any of them is going |
| `POST /v1/swarms/:swarmId/review-all` | The swarm's person | The same | The same, for a local agent's swarm |
| `GET` and `PATCH /v1/workspaces/:id/agent-settings` | As today | `helpers` (the "Limits" table) | Settings. Values above a column's most answer `400` |
| `POST /v1/chats/:chatId/messages` | As today | | While the chat's run is `waiting_helpers`, a message no longer answers `409`: it is saved, with `runId` the lead's, and wakes the lead with it ("Waiting and waking") |

The person's `helpersOnMyPlan` lives in their run order (`contracts/run-locations.md`); a routine's `limits.maxHelpers` in the routine ("Routines").

### Runner protocol

| Route or stream | Body | Notes |
|---|---|---|
| `POST /internal/runs/:runId/turn-ended` (agents service token); `POST /v1/runner/runs/:runId/turn-ended` (a remote runner, with the run's lease) | `{ turn, stopReason, usage, spentCents, summary }` | Called when an agent's prompt ends, for every run whose context has `swarm`. Answers `{ next: "finish" }`, `{ next: "prompt", text }` (a queued `message_helper`, or a lead whose helpers all ended during its turn) or `{ next: "park" }` (helpers still going). `turn` makes a repeat answer the same |
| `otterflo:run-control` | `type: "yield"` | The MCP server answered `yield` to the run: the runner ends the agent's turn after 60 seconds of working time if it hasn't ended |
| `otterflo:run-control` | `type: "steer"` | A `message_helper` with `interrupt`: the runner sends ACP `session/cancel`, then calls `turn-ended`, which answers the message as the next prompt |
| Context | `swarm` | `{ role: "lead" \| "helper", depth, canStartHelpers, helper?: { leadAgent, scope, combine }, wake?: { reason, text, turn } }`, or null. `wake` is set on a lead's context after it was woken |
| Context | `history` | For a woken lead, the conversation before the run, then the run's own turns: each prompt as `user`, each turn's last text as `assistant`, with the titles of its steps. Agents that load their session (`session/load`) carry on in it; the built-in agent and others start from `history` |
| Context | `budget` | For a lead, what its pool has left for its own work; `usage` carries on in the API across turns |

## Events

| Event | Written by | Data |
|---|---|---|
| `helper.started` | The API, on the lead's events | `{ helper: Helper }` |
| `helper.updated` | The API, on the lead's events | `{ helper: Helper }` when a helper's state changes |
| `helper.ended` | The API, on the lead's events | `{ helper: Helper, result: { status, summary, changedFiles, conflicts } }`, with `summary` hidden as the helper's run hides it from the reader |
| `run.waiting_helpers` | The API, when `turn-ended` parks the run | `{ helpers: [helper], until, turn }` |
| `run.woken` | The API, when it wakes the lead | `{ reason: "helpers" \| "message" \| "timeout", helpers: [Helper], turn }`. Counts as reading the results it carries ("Results flow back") |
| `run.follow_up` | The API, on the helper's events | `{ from: { runId, agent }, text, mode }` |
| `run.started` | The runner | As today. A lead sends one at the start of each turn after a wake, with `turn` |
| `run.stopped` | The API | Gains `reason: "lead_stopped" \| "lead_ended"` for a helper a cascade stopped |

Clients read a lead's helpers live from its own events, so the chat card and the tree need one stream.

## Durability, stuck helpers and stopping

### What the API keeps

| Table | What |
|---|---|
| `swarms` | One per lead (a run, or a local agent's connection or key): `lead_run_id` or `lead_connection_id`, `root_run_id`, `person_id`, `workspace_id`, the limits as they were at the first start, the pool (a local agent's), `state` (`active`, `ended`), `wake_until`, `wake_requested_at`, `turn`, `created_at`, `ended_at` |
| `swarm_helpers` | One per helper task: `swarm_id`, `task_id`, `scope`, `combine`, `where`, `agent`, `model`, `mode`, `slice`, `state`, `attempts`, `run_ids`, `position` (start order), `result` (kept when it ends), `stopped_by` |
| `swarm_messages` | Queued `message_helper` texts: `helper_id`, `text`, `mode`, `delivered_at` |
| `runs` | Gains `parent_run_id`, `root_run_id`, `depth`, `swarm_id`; `status` gains `waiting_helpers` |

Nothing of the supervisor is in a sandbox or a runner's memory. No workflow engine comes in: these rows, the runs table, the run-ended listeners and the sweeps are the whole supervisor.

### Waiting and waking

1. **The lead's turn ends** while helpers are going. The runner calls `turn-ended`; the API answers `park` and writes `run.waiting_helpers`.
2. **The runner parks it,** as it ends a run, without ending it: it saves the changed files back, settles the turn's usage, closes the run's proxy, git and storage tokens, takes the run off its records and frees its place. The sandbox stays with the session and pauses after `SESSION_IDLE_SECONDS`. The API gives back the money the run borrowed and didn't spend, so a waiting lead holds nothing in any budget.
3. **The helpers' ends** reach the API through the run-ended listeners (at least once, safe to repeat), which update `swarm_helpers`, start pending helpers, and check the lead's `until`.
4. **Wake.** When `until` holds, or the person sends a message in the lead's chat, or the lead has waited `HELPERS_WAIT_HOURS` (24), the API sets the lead back to `queued`, writes `run.woken`, and queues it where it ran (the server queue, a runner's inbox, a Mac's work poll). The 24-hour wake first stops the helpers still going.
5. **A runner claims it** as any queued run (its context read), wakes the session's sandbox, loads the agent's session or starts one with `history`, and prompts it with `wake.text`: each helper's state and summary (each cut to 2,000 characters), and how to read more (`get_helper_result`). Queued too long (10 minutes) applies, as to any run.

A runner that stops while a lead waits loses nothing: no runner holds a waiting lead. Its session's record lasts, and a session whose run waits for helpers never expires meanwhile (an eviction still saves and removes its sandbox; the next turn gets a new one with `history`).

**A wake is not a new start.** It is the same run, acting for the same person, at the same place. A lead the person started on their own Mac or cloud machine wakes there, on their plan, as the run they started; nothing moves it elsewhere but run locations' own rules (`contracts/run-locations.md`, "While it works: moving").

| Setting | Default | Where |
|---|---|---|
| `HELPERS_WAIT_HOURS` | `24` | API: the longest a lead waits for its helpers before it is woken, and its helpers still going are stopped |
| `HELPERS_YIELD_SECONDS` | `60` | Runner: the working time a lead's turn may go on after a `yield` before the runner ends it |

### Stuck helpers

The leases and sweeps that exist find them, with nothing new in the agent:

| What | Found by | Then |
|---|---|---|
| A helper's runner stopped answering | Its heartbeat, 90 seconds stale; another runner ends its runs (`contracts/agent-runs.md`, "Runners that stop answering") | The helper fails; its lead is woken |
| A remote runner or a Mac offline | The runners' sweep ("Offline"; a Mac waits a day) | The same, when it ends |
| A helper that never starts | Queued too long (10 minutes) | The same |
| A helper that works without end | Its slice's `maxMinutes`, counted by its runner | It stops at its limit |
| A helper on a Mac past its slice | The swarm sweep, from its events | It is stopped |

**The swarm sweep** runs with the run-events leader's sweep (every 30 seconds, one API instance: `apps/api/src/runs/services/run-events.consumer.ts`). It wakes leads whose wake was lost (`until` holds, `wake_requested_at` empty or older than a minute, the lead still `waiting_helpers`); starts pending helpers when a place is free; stops helpers whose lead ended (orphans); wakes leads past `HELPERS_WAIT_HOURS`; stops Mac helpers past their slice; and reconciles `swarm_helpers` with the runs table. Every step is safe to repeat: a claim starts a run once, and a woken lead is queued only from `waiting_helpers`.

### Stopping

- **Stopping a lead stops its helpers,** after a confirm that lists them ("What people see"). Each helper stops as a person's stop does (save-back, `stopped`, `reason: "lead_stopped"`); pending ones never start. A waiting lead, which no runner holds, ends at once: the API writes `run.stopped` and `run.finished` (`stopped`), as for a queued run no runner read.
- **A lead that fails** (its runner restarted mid-turn, an error) stops its helpers the same way (`reason: "lead_ended"`). Work they saved stays, on their tasks. Picking a lead up after a restart mid-turn is "Later".
- **A helper that fails or is stopped** goes back to its lead, which is woken (`until: all` wakes at the first failure). The lead may retry it within `retries` and `maxPerLead`, or report it. A helper the person stopped is never retried.
- **Who stops.** The person stops a lead or any helper. Owners and admins stop runs as today. A task's team members can't stop its runs, as today.
- **Deleting** the lead's chat or task stops its tree. A person who leaves the workspace has every run of theirs stopped, helpers included (`RunsService.stopStartedBy`).

## Routines

A routine's run can be a lead (Slack, GitHub, email and plugin events reach runs through routines: `contracts/routines.md`).

- **Under the owner's access,** as every routine run is. Its helpers act for the owner, carry the lead's `routineId` and `firingId`, and so follow every routine rule: secrets of kind `routines`, "Routines can't start routines", the loop guard (changes by a routine's own runs, helpers included, never fire it).
- **Their own caps.** A routine gains `limits.maxHelpers`: 0 to the workspace's `helpers.routines.maxPerLead`, **default 0** (helpers off for that routine until its owner turns them on: "Open questions", 6). The tree also keeps `helpers.routines.maxAtOnce`.
- **Never on anyone's plan.** A routine-led helper's `where` never reaches a personal place (`plan_not_allowed`), as a routine's runs never do.
- **Approvals** go to the owner. An unattended `start_helpers` card expires like any; a routine whose owner wants unattended fan-out gives the routine Full access.
- `still_running` covers a lead waiting for its helpers: the routine's next firing is skipped until the tree ends. Helpers don't count toward `maxRunsPerDay`; they count toward `maxHelpers`.

## What people see

Built in code beside the screens they join, from the existing components, and reviewed by screenshots of every state afterward (the founder retired design mockups for the platform). The screens never say "swarm" or "sandbox".

**States everywhere** use the words of the Helper table ("The MCP tools", Helper): Waiting for a place, Starting, Working, Needs you, Ready for review, Done, Failed, Stopped. A lead adds one of its own: "Waiting for 2 of 3 helpers".

**"Needs you" signals,** in layers, each from the same records:

- **Counts where the person already looks:** the helpers card's header ("2 need you"), the tree's dots, the chat's and task's working line, and the Inbox group's count.
- **The Inbox** holds every card, grouped by lead ("Inbox" below). Answering stays per card.
- **Notifications** through the desktop app, as approvals reach it today (`contracts/agents-anywhere.md`, "Asking"): only while the person isn't viewing that chat or task, at most one per tree every 30 seconds ("2 helpers of Claude Code need you"), opening the group. A single card's notification answers it as the app's card notifications do (`contracts/agents-anywhere.md`, "Attribution").
- **Accuracy over noise.** A row says Needs you only while a card is pending for the person, and stops the moment it is answered or expires; Ready for review only once the run finished.

| Screen | Where (existing component) | What it shows, and its states |
|---|---|---|
| **The helpers card** | In the chat, under the lead's live line or post (`chats/run-view.tsx`, `chat-lines.tsx`); in a task lead's activity (`tasks/run-card.tsx`) | "Started 3 helpers", one live row each: the agent's logo, the task's ID and title, its state ("Waiting for a place", "Starting", "Working · 14 steps · Edit PricingTable.tsx", "Needs you · git_push", "Ready for review · 3 files +142 −8", "PR open · checks failing", "Done", "Failed", "Stopped"), and its cost so far. A Ready for review row has **Review**, which opens that helper's own review (its changed files, Keep and Rewind per file). A footer with the estimate and the pool ("$1.40 of $5.00 · 22 of 60 min"). While the lead waits: "Waiting for 2 of 3 helpers" with **Stop all**. A row opens the helper's task. Rows a reader can't see: "A helper in Sales" |
| **The `start_helpers` card** | The approval card (`chats/approval-card.tsx`) | Each helper as a compact row (title, agent, team, scope, slice, place), the estimate, the plan warning, and the private-context line when it applies. Allow once, Deny; no Always allow while it carries the private-context or plan line. Answered, expired, the run ended |
| **The tree** | The session panel (`chats/session/session-panel.tsx`) | The lead with its helpers below it, each with its state dot and its own session; depth 2 indents once more. Picking a helper shows its session in the same panel. An agent's own subagents (on the person's own place) show inside that run's session as its adapter reports them, never as helpers ("An agent's own subagents inside one run") |
| **A helper's task page** | `tasks/task-page.tsx`, `task-properties.tsx` | A "Helper of DEV-12" line (or "Helper of a chat run for Alex Morgan") with the lead's agent and state; its runs and Keep or Rewind as any task. A task lead's page gains a "Helpers" section listing its helper tasks with their states |
| **Activity** | Files' versions, tasks' activity, comments | "OpenCode, helper of Claude Code, for Alex Morgan". Derived from each change's `runId`, so storage records nothing new |
| **Inbox** | The rows registry (`inbox/row-registry.ts`) | A group per lead, "Claude Code for Alex Morgan · 3 helpers", holding its helpers' cards, pushes and reviews; each card is answered on its own. Budget items stay where they are |
| **Review all** | The lead's review row in the Inbox, and a task lead's review section (`tasks/review-section.tsx`) | **Keep all** and **Rewind all** for every file the lead and its helpers changed, beside each helper's own review. The confirm lists the helpers and file counts. Keep all also moves helper tasks in In review to Done; Rewind all moves them to Canceled with a comment. Files someone changed since are left as they are, listed. Repo work isn't rewound here: its pull requests are |
| **The stop confirm** | The run's stop button | "Stop Claude Code and its 3 helpers?", listing the ones going; their saved work stays |
| **Settings › Agents › Helpers** | Owners and admins, next to the run modes (`settings/agent-rules-page.tsx`) | On or off, the limits, routines' limits, and whether helpers may use people's plans |
| **Where your runs go** | The person's own settings page from run locations | "Helpers of my runs may use my plan", off by default, with the plan warning |
| **A routine's form** | `routines/form-page.tsx` | "Helpers": up to how many, 0 by default |

## What changes elsewhere

Edits other contracts need when this is built. None is applied here.

| Contract | Change |
|---|---|
| `contracts/tasks-api.md` | Front matter `parent`; TaskSummary `parent` and `helperOf`; `?parent=`; `running`, `lastRun` and one-run-at-a-time count `waiting_helpers`; `next_task` skips it; `TasksService` start options gain `helper`; the check's `fields` and the activity's `changes` gain `parent` |
| `contracts/agent-runs.md` | Run: `parentRunId`, `rootRunId`, `depth`, `swarmId`, `helper`, `swarm`, `helpersWait`, status `waiting_helpers`; the new events, `run.started` per turn, `run.stopped`'s `reason`; stop cascades; rule group `helpers`; runner protocol: `turn-ended`, `yield`, `steer`, the context's `swarm`, `wake`, `history` for woken leads, `budget` for leads; run tokens refused while waiting; a waiting lead holds no money and no place; "Sessions": a session whose run waits for helpers doesn't expire; "Who can see runs": hidden helper rows; "A coding agent's run": the managed settings deny `Agent`, `Workflow` and `SendMessage` for Claude Code on the workspace's keys; "A person's cloud machine", "Which runs", check 2: a plan helper started from the person's own card for a lead they started on this machine passes; `MACHINE_RUNS` counts helpers; "Hardening": the machine's managed settings deny `SendMessage`, and leave Claude Code's own subagents to the person's agent |
| `contracts/spend.md` | "Child runs" becomes this contract's rule: a helper charges its own task's team (not its lead's), reserves its slice from the lead's pool and gives the rest back; a lead's grants fit its pool minus reservations; a parked lead's held money is given back; Usage's `topRuns` gains `helpers` and `treeCostCents`; "Later: Child runs" goes |
| `contracts/plugins.md` | "Task runs": a helper's set is its lead's usable accounts that every member of its team could use. "Shared chats": reading a helper's result counts as using its accounts |
| `contracts/access-token.md` | "Run tokens": a helper's `list` and `read` are both narrowings; its scope is kept below the token's `write` root by the view, save-back and the MCP server |
| `contracts/chat-sharing.md` | "Hidden parts": `run.woken` and a `get_helper_result` step count as using what the helper used. The share-check also decides whether `start_helpers` must ask |
| `contracts/github.md` | A helper's branch base is its lead's branch under `lead_branch`; no pull request opens at such a helper's end; the lead's pull request body lists its helpers; merging the lead's pull request also moves those helpers' tasks in In review to Done; pushes outside a helper's repo scope are refused |
| `contracts/workspace-view.md` | `--write-under` takes a helper's several paths; `shared` files are read only in the view; save-back's skip reason "outside this helper's scope" |
| `contracts/secrets.md` | "Which runs": a helper is its lead's kind of use, and the secret's scope must reach the helper's folder |
| `contracts/routines.md` | `limits.maxHelpers`; helpers carry `routineId` and `firingId`; the loop guard and `still_running` cover them; "Later: Child runs" goes |
| `contracts/remote-runners.md` | "Where a run goes: `mac:<runnerId>`", check 2: the plan-helper exception; the remote `turn-ended` route; a woken run comes back as a work-poll item |
| `contracts/desktop.md` | A Mac run calls `turn-ended`, parks and comes back when woken; the app's 2 runs at once count helpers; the plan warning; an agent's own subagents stay its own feature, their permission requests answered by the run's rules and their steps shown as the adapter reports them; Antigravity's runs get no helper tools |
| `contracts/builtin-agent.md` | The run file gains `swarm`; the prompt gains the lead's and the helper's lines; a later `session/prompt` in the same session keeps the session's earlier turns (today each prompt starts from `history` alone); `history` holds a woken lead's earlier turns |
| `contracts/run-locations.md` | Rule 1 and "Guards": the plan-helper exception (started from a card the person answered, for a lead they started themselves, at the same place); `where: "lead"`; the run order gains `helpersOnMyPlan` |
| `contracts/agents-anywhere.md` | The helper tools for connections and keys, with `swarm` and `pool`; `wait_for_helpers` holds as `check_approval` does; a helper's card carries `run` (the helper) and the approval's `lead.connectionId`; `check_approval` refuses cards that aren't the caller's own |
| `contracts/product-api.md` | The MCP tools table gains the helper tools; the Inbox groups approvals and reviews by `lead`; a chat message to a lead waiting for helpers wakes it |
| `docs/architecture.md` | "Agents": a row for helpers (runs started by runs, supervised by the API) |

## Building it

Each stream owns its files and keeps edits to shared ones small. Sizes: S about a day, M two or three, L about a week, XL more. Tests use scripted models, scripted ACP adapters and fakes only: no paid model or API call, no real sign-in.

| # | Stream | Owns | Size | After |
|---|---|---|---|---|
| SW0 | **Spike** (a scratch branch, no product code): park and wake with Claude Code's and OpenCode's `session/load` against a scripted model; the built-in agent's second prompt | | S | |
| SW1 | **Supervisor (API):** swarms, helpers, starting through `TaskRunsService`, slices' arithmetic, the estimate, `turn-ended`, park, wake, the sweep, stop cascades, the REST routes, the events, the migration | `apps/api/src/swarms/**` (new module: `swarms.module.ts`, `entities/`, `services/swarms.service.ts`, `swarm-turns.service.ts`, `swarm-sweep.service.ts`, `swarm-estimate.service.ts`, `controllers/`, `dto/`, `lib/scope.ts`, `lib/slices.ts`, `lib/helper-instruction.ts`); small edits to `runs/lib/run-types.ts` (the status), `runs/entities/run.entity.ts`, `runs/services/runs.service.ts` (`prepare`, `requestStop`), `runs/services/task-runs.service.ts` (the `helper` option), `runs/services/run-events.consumer.ts` (the sweep's hook), `tasks/lib/task-file.ts` (`parent`) (hot spots); a migration | XL | |
| SW2 | **The MCP tools:** the seven tools, the `helpers` group, the gate's forced asks, refusing a waiting run's token, scoped writes | `apps/api/src/swarms/lib/helper-tools.ts`, `swarms/services/helper-tools.service.ts` (new); one line in `mcp/lib/mcp-server.ts`; `tool-rules/lib/tool-catalog.ts`; `mcp/services/run-scope.service.ts`; `mcp/lib/workspace-files.ts` (`ScopedWorkspaceFiles` with paths and `shared`) | M | SW1's interfaces |
| SW3 | **Nested spend:** reservations, a lead's grants, giving back at park, the usage roll-up | `apps/api/src/spend/services/ledger.service.ts` (hot spot), `spend/lib/` (new helpers), `spend/services/usage.service.ts` | M | SW1's interfaces |
| SW4 | **Privacy:** both narrowings, both account sets, the share-check before a start, results counting as use | `apps/api/src/runs/services/run-storage.service.ts`, the plugins' task-run set (`apps/api/src/plugins/services/`), `apps/api/src/sharing/` (the share-check, called), `runs/services/run-events.consumer.ts` (`run_roots` at `run.woken`) | M | SW1 |
| SW5 | **Runner:** `turn-ended` in the prompt loop, park, `yield` and `steer`, the context's `swarm`, several `--write-under` paths and read-only `shared`, the copy's save-back filter, the push scope check, the lead's and helper's instruction lines, Claude Code's deny list | `apps/runner/src/acp.rs` (`prompts`), `protocol.rs`, `coding.rs`, `records.rs`, `workspace_view.rs`, `workspace.rs`, `git_proxy.rs`, `agents.rs`, `remote/` | L | SW1's protocol |
| SW6 | **GitHub:** a helper's base branch, no pull request under `lead_branch`, the lead's pull request body | `apps/api/src/github/services/github-runs.service.ts` | S | SW1 |
| SW7 | **Built-in agent:** `swarm` in the run file, the prompt's lines, earlier turns kept across prompts | `apps/otterflo-agent/src/run-file.ts`, `prompt.ts`, `session.ts`; `sandbox/versions.ts` (its version) | S | SW0 |
| SW8 | **Web:** the screens above, and the desktop app's grouped notification beside the card notifications agents anywhere adds | `apps/web/src/features/swarms/**` (new: the helpers card, the tree, Review all, the stop confirm, the settings section); a line or two each in `chats/run-view.tsx`, `chats/session/session-panel.tsx`, `tasks/task-properties.tsx`, `tasks/task-page.tsx`, `tasks/review-section.tsx`, `inbox/row-registry.ts`, `settings/agent-rules-page.tsx`, `routines/form-page.tsx` | L | SW1's shapes (fixtures first) |
| SW9 | **Routines:** `limits.maxHelpers`, the loop guard, `still_running` | `apps/api/src/routines/services/routines.service.ts`, `routine-firing.service.ts`, `routines/dto/routines.dto.ts` | S | SW1 |
| SW10 | **Plan helpers:** the seven checks, the warning, the Mac's and the machine's check 2, the Mac app's `turn-ended` and park | `apps/api/src/swarms/services/plan-helpers.service.ts` (new); `runners/services/runner-targets.service.ts`; `apps/desktop/src-tauri/src/mac_runs/` (MX's files, small edits) | M | SW1; run locations' stream 1; the cloud machine's M1 |
| SW11 | **Claude Code's subagents check** ("An agent's own subagents") | `apps/runner/tests/claude_subagents.rs` (new) | S | SW5's deny list |
| SW12 | **Integration:** end to end with a fake runner over HTTP and scripted adapters (a lead in a chat and on a task, `lead_branch` with the fake GitHub provider, a private-chat start, stop cascades, a lost wake, a runner restart while waiting, a local agent's swarm over OAuth); `SMOKE_SWARM=1 make smoke` with scripted models | `apps/api/test/swarms.e2e-spec.ts` (new), `scripts/smoke.sh` (a block) | M | all |

**Order.** SW1 first, publishing its entities and service interface on day one. Then SW2, SW3, SW4, SW5 and SW6 in parallel; SW7 after SW0; SW8 beside them from fixtures; SW9 after SW1; SW10 once run locations and the cloud machine land; SW11 any time after SW5's deny list; SW12 last.

**Tests by stream.** Unit tests beside each file (`__tests__`; Rust in-file and in `tests/`): slices' arithmetic and default shares, scope overlap and nesting, the narrowing and account-set intersections, the estimate's words, the share-check's forced ask, `turn-ended`'s three answers and its repeat, wake conditions, the sweep's steps against a fake clock, the runner's park and steer against a fake ACP agent, the push scope check against a scratch repo.

## Open questions for the founder

Each with my recommendation.

1. **The product word.** "Helpers", "teammates", "assistants" or "subtasks". **Recommended:** "helpers": plain, says what they do, and "teammates" would read as people.
2. **Helpers on keys by default,** the person's plan as their own opt-in (`helpersOnMyPlan`, off). **Recommended:** yes. Plan limits assume one person's ordinary use, and keys keep fan-out predictable.
3. **Plan helpers start only from a card the person answers,** whatever the mode. **Recommended:** yes: every run on someone's plan stays a start they made themselves.
4. **The private-context rule:** a chat lead's `start_helpers` always asks when the helper's team couldn't open what the chat used, with that said on the card. **Recommended:** yes. The alternative, refusing such starts, blocks the common case of a person delegating from their own chat on purpose.
5. **Limits:** 8 helper runs per tree, 4 at once, depth 1, 2 retries per helper; workspaces may go to 50, 16, 2 and 5. **Recommended:** yes.
6. **Routines:** helpers off per routine until its owner sets `limits.maxHelpers`; trees capped at 4 and 2 at once. **Recommended:** yes: an unattended fan-out spends with nobody watching.
7. **Writes outside a helper's scope are refused,** not asked. **Recommended:** refuse in v1. A sandbox can't ask before each file, and a refusal the agent reports is clearer than a stream of cards.
8. **Repo work combines on the lead's branch** for task leads (one pull request), and one pull request per helper otherwise. **Recommended:** yes.
9. **"Allow all" in the Inbox** for a tree's cards of the same tool. **Recommended:** for `git_push` only, with every card's commits and files listed in view; never for plugin writes, secrets, plan starts or private-context starts.
10. **Claude Code's own subagents in Otterflo's sandboxes:** off now (managed deny of `Agent`, `Workflow`, `SendMessage` on the workspace's keys), foreground only once the check passes. On the person's own Mac or cloud machine they stay the agent's own feature (your rule). **Recommended:** yes. Today they are on by accident, and on ACP v1 background subagents outlive the run's turn.
11. **No detached helpers:** a lead whose turn ends with helpers going always waits for them. **Recommended:** yes for v1. It keeps budgets, reviews and stops simple.
12. **A message in a waiting lead's chat wakes it** with that message. **Recommended:** yes: the person can ask "how is it going?" without stopping anything.
13. **Helper tasks on the board** like any task, with a "Helper of" line; Keep all moves them to Done and Rewind all to Canceled. **Recommended:** yes, with a "Hide helpers" filter later if boards get busy.
14. **Time nests as summed working minutes,** so four helpers with 15 minutes each reserve 60 of the lead's. **Recommended:** yes: it matches what sandbox time costs, and the estimate shows it before anything starts.
15. **A lead cut off mid-turn** (its runner restarted) fails and stops its helpers in v1. **Recommended:** yes for now; resuming it from its session is "Later". Leads spend most of a tree's time waiting, when a restart costs nothing.
16. **A local agent's swarm pool** defaults to the person's role cap and 4 × the default minutes. **Recommended:** yes, with `pool` to set it lower.
17. **Best-of-N** (several helpers try the same task, the person keeps one) **in v1 or later.** **Recommended:** later. It needs what v1 doesn't have: tries whose document changes wait unsaved until the person picks one, a side-by-side compare, and closing the losers' branches. For code, a lead can already do it by hand in v1: two helpers with the same repo scope (allowed inside a repo folder), `combine: "pull_requests"`, and the person merges the pull request they prefer. "Later" sketches the real one.

## Later

- In-run helpers for read-only fan-out in the built-in agent (Mastra's supervisor agents), and the same tools on another agent engine if one is tried.
- Claude Code's own subagents in Otterflo's sandboxes, foreground only, after the check.
- Nested rows for an agent's own subagents, once Otterflo's ACP clients take the adapters' subagent sessions.
- Asking, instead of refusing, for writes outside a scope (the MCP tools only).
- A helper asking its lead a question, and the lead answering without the person.
- Handing commits from helpers to the lead without pushing them to GitHub.
- Resuming a lead cut off mid-turn from its session.
- **Best-of-N:** a `start_helpers` item with `tries` (2 to 4, each on another agent or model), whose tries keep their document changes unsaved in their sessions and their code on their own branches; a compare view on the helpers card; **Keep this one** saves that try's changes and closes the others' branches; optionally a judge helper that recommends one, never picks.
- Editing the helpers on the `start_helpers` card before allowing it.
- Helpers that wait on other helpers (`dependsOn`), deadlines per helper, and results that follow a schema.
- Detached helpers that outlive their lead.
- A "Hide helpers" filter on boards.
