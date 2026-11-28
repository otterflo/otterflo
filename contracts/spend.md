# Spend

**Status: built (2026-11-23).** Budgets, usage, the Inbox items and asking to go over (Allow this run, Raise the budget) are built, backend and web app (Paper, "Web app · Spend, search and access"). Runs, their `budget` and the model proxy are in `contracts/agent-runs.md`; the Inbox is in `contracts/product-api.md`.

A workspace never gets a surprise model bill. Every run has its own limit (`budget.maxCostCents`), and on top of it the workspace, its teams and its people can each have a monthly budget. A run spends only what fits inside every budget above it, and the model proxy borrows money from those budgets in slices, so runs going at the same time can't overspend them.

## Monthly budgets

| Scope | Set by | Charges |
|---|---|---|
| `workspace` | Owners and admins | Every run in the workspace. It is the workspace's hard cap |
| `team` | Owners and admins | Runs whose folder is in the team's folder |
| `person` | Owners and admins | Runs that act for the person |

- Each budget is optional. Without any, runs still have their own limit, and spend is still counted ("Usage").
- Amounts are US cents a calendar month, in UTC (`month` is `YYYY-MM`). A budget's `limitCents` is 1 to 100,000,000.
- Every budget is a hard limit. There are no warn-only budgets.
- **Which budgets charge a run.** Its person (in a shared chat, whoever sent the message: `contracts/chat-sharing.md`), the team that owns its folder, and the workspace.
  - A task run's folder is its task's folder (the project or team folder), so the team is the one whose team folder holds it. General is a team like any other.
  - A chat run has no folder, and a chat belongs to no team, so a chat run charges its person and the workspace only.
- **Which month.** A run counts in the month it started, all of it, even when it goes on past midnight on the last day.
- **Runs on a person's own plan** (agents with `personalSignIn`, `contracts/agent-runs.md`, "Agents list") cost the workspace nothing: they count tokens, never money, and budgets don't refuse them.
- **Child runs** (runs an agent starts, not built yet) charge the same person and team as the run that started them, and borrow out of what that run has left: a child's limit is at most its parent's `maxCostCents` minus what the parent and its other children have borrowed, and what a child borrows counts against the parent's limit too. A child's slices also come out of every monthly budget, as any run's do. Its usage rolls up to the parent in "Usage".

## Endpoints

| Method and path | Body | Who | Returns |
|---|---|---|---|
| `GET /v1/workspaces/:id/budgets?month=` | | Any member | `200` `{ month, budgets: Budget[] }`. Owners and admins get every budget; members those that charge them (the workspace's, their teams', their own). `month` defaults to this month |
| `PUT /v1/workspaces/:id/budgets` | `{ scope, teamId?, userId?, limitCents }` | Owners and admins | `200` Budget. Sets the scope's budget (one per scope and team or person), or changes its limit. `teamId` only with `team`, `userId` only with `person`. `400` for a team or person not in the workspace |
| `DELETE /v1/workspaces/:id/budgets/:budgetId` | | Owners and admins | `204` |
| `POST /v1/workspaces/:id/budgets/:budgetId/raise` | `{ amountCents }` | Owners and admins | `200` Budget. Raise the budget for this month only ("Asking to go over") |
| `GET /v1/workspaces/:id/usage?month=` | | Any member | `200` Usage ("Usage") |
| `GET /v1/workspaces/:id/model-prices` | | Any member | `200` ModelPrice[] |
| `PUT /v1/workspaces/:id/model-prices` | `{ provider: "openai-compatible", model, inputUsdPerMTok, outputUsdPerMTok, cachedInputUsdPerMTok? }` | Owners and admins | `200` ModelPrice. Sets the price of one of the workspace's OpenAI-compatible models, in US dollars per million tokens (0 to 1,000) |
| `DELETE /v1/workspaces/:id/model-prices/:priceId` | | Owners and admins | `204` |

- Budget: `{ id, scope, team: { id, name } | null, person: { userId, name } | null, name, limitCents, raisedCents, month, spentCents, heldCents, percent, updatedAt, updatedBy: { userId, name } | null }`.
  - `name` is how messages name it: the workspace's name, the team's name, or the person's.
  - `limitCents` is the monthly limit as set. `raisedCents` is what Raise the budget added for `month`: the month's limit is `limitCents + raisedCents`, and every check, refusal and Inbox item uses that.
  - `spentCents` is what runs spent in `month`, as far as the runners have reported (hundredths of a cent). `heldCents` is what runs going now have borrowed and not spent yet. `percent` is `spentCents` over the month's limit, rounded down.
