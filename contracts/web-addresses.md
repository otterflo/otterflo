# Web addresses

Where each page of the web app lives, so links built by the web app, the API (emails, MCP) and people agree. Paper "Otterflo — Design", page "Web app · Workspace addresses", boards W88 to W91.

- **The app** is at `WEB_URL` (production `https://app.otterflo.com`, development `http://app.otterflo.localhost:4300`). The domains are settings, confirmed at hosting.
- **Every workspace page** is under `/w/{workspace}`, the workspace's slug (`contracts/product-api.md`, "Workspace addresses"). The workspace in the URL is the one the page acts in, so each browser tab follows its own URL: one tab on `/w/acme` and another on `/w/harbor` both work.
- **The URL never grants access.** The API checks membership on every request, as it always has; a slug only says which workspace a link means.
- **Public pages** (later) get their own domain, `{slug}.otterflo.app/{page}`, never the app's. Nothing serves them yet.

## Workspace pages

| Page | Address |
|---|---|
| Files (the workspace's home) | `/w/{ws}` |
| A file | `/w/{ws}/files/{name}-{id}` |
| A table of a data source, open in Files | `/w/{ws}/tables/{source name}-{source id}/{table}` |
| The workspace map, open in Files (W116, `contracts/workspace-map.md`) | `/w/{ws}/map` |
| Chats | `/w/{ws}/chats` |
| A chat | `/w/{ws}/chats/{title}-{id}`, or `/w/{ws}/chats/{id}` while it has no title |
| My tasks | `/w/{ws}/tasks` |
| A task | `/w/{ws}/tasks/{taskId}/{title}`: `/w/acme/tasks/MKT-12/draft-launch-emails`. The title part is optional |
| A team's tasks, its projects | `/w/{ws}/tasks/teams/{name}-{id}`, `/w/{ws}/tasks/teams/{name}-{id}/projects` |
| A project | `/w/{ws}/projects/{name}-{id}` |
| Search | `/w/{ws}/search?q=&kind=&team=` |
| Inbox | `/w/{ws}/inbox` |
| Routines: the person's own, the paused ones, a team folder's | `/w/{ws}/routines`, `/w/{ws}/routines/paused`, `/w/{ws}/routines/teams/{name}-{id}` |
| A routine, its editor, a new one | `/w/{ws}/routines/{name}-{id}`, `/w/{ws}/routines/{name}-{id}/edit`, `/w/{ws}/routines/new?team={id}` |
| The Plugins activity (databases and their tables), one database | `/w/{ws}/plugins`, `/w/{ws}/plugins/{name}-{id}` |
| Settings | `/w/{ws}/settings/{page}`: `account`, `workspace`, `members`, `teams`, `api-keys`, `plugins`, `models`, `agent-rules`, `usage`, `budgets`, `otterflo-cloud` (the server's Otterflo Cloud link, W126 to W131) and `otterflo-cloud/storage` (its Storage page, W135a; `?backup=1` opens W135b's dialog) (`contracts/cloud-services.md`); in the Otterflo app only, `this-mac`, `this-mac/drives`, `this-mac/claude-code` (`contracts/desktop.md`) |
| An account in Settings › Plugins (W122), GitHub's own section (W113a, W113b), Connect Postgres | `/w/{ws}/settings/plugins/accounts/{handle}-{id}`, `/w/{ws}/settings/plugins/github`, `/w/{ws}/settings/plugins/postgres` (`contracts/plugins.md`, "Web app") |
| The Otterflo app's own pages | `/desktop/setup` (first run, D10), `/desktop/menu-bar` (the menu bar extra's panel, D12): in the app only; a browser goes to `/`. `/desktop/sign-in` is the browser's side of signing in (`contracts/desktop.md`, "Signing in") |

- `{id}` is the item's UUID without its dashes: 32 lowercase hex digits. `{taskId}` is the task's readable ID (`MKT-12`).
- `{name}` and `{title}` are the item's readable slug (below). They are only for people: **lookup is always by the id**, and the readable part is ignored. When it is out of date (the item was renamed or moved) or missing, the web app corrects the address in place, replacing the history entry rather than adding one.
- A file's chat column keeps its own query: `/w/{ws}/files/{name}-{id}?chat={chat id}`. A file's `?chat=` and a project's `?file=` take a UUID, with or without dashes.

### Readable slugs

One function, `readableSlug(text)`, in the web app (`apps/web/src/lib/links.ts`) and the API (`apps/api/src/common/lib/app-links.ts`), with the same examples in both test suites:

1. Unicode NFKD, then drop the combining marks (accents): `Café` → `cafe`.
2. Lowercase. Every run of characters other than `a`–`z` and `0`–`9` becomes one `-`; dashes at either end go.
3. At most 60 characters: cut at 60, then drop dashes left at the end.

| Item | Text | Address part |
|---|---|---|
| A file | Its name without a final `.md` | `Launch plan.md` → `launch-plan-4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b` |
| A chat | Its title | `Q4 renewals` → `q4-renewals-…` |
| A task | Its title | `/tasks/MKT-12/draft-launch-emails` |
| A project, a team, a data source, a routine | Its name | `spring-launch-…` |
| An account (a plugin) | Its handle | `hello@acme.example` → `hello-acme-example-…` |

