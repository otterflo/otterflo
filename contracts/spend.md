# Spend

**Status: built (2026-11-23), backend only.** Screens for budgets, usage and asking to go over are designed in Paper first. Runs, their `budget` and the model proxy are in `contracts/agent-runs.md`; the Inbox is in `contracts/product-api.md`.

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
| `GET /v1/workspaces/:id/usage?month=` | | Any member | `200` Usage ("Usage") |
| `GET /v1/workspaces/:id/model-prices` | | Any member | `200` ModelPrice[] |
| `PUT /v1/workspaces/:id/model-prices` | `{ provider: "openai-compatible", model, inputUsdPerMTok, outputUsdPerMTok, cachedInputUsdPerMTok? }` | Owners and admins | `200` ModelPrice. Sets the price of one of the workspace's OpenAI-compatible models, in US dollars per million tokens (0 to 1,000) |
| `DELETE /v1/workspaces/:id/model-prices/:priceId` | | Owners and admins | `204` |

- Budget: `{ id, scope, team: { id, name } | null, person: { userId, name } | null, name, limitCents, month, spentCents, heldCents, percent, updatedAt, updatedBy: { userId, name } | null }`.
  - `name` is how messages name it: the workspace's name, the team's name, or the person's.
  - `spentCents` is what runs spent in `month`, as far as the runners have reported (hundredths of a cent). `heldCents` is what runs going now have borrowed and not spent yet. `percent` is `spentCents` over `limitCents`, rounded down.
- ModelPrice: `{ id, provider, model, inputUsdPerMTok, outputUsdPerMTok, cachedInputUsdPerMTok, updatedAt, updatedBy }`. `cachedInputUsdPerMTok` is null when the model has no cache price; cached input then costs the input price.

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
3. **Money left:** when a budget that charges the run has nothing left this month (what was spent plus what is held reaches its limit), `403` with code `budget_spent`: "Marketing's budget for November is spent: $100.00 of $100.00. An owner or admin can raise it." `details`: `{ budget: { id, scope, name, teamId, userId }, month, limitCents, spentCents, heldCents }`. The budget's owners get its `budget_spent` Inbox item, if they don't have it yet. When several are spent, the narrowest is named: person, then team, then workspace.

The check at start is advice: a budget that runs out after a run starts stops it at its next slice ("Slices").

**Asking to go over (not built).** "Allow this run" and "Raise the budget" are designed in Paper first. The room left for them: `budget_spent` and `run_budget_over_cap` carry the budget's `id` or the role, so a request can name what it asks to go over, and `POST /v1/workspaces/:id/spend/requests` is kept for it. The error will gain `requestable: true` once it exists.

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
| `run_spend` | One row per run: who it charges (person, team), its month, `money`, what it borrowed, holds and spent, and when it settled |
| `budget_notices`, `budget_notice_done` | The 80% and 100% items, and who marked them done |
| `model_prices` | Workspaces' prices for OpenAI-compatible models |

## Later

- "Allow this run" and "Raise the budget", from the Paper design.
- Child runs (the rule is above).
- Budgets in another time zone than UTC.