- ModelPrice: `{ id, provider, model, inputUsdPerMTok, outputUsdPerMTok, cachedInputUsdPerMTok, updatedAt, updatedBy }`. `cachedInputUsdPerMTok` is null when the model has no cache price; cached input then costs the input price.

## Included AI

A deployment can include models for workspaces that have none of their own (`contracts/agent-runs.md`, "Model resolution and included models"). They cost the deployment money, so their runs are capped twice, on top of everything above:

| Cap | Set by | Counts |
|---|---|---|
| Monthly included allowance | `INCLUDED_MONTHLY_CENTS` (default 500, $5), per workspace | Every run on included models in the workspace, by the month it started (UTC) |
| Daily cap | `INCLUDED_DAILY_CENTS` (default 10,000, $100), for the whole deployment | Every run on included models in every workspace, by the day it started (UTC) |

- Runs on included models are charged through this ledger like any run: their person's, team's and workspace's monthly budgets still apply, the Usage page counts them, and each cap is one more limit their slices must fit in ("Slices").
- **At start**, a run whose workspace's allowance is used up (spent plus held) answers `403` with code `included_spent`: "This month's included AI is used up. Add your own key in Settings." When the deployment's daily cap is: "Today's included AI is used up. Add your own key in Settings, or try again tomorrow." `details`: `{ limit: "month" | "day", limitCents, spentCents, heldCents }`. It isn't requestable: no one in the workspace can raise it. Adding a model provider of their own ends it.
- **A slice** that doesn't fit is refused the same way (`403` `included_spent`, with `summary`: "This month's included AI is used up."), and the run stops as for a spent budget.
- **Always priced.** An included model without a price never starts (`contracts/agent-runs.md`). When an included run ends and its runner sent no cost (`usage.costCents` null), the API costs it from its tokens at the operator's price (else, for a model the runner's own table prices, everything it borrowed), charges that to the caps and budgets, and writes it into the run's `usage.costCents`, so it never counts as unpriced.
- `GET /v1/workspaces/:id/usage` adds, while included models are configured, `included: { allowanceCents, spentCents, heldCents }` for the month.
- **What else bounds abuse:** only verified addresses run included models (email codes and Google prove the inbox; a password account is verified by its emailed link); a company lookup makes one workspace; lookups are rate-limited; the allowance is per workspace and the daily cap holds across all of them. A person who makes several workspaces gets an allowance in each, so the daily cap is the deployment's hard limit.
- Stored in `included_spend` (per workspace and month) and `included_spend_daily` (per day), held and spent as `spend_totals`; `run_spend.included` and `included_day` mark a run on included models.

## Role caps for one run

Owners set the largest `maxCostCents` a run may start with, for each role. It is `runBudgetCaps` in the agent settings (`contracts/agent-runs.md`): `{ member, admin, owner }`, in cents.

| Role | Default |
|---|---|
| `member` | The workspace's default run budget (`defaultBudget.maxCostCents`, $5 unless changed) |
| `admin` | 5,000 ($50) |
| `owner` | 100,000 ($1,000, the most any run may have) |

- Only owners change it: `PATCH …/agent-settings` with `runBudgetCaps` from an admin answers `403`. `null` for a role (or for the whole field) goes back to its default.
- A run that asks for more than its person's cap answers `403` `run_budget_over_cap` (below). A run that asks for no budget gets the workspace's default, cut to the cap.
- The cap is the role of the person the run acts for, when it starts.

## Starting a run

Before a run is created (`POST /v1/tasks/:taskId/runs`, or a chat message that starts one), the API checks, in this order:

1. **The role cap:** `403` with code `run_budget_over_cap`: "Members can start runs of up to $5.00. Ask an owner to raise the cap, or start this one with less." `details`: `{ role, capCents, requestedCents }`.
2. **A price, when a budget charges the run:** when any monthly budget charges it and its model (or its fast model, when it differs) has no price, `400` with code `model_unpriced`: "llama3.3:70b has no price, and runs here have a spending budget, so Otterflo can't keep this run inside it. An owner or admin can set its price under model providers." `details`: `{ provider, model }`. Models in the runner's price table (`apps/runner/src/prices.rs`) have prices; an OpenAI-compatible model has one once the workspace sets it ("Model prices"). With no monthly budget, an unpriced model runs as before: only its time limit applies, and its `costCents` is null.
3. **Money left:** when a budget that charges the run has nothing left this month (what was spent plus what is held reaches its limit), `403` with code `budget_spent`: "Marketing's budget for November is spent: $100.00 of $100.00. An owner or admin can raise it." `details`: `{ budget: { id, scope, name, teamId, userId }, month, limitCents, spentCents, heldCents, requestable: true }`. The budget's owners get its `budget_spent` Inbox item, if they don't have it yet. When several are spent, the narrowest is named: person, then team, then workspace. `requestable: true`: the person can ask to go over it ("Asking to go over").

The check at start is advice: a budget that runs out after a run starts stops it at its next slice ("Slices").

`run_budget_over_cap` is not requestable: a request lets a run go past a monthly budget, and a run above its role's cap would need the cap changed, which is a setting only owners change. The person starts the run with less, or asks an owner to raise the cap.

## Asking to go over

A person whose run a monthly budget refuses can ask to go over it. The budget's owners (the workspace's owners and admins, as for its Inbox items) answer with one of:

- **Allow this run.** That one run starts, and may go past **every monthly budget that was spent and charged it when its person asked** (the request's `budgets`), each by up to the single-run cap of the person it acts for (`runBudgetCaps`, "Role caps for one run"), as the cap is when it is allowed: $5 for a member by default. There is no amount to type. A run's spend charges all its budgets at once, so it still goes at most one cap past what it could spend before. The run's slices see each of those budgets' limits as its limit plus that cap; every other run sees them as they are, so they stay refused. A budget that charges the run but wasn't spent when the person asked isn't stretched: if it is spent by the time the run starts, the run can't start and the request stays pending. Each budget gets its own grant.
- **Raise the budget.** Adds an amount to the budget's limit for this month only (UTC); next month it is back to its limit. Then the run starts, as any run would.
- **Deny.**

Allowing or raising starts the run **as its person**, with what they asked to start, checked again then. The run is the same as one they started: their access, their role's cap, their name on it.

- **A run refused at its start** (`POST /v1/tasks/:taskId/runs`, or a chat message that starts a run): the request holds what was sent. Allowed, the task run starts; a chat message is sent then, as its person, and starts its run (the message isn't saved while its run is refused).
- **A run a budget stopped** (a slice was refused, and the run ended `stopped`): the runner protocol has no way to give a run money after a refusal, and the run has saved its files and ended, so the request carries it on in a **new run**: the same task with the same agent, model, budget, mode and where; or, in a chat, a message from its person, "Carry on where you stopped.", with the same agent and model. The new run sees what the stopped one saved.
- If the run can't start when an owner or admin allows it (its task has a run going, the agent was turned off, another budget is spent), the answer fails with that error, nothing is granted, and the request stays pending. After a raise the raise stays, and the request is `raised` with `startError` saying why the run didn't start; its person starts it again.

| Method and path | Body | Who | Returns |
|---|---|---|---|
| `POST /v1/workspaces/:id/spend/requests` | One of `{ task: { taskId, agent, model?, where?, budget?, mode? } }`, `{ chat: { chatId, content, attachments?, agent? } }` (as the refused start was sent), or `{ runId }` (a run of the caller's a budget stopped) | Any member, for themselves | `201` SpendRequest. The run is checked again as it would start now, as the caller: only monthly budgets may stop it. The request names the budget a refusal names (`budget`) and keeps every spent budget that charges the run (`budgets`). `200` with the same request when one is pending already for the same person and task or chat. `409` when no budget stops the run now ("Start it again"); other refusals come back as they are (`run_budget_over_cap`, `model_unpriced`, `409` for a task with a run going, `403` to read a chat only). `400` for none or more than one of `task`, `chat`, `runId`, or a run a budget didn't stop; `404` for someone else's run |
| `GET /v1/workspaces/:id/spend/requests/:requestId` | | Its asker; owners and admins | `200` SpendRequest |
| `POST /v1/workspaces/:id/spend/requests/:requestId/decision` | `{ decision: "allow" \| "raise" \| "deny", amountCents? }` (`amountCents` 1 to 100,000,000, with `raise` only) | Owners and admins, signed in | `200` SpendRequest. `403` for the asker ("You can't answer your own request"), and for an API key; `404` for members; `409` once answered or expired, or while someone else is answering it; `400` for `raise` without `amountCents`. An `allow` whose run can't start answers that error |
| `GET /v1/workspaces/:id/spend/runs/:runId` | | The run's person | `200` `{ runId, kind, refusedBy: { id, scope, name, teamId, userId } \| null, requestable, request: SpendRequest \| null }`: the budget that refused one of its slices, whether they can ask to carry it on (it ended `stopped` and the budget still exists), and their latest request for it. `404` for anyone else |
| `GET /v1/workspaces/:id/inbox/spend-requests?status=&since=&limit=` | | Any member | `200` SpendRequest[] for the Inbox (`contracts/product-api.md`, "Inbox") |
| `POST /v1/workspaces/:id/inbox/spend-requests/done` | `{ requestIds? }` or `{ all: true }` | Any member | `200` `{ requestIds }`: their own answered or expired requests marked done |

SpendRequest:

```
{
  "id", "status": "pending" | "allowed" | "raised" | "denied" | "expired",
  "role": "asker" | "approver",
  "budget": { "id", "scope", "name", "teamId", "userId", "month", "limitCents", "raisedCents", "spentCents", "heldCents" },
  "budgets": [{ "id", "scope", "name", "teamId", "userId" }],
  "month": "2026-11",
  "askedBy": { "userId", "name" },
  "run": { "kind": "task" | "chat", "taskId", "chatId", "title", "folder", "agent": { "id", "name" }, "model": { "provider", "id" }, "maxCostCents", "maxMinutes", "stoppedRunId", "content" },
  "allowCents", "spenders": [{ "userId", "name", "spentCents" }],
  "createdAt", "expiresAt", "decidedBy": { "userId", "name" } | null, "decidedAt",
  "raisedCents", "startedRunId", "startError", "doneAt"
}
```

- `budget` is the budget the refusal named, as it stands this month (raises included in `limitCents`); `month` is when it refused the run. `budgets` lists every monthly budget that was spent and charged the run when its person asked, `budget` first: the ones Allow this run lets it go past (a deleted one leaves the list).
- `role`: `asker` when the caller asked, `approver` when they may answer (an owner or admin, not the asker).
- `run` is what starts once allowed. `title` is the task's title, or the chat's for its asker; for someone else's chat run, an approver gets `chatId` and `title` null, as owners and admins can't read others' chats ("Who can see runs", `contracts/agent-runs.md`). `stoppedRunId` is the run a budget stopped, when this carries it on.
- `content` is the message a chat request sends once allowed, which its run answers: what the person wrote (`Carry on where you stopped.` for a run a budget stopped). The asker's only: null for approvers, and for task runs. A refused message isn't in the chat until it is sent, so the web app takes it out of the composer once asked and shows it waiting above the composer: the person never sends it twice, and gets it back to edit when it isn't sent (denied, expired, or raised with `startError`). Asking again in the same chat while a request waits answers that request, with its own `content`: a new message isn't added to it.
- `allowCents` is what Allow this run lets the run go over by: its person's single-run cap now, or what was allowed once it was. `spenders`, for approvers only, are who spent the budget this month, most first, up to 3.
- `raisedCents` is what Raise the budget added; `startedRunId` the run it started; `startError` why the run didn't start after a raise.
- **Expiry.** A request waits 7 days (`expiresAt`), then reads `expired`: it leaves the approvers' Inbox, and its asker sees the outcome.
- **The Inbox.** Owners and admins see others' pending requests (Needs you) and the ones they answered. The asker sees their own: pending ones (for the screens that show "Asked"), and the outcome once it is allowed, raised, denied or expired, until they mark it done. Who answers is worked out each time the list is read.
- **Asking again.** The same person's pending request for the same task or chat is answered again; after an answer or an expiry, asking again makes a new request.
- **Every grant is recorded** in `spend_grants`: who granted what, for which budget and month, the request it answered, and for Allow this run the run it went to (one grant per budget it covers). An allowance goes to one run only.
- A request goes when its budget is deleted, or its asker leaves the workspace.

## Slices

The model proxy (`contracts/agent-runs.md`, "Model proxy") never spends money it hasn't borrowed. A run's context has `spend: { borrow: true, sliceCents }` (100 today) when it spends money; it is null for runs on a person's own plan, and for runs from before budgets existed.

- Before a model call goes out, the proxy reserves its worst case, as it always has. When what the run spent plus what its calls in flight reserved plus this call's worst case is more than what it has borrowed, it borrows the difference, and at least a slice:
  `POST /internal/runs/:runId/spend/borrow` with `{ spentCents, minCents, wantCents }` (agents service token). `spentCents` is the run's spend so far; `minCents` the least that lets the call go; `wantCents` at least `sliceCents`.
- The API grants whole cents: the most it can up to `wantCents` that fits in every budget that charges the run (what is left of each: its limit minus what was spent and what is held) and in the run's own `maxCostCents`. It answers `200` `{ grantedCents, borrowedCents, heldCents }`. A grant below `minCents` is no grant: `403` `budget_spent`, with the budget in `details`, and `summary`, the line the run's summary uses, such as "Marketing's budget for November is spent." (or "…has $0.40 left, less than the next model call could cost."). `409` once the run has ended; `400` for a run on its person's own plan, which borrows nothing; `404` for a run that isn't there, or that started before budgets existed.
- `spentCents` also reports spend as it happens: the API moves it from held to spent, so budgets and their Inbox items keep up with long runs.
- Each borrow locks the run's ledger row, then the totals of its budgets for the month in one fixed order, in one transaction. So two runs racing for a budget's last slice can't both get it, and calls of one run take turns.
- **Refused.** The proxy lets the calls already going finish and starts no other. Once none is left, it answers the waiting call `403` with the message, and the run stops: it saves its files back the normal way and ends with `run.finished`, status `stopped`, and a summary that starts "Stopped: Marketing's budget for November is spent." The budget's owners get its `budget_spent` item.
- An API that can't be reached for about a minute counts as a refusal ("Otterflo couldn't check the workspace's budgets, so it stopped the run's model calls."): money is never spent without a budget's say.
- **Settling.** The run's last event (`run.finished` or `run.failed`) carries its `usage`. Once the API stores it, it charges `usage.costCents` (or the last `spentCents` the run reported, if more) and gives back what the run borrowed and didn't spend. A last event without `usage` (the runner stopped in the middle of the run) is charged everything the run borrowed: what its calls cost can't be known, so the budgets assume the most. Settling happens once, however many times the run-ended listeners are called.

## Plugin calls

**Status: contract, 2026-11-28, changed the same day for Otterflo Cloud (`contracts/plugins.md`, "Spend"; `contracts/cloud-services.md`, "Billing hooks"). No money, built 2026-11-28 (stream OF-1): plugin calls hold and charge nothing, and `plugin_calls.cost_cents` and `credits` stay 0. Not built: `usage.plugins` in runs and Usage.**

**Decided 2026-11-28, until plugin pricing is set with Otterflo Cloud's prices: plugin calls through Otterflo Cloud's connect service are part of the server's or the workspace's plan, so they count no money here.** Providers that charge per call (X) stay off until priced. The cloud keeps a usage record of each call and refuses calls past the plan's limits (`plan_limit`) before they run.

- **No price, no hold.** `PLUGIN_CREDIT_CENTS` and the quote before a call go. The plugin hold and settle (`run_spend.plugin_held_cents`, `plugin_spent_cents`) stay at zero, so a priced call can use them later; then: before a call, hold its worst case from the run's own limit and each monthly budget that charges it (its person, its team, the workspace); after it, charge what it cost and release the rest; a waiting write approved after its run ended charges the run's month; an API key's call charges its owner and the workspace.
- **Usage.** The run's `usage` and Usage gain `plugins: { calls, items }`, from the run's actions.
- Direct mailboxes cost nothing.
- **Otterflo Cloud models** are model calls: they count in money at the cloud's per-token rates (`contracts/cloud-services.md`, "Models") in every budget, like any model's, and the plan's allowance is enforced in the cloud on top.
- (The first version of this section, written for PrimaryAPI: credits per call at `PLUGIN_CREDIT_CENTS`, held from PrimaryAPI's quote and settled at what it cost.)

## At 80% and 100%

When a budget's spend for the month reaches 80% of its limit, and again at 100%, the budget's owners get an Inbox item: the workspace's owners and admins. Teams have no admins, so a team's budget goes to the workspace's owners and admins too. A budget that refuses a run or a slice counts as 100%. Each level comes once a month for each limit: raising a limit lets it come again at the new one. Once the 100% item is there, the same month's and limit's 80% item leaves the list. The person whose budget it is and the team's members aren't told: a refused run tells them.

| Kind | When |
|---|---|
| `budget_warning` | Spend reached 80% of the budget |
| `budget_spent` | Spend reached 100%, or the budget refused a run or a slice |

`GET /v1/workspaces/:id/inbox/budgets?status=&since=&limit=` and `POST /v1/workspaces/:id/inbox/budgets/done` (`contracts/product-api.md`, "Inbox"). InboxBudgetNotice: `{ id, kind, budget: { id, scope, name, teamId, userId }, month, limitCents, spentCents, createdAt, doneAt }`. Who gets them is worked out each time the list is read, so a new admin sees the month's items, and someone who stops being an admin no longer does. Each person marks their own done.

## Model prices

The runner prices calls with its own table (`apps/runner/src/prices.rs`), which covers the models the catalog offers. An OpenAI-compatible endpoint's models (a local or self-hosted server) have no price until an owner or admin sets one.

- A run's context carries the workspace's prices for the run's provider in `model.prices`: `[{ model, input, output, cachedInput }]`, in US dollars per million tokens. The runner uses them for models its table doesn't have, for the run's model and its fast model alike.
- A price set while a run goes applies to the next run.

## Usage

`GET /v1/workspaces/:id/usage?month=YYYY-MM` (default this month, UTC). Owners and admins get the whole workspace (`scope: "workspace"`); members get only their own runs (`scope: "own"`), in every total and list.

```
{
  "month": "2026-11",
  "scope": "workspace",
  "totals": { "costCents", "heldCents", "inputTokens", "outputTokens", "runs", "unpricedRuns" },
  "byTeam": [{ "team": { "id", "name" } | null, "costCents", "inputTokens", "outputTokens", "runs" }],
  "byPerson": [{ "person": { "userId", "name" }, … }],
  "byAgent": [{ "agent": { "id", "name" }, … }],
  "byModel": [{ "model": { "provider", "id" }, … }],
  "topRuns": [{ "runId", "kind", "chatId", "taskId", "agent", "model", "person", "team", "status", "costCents", "inputTokens", "outputTokens", "createdAt", "contentHidden" }]
}
```

- Runs count in the month they started. `costCents` is what they spent (settled, or reported so far for runs going now), in hundredths of a cent; `heldCents` what runs going now have borrowed and not spent. Tokens come from each run's `usage`, so a run going now adds its tokens when it ends.
- `team` is null for runs that charge no team (chat runs). Each list is sorted by `costCents`, most first; `topRuns` has the 10 that cost most.
- `unpricedRuns` counts runs whose model had no price: their money is unknown, and they add 0 to `costCents`. Runs on a person's own plan add tokens and 0 cents.
- `topRuns` follows "Who can see runs" (`contracts/agent-runs.md`): an owner or admin gets someone else's chat runs with `contentHidden: true` and no `chatId`.

## What is stored

| Table | What |
|---|---|
| `spend_budgets` | One row per budget: scope, team or person, `limit_cents` |
| `spend_totals` | The ledger: for each workspace, month and scope (`subject_id` is the workspace, team or person), `spent_cents` and `held_cents` (numeric, hundredths of a cent) |
| `run_spend` | One row per run: who it charges (person, team), its month, `money`, what it borrowed, holds and spent, what its plugin calls hold and spent (`plugin_held_cents`, `plugin_spent_cents`), and when it settled |
| `budget_notices`, `budget_notice_done` | The 80% and 100% items, and who marked them done |
| `model_prices` | Workspaces' prices for OpenAI-compatible models |
| `spend_requests` | Requests to go over a budget: the asker, the budget a refusal named and every spent budget that charged the run (`budget_ids`), what to start once allowed, the answer and the run it started |
| `spend_grants` | Every grant: a budget raised for a month (`raise`), or one run allowed past it (`allow_run`, with the run), with who granted it and the request it answered |

## Later

- Child runs (the rule is above).
- Owners chosen per budget, budgets that only warn, and alerts by email (in the Paper design; the build sends every budget's items to the owners and admins, and every budget is a hard limit).
- Budgets in another time zone than UTC.