- A text that leaves nothing (no title yet, only symbols, a script without Latin letters) gives the id alone: `/w/acme/chats/4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b`. A task without one is `/tasks/MKT-12`.
- **A slug never says more than its reader may see.** A link with a name is built only for someone who can see the item, from what they see. Opening it checks access as always: someone who can't see the item learns nothing from the address but what the link already said.

## Global pages

Proposed 2026-11-28 (`contracts/agents-anywhere.md`, "Screens"): `/authorize` (an agent's OAuth consent), `/w/{ws}/approvals/{approval id}` (one approval card, for an agent's URL elicitation) and `/w/{ws}/settings/agents` (instructions for every agent, and the person's own).

These stay at the top, outside any workspace: `/sign-in`, `/sign-up`, `/forgot-password`, `/reset-password`, `/onboarding`, `/workspaces/new`, `/invite/{invitationId}` (invitations are by id), `/dev/*` (development), and:

| Address | What it shows |
|---|---|
| `/` | The last workspace this browser used, at its home. With none known: the only workspace, or the picker (W90) for people in several (as after signing in on a new browser). With none at all: onboarding |
| `/workspaces` | The picker (W90), always: each workspace with its address, the person's role and when they were last active there, and New workspace. `?next=/tasks/MKT-12` opens that page in the one picked |
| `/plugins/connected?flow=&status=&provider=&name=&workspace=` | The tab that closes after a sign-in at a provider: it tells the first tab and closes itself, or says what happened with "Back to Otterflo", to `/w/<workspace>/settings/plugins` (W150; `contracts/plugins.md`, "Connecting an account") |
| `/link-done?status=&reason=` | The tab that closes after linking the server, or approving a service, at app.otterflo.com (`status`: `linked`, `approved`, `not_approved` or `error`): it tells the first tab and closes itself, or says what happened with "Back to Otterflo", to `/settings/otterflo-cloud` (W127; `contracts/cloud-services.md`, "Sign-in and return", "As built (OF-3)") |

## Redirects

- **An old slug** (the workspace changed its address) redirects to the same page under the current slug, forever. No other workspace can take an old slug (`contracts/product-api.md`, "Workspace addresses").
- **A slug in capitals** redirects to the same slug in lowercase.
- **An address no workspace has or had** shows "No workspace here" (W89c b): Go to your workspaces, Use another account.
- **A workspace the person isn't in** shows W89: the address, Ask to join, Use another account, Go to your workspaces. The page shows only the address: a non-member never sees the workspace's name, logo or members (W89c a).
- **Old links without `/w/`** redirect to the same page under the last workspace this browser used (as `/` picks it; the picker when none is known, then the page):

| Old | New |
|---|---|
| `/`, `/?file={uuid}&chat={uuid}` | `/w/{ws}`, `/w/{ws}/files/{id}?chat={uuid}` |
| `/?file=table:{source}:{table}` | `/w/{ws}/tables/{source id}/{table}` |
| `/chats`, `/chats/{uuid}` | `/w/{ws}/chats`, `/w/{ws}/chats/{id}` |
| `/tasks/{taskId}` | `/w/{ws}/tasks/{taskId}` |
| `/tasks/teams/{uuid}`, `/tasks/projects/{uuid}` | `/w/{ws}/tasks/teams/{id}`, `/w/{ws}/projects/{id}` |
| `/connections/{uuid}` (a data source, before Connections became Plugins) | `/w/{ws}/plugins/{id}`: the web app still takes the old `connections` prefix |
| `/monitors` (the placeholder Routines replaced) | `/w/{ws}/routines` |
| `/search`, `/inbox`, `/settings/…`, any other workspace page | The same path under `/w/{ws}` |

The readable part is filled in once the page has loaded the item (above).

## Tab title and icon (W91a)

A workspace page's tab is titled "{workspace name} · Otterflo", and its icon is the workspace's square: its logo, or its color with its initial. Pages outside a workspace use "Otterflo" and the app's icon; the picker is "Choose a workspace · Otterflo".

## Links the API builds

The API builds links into the app from `WEB_URL` with `apps/api/src/common/lib/app-links.ts`, never by hand:

| Link | Address |
|---|---|
| An invitation email | `WEB_URL/invite/{invitationId}` (no workspace: the invitee isn't in it yet) |
| A request to join, emailed to owners and admins | `WEB_URL/w/{ws}/inbox` |
| An approved request, emailed to the person | `WEB_URL/w/{ws}` |
| GitHub's install return (`contracts/github.md`) | `WEB_URL/w/{ws}/settings/plugins?github=connected`, or `?github=error&reason=` |
| A connect return, after a sign-in at a provider (`contracts/plugins.md`) | `WEB_URL/plugins/connected?flow=&status=&provider=&name=&workspace=` (global: `workspace` is the slug Back to Otterflo goes to) |
