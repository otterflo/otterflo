# Onboarding

**Status: built 2026-11-24** (`apps/api/src/onboarding`). The screens are `apps/web/src/features/onboarding`, Paper "Otterflo — Design", page "Web app · Onboarding", boards W54 to W63. The chat version (W62) comes later.

A new person signs up, and Otterflo sets up a workspace for their company in five steps, then shows a first answer on their own data:

| Step | Board | What happens | Skippable |
|---|---|---|---|
| Sign up | W54, W63 | An email code (or Google). Their company's site is read meanwhile | No |
| `company` | W55, W56, W63 | They confirm what was found; the workspace, its avatar and `General/Company` are made | No, but it offers "Start blank" |
| `teams` | W57 | Teams suggested by the business type | Yes |
| `people` | W58 | Colleagues already on Otterflo, invites by email, domain join | Yes |
| `tools` | W59 | The tools spotted on the site (read only), a database, file uploads | Yes |
| First result | W61 | A starter run of the built-in agent in a new chat | Without a model it is skipped |

Errors are `{ "error": { "code", "message" } }` as everywhere (`contracts/product-api.md`). Onboarding adds two codes: `email_unverified` (403: the address isn't verified yet) and `no_model` (409: the workspace has no model the built-in agent can use). Runs on included models can also answer `403` `included_spent` (`contracts/spend.md`, "Included AI").

## Sign up (W54)

Email codes are Better Auth's email OTP plugin, at `/api/auth`, with the Better Auth client's `emailOtp` plugin. There is no password on this path.

| Call | Body | Answer |
|---|---|---|
| `POST /api/auth/email-otp/send-verification-otp` | `{ "email", "type": "sign-in" }` | `200 { "success": true }`. Emails a 6-digit code, valid for 10 minutes. Sending again sends a new code |
| `POST /api/auth/sign-in/email-otp` | `{ "email", "otp", "name"? }` | `200 { "token", "user" }` and the session cookie. A new address gets an account, **verified** (they proved the inbox); a known one is signed in, and becomes verified |

- A wrong code: `400` `INVALID_OTP`; after 5 wrong tries the code is spent: `403` `TOO_MANY_ATTEMPTS` (send a new one); an old one: `400` `OTP_EXPIRED`.
- `name` is optional and checked like sign-up's (trimmed, 1 to 100 characters; `400` `INVALID_FIELD`). It names a **new** account only; a known account keeps its name. An account made without one has an empty name (`person.needsName` in `GET /v1/onboarding`, `user.name` `""` in `GET /v1/me`): set it with Better Auth's `POST /api/auth/update-user` `{ name }` (the same check), as Settings · Account does.
- Codes are stored hashed. In production Better Auth allows 3 requests a minute per client address on each of the two routes.
- Google sign-in works as today. Google's verified address counts as verified.
- Email and password sign-up stay as they are. Their addresses are verified only by the emailed link (production), so onboarding findings stay held for them until then.

`GET /v1/onboarding/capabilities` (public) says what this server offers, for the screens:

```json
{ "google": true, "emailCodes": true, "enrichment": false, "includedModels": true }
```

`enrichment` is true when an enrichment provider is configured ("Enrichment"). `includedModels` is true when the deployment includes models for workspaces without their own (`contracts/agent-runs.md`, "Model resolution and included models"): a new workspace then has a model from the start. Whether a workspace has a model is on its onboarding state (`model.usable`).

## Company lookup (W54, W63)

The lookup reads the company's public site and finds its name, logo, colors, a one-line description, the business type and the tools it uses. It can start **as soon as the email is typed**, before the code is checked. Its findings are held on the server and are shown or applied only to a signed-in person whose **verified** address is the one the lookup was started for.

| Method and path | Who | Body | Answer |
|---|---|---|---|
| `POST /v1/onboarding/lookups` | Anyone (signed in or not) | `{ "email"?, "website"? }` | `202` Lookup |
| `GET /v1/onboarding/lookups/:lookupId` | Anyone who has its id | | `200` Lookup: findings only for its verified owner |
| `GET /v1/onboarding/lookups/:lookupId/logo` | Its verified owner | | `200` the logo image found, `404` none |

- **`email`.** Required when signed out. Signed in, it is the session's address and any other `email` is ignored. Its domain is the site to read, unless the domain is a **personal email domain** (gmail.com, outlook.com, hotmail.com, live.com, icloud.com, me.com, proton.me, protonmail.com, yahoo.com, aol.com, gmx.com, fastmail.com, hey.com and the like, `src/onboarding/lib/public-email-domains.ts`).
- **`website`.** The site to read instead: for a personal address (W63, "What's your company's website?"), or signed in, "Wrong company? Use another website" (W55). `acme.example`, `https://www.acme.example/` and `http://acme.example/pricing` all read `https://acme.example/`. A host that is an IP address, has no dot, is `localhost` or ends in `.local`, `.internal` or `.localhost`, or names a port other than 80 or 443 answers `400` at once. With a work address, `website` needs a session.
- A personal address without `website` answers `202` with `status: "needs_website"`, `personal: true`, and reads nothing.
- **Polling.** Poll `GET …/lookups/:lookupId` every 500 ms until `status` is `done` or `failed`. A lookup takes a few seconds; one that hasn't finished after 60 seconds reads as `failed` (`timeout`).
- **Rate limits.** 10 lookups per 10 minutes per client address, and 10 per hour per account (signed in) or per email address (signed out), cached ones included (a `needs_website` answer reads nothing and isn't counted). Then `429` `rate_limited` with `Retry-After`. They are counted in Redis; while Redis is down, lookups answer `503` `unavailable` rather than go on uncounted.
- **Cache.** What a site gave is kept per domain for a day: a lookup of the same domain within the day reads nothing and answers `done` at once, with `cached: true`.
- **Retention.** A lookup's email address and client address are kept up to 30 days (`contracts/product-api.md`, "Data retention"). Then the daily sweep clears them on a lookup a workspace was made from (its row stays, for where the company came from), and deletes any other lookup. A cleared lookup is no one's: polling it answers `held: true`, and it can't be confirmed (`404`).

Lookup:

```json
{
  "id": "6f1c…",
  "status": "done",
  "domain": "acme.example",
  "website": "https://acme.example/",
  "personal": false,
  "cached": false,
  "pagesRead": 2,
  "checks": [
    { "id": "homepage", "status": "found" },
    { "id": "name", "status": "found" },
    { "id": "logo", "status": "found" },
    { "id": "colors", "status": "found" },
    { "id": "businessType", "status": "found" },
    { "id": "description", "status": "found" },
    { "id": "tools", "status": "found" },
    { "id": "enrichment", "status": "skipped" }
  ],
  "held": false,
  "findings": { … },
  "error": null,
  "createdAt": "2026-11-24T09:00:00.000Z",
  "finishedAt": "2026-11-24T09:00:03.100Z"
}
```

- `status`: `needs_website`, `running`, `done` or `failed`.
- `checks`: always these eight, in this order (W54's rows). Each is `pending`, `found`, `none` (looked, found nothing) or `skipped` (not looked for: `enrichment` without a provider, and every pending check of a lookup that failed). They fill in as the lookup goes, and are shown to anyone polling: they say what was found, never what.
- `held`: true when the caller may not see the findings (signed out, another person, or an address not verified yet). `findings` is then null. Once the code is checked, the same poll answers with them.
- `error` (`status: "failed"`): `{ code, message }`. `code` is `private_address` (the site, a redirect or a name it resolves to is on a private network), `unreachable`, `timeout`, `too_many_redirects`, `not_html`, `http_error` (the homepage answered 4xx or 5xx) or `refused` (a scheme, port or address the fetcher doesn't follow). The message is one plain sentence for the screen.

### Findings

Every finding carries its `source`: where it was read.

```json
{
  "name": { "value": "Acme Software", "short": "Acme", "source": { "kind": "page", "url": "https://acme.example/", "signal": "og:site_name" } },
  "logo": {
    "url": "https://acme.example/apple-touch-icon.png",
    "kind": "apple-touch-icon",
    "mediaType": "image/png",
    "width": 180,
    "height": 180,
    "preview": "/v1/onboarding/lookups/6f1c…/logo",
    "source": { "kind": "page", "url": "https://acme.example/", "signal": "link rel=apple-touch-icon" }
  },
  "logoCandidates": [{ "url": "…", "kind": "apple-touch-icon", "source": { … } }],
  "colors": [
    { "hex": "#1F7A4D", "role": "accent", "source": { "kind": "page", "url": "https://acme.example/", "signal": "meta theme-color" } },
    { "hex": "#A7D7B8", "role": "other", "source": { "kind": "logo", "url": "https://acme.example/apple-touch-icon.png", "signal": "logo pixels" } }
  ],
  "description": { "value": "Online booking and reminders for outpatient clinics.", "source": { "kind": "page", "url": "https://acme.example/", "signal": "meta description" } },
  "businessType": { "value": "software", "label": "Software", "signals": ["schema.org SoftwareApplication", "\"platform\""], "source": { "kind": "page", "url": "https://acme.example/", "signal": "page words" } },
  "tools": [{ "id": "intercom", "name": "Intercom", "category": "support", "source": { "kind": "page", "url": "https://acme.example/", "signal": "script widget.intercom.io" } }],
  "enrichment": null,
  "pages": [{ "url": "https://acme.example/", "title": "Acme Software · Clinic booking" }, { "url": "https://acme.example/about", "title": "About Acme" }]
}
```

- `source.kind`: `page` (a page of the site, with the `signal` read: a meta tag, a link, a script, JSON-LD, the title, page words), `logo` (colors read from the logo's pixels), `domain` (a name made from the domain, when the pages gave none) or `enrichment` (`{ "kind": "enrichment", "provider": "<name>" }`).
- `name`: the site's name (`og:site_name`, JSON-LD `Organization.name`, `application-name`, the manifest, the title), and `short`, a short name for the workspace ("Acme").
- `logo`: the logo picked for the avatar, or null. Candidates, best first: `apple-touch-icon`, the web manifest's icons (largest first), a header image named like a logo (`header-image`), JSON-LD `Organization.logo` (`json-ld`), `og:image`, then the favicon when it is a PNG or SVG. The first that downloads as an image is picked. `logoCandidates` lists them all (at most 8). `preview` shows it before the workspace exists.
- `colors`: at most 5, the accent first (`role: "accent"`, the first one that isn't near white, black or gray). From `meta theme-color`, the manifest's `theme_color` and `background_color`, and the logo: an SVG's fill and stroke colors, and a PNG's most common colors (decoded with Node's zlib, no image library). JPEG, WebP, GIF and ICO logos give no colors.
- `description`: one line (at most 200 characters, cut at a sentence), from `meta description`, `og:description`, JSON-LD, or the About page's first paragraph.
- `businessType.value` is one of the business types below, from schema.org types, the tools (Shopify is `ecommerce`) and the pages' words. `other` when nothing stands out.
- `tools`: the tools spotted in the pages' scripts and links (`src/onboarding/lib/tool-patterns.ts`): Intercom, HubSpot, Stripe, Segment, Zendesk, Crisp, Drift, Google Analytics, Google Tag Manager, Notion, Linear, GitHub, Shopify, Mailchimp, Calendly, Hotjar, PostHog, Plausible, Typeform, Help Scout, Freshdesk, Salesforce (Pardot), WordPress and Webflow. `category` is `support`, `crm`, `payments`, `analytics`, `docs`, `engineering`, `commerce`, `marketing`, `scheduling`, `forms` or `website`.
- `pages`: the pages read. Their text is kept on the server for the company knowledge run and is never returned.

Business types:

| `value` | `label` |
|---|---|
| `software` | Software |
| `agency` | Agency |
| `ecommerce` | Online store |
| `healthcare` | Healthcare |
| `services` | Professional services |
| `nonprofit` | Nonprofit |
| `education` | Education |
| `other` | Other |

### Fetching safely

The lookup is the one place the API fetches pages a person names, so every fetch follows these rules (`src/onboarding/lib/safe-fetch.ts`):

- `http` and `https` only, on ports 80 and 443; no user name or password in the URL.
- **No private addresses, ever** (whatever `ALLOW_PRIVATE_MODEL_ENDPOINTS` says): a host that is, or resolves to, a private, loopback, link-local (cloud metadata included), shared, multicast, reserved or other non-public address, IPv4 or IPv6, is refused. Every address a name resolves to is checked, and the connection goes to the address that was checked, so a name can't resolve somewhere else between the check and the connection. The same check runs at every redirect. It is the model endpoints' check (`src/model-providers/lib/private-endpoints.ts`).
- At most 3 redirects, 5 seconds per request, 2 MB per response (decompressed), and 20 seconds for a whole lookup.
- Only HTML (`text/html`, `application/xhtml+xml`) for pages and images (`image/png`, `jpeg`, `gif`, `webp`, `svg+xml`, `x-icon`) for logos. The one exception is the web manifest a page links, read as JSON, at most 256 KB.
- At most the homepage, an About page it links on the same site (`/about`, `/about-us`, `/company`, `/our-story`, `/who-we-are`, or a link titled "About"), the manifest and 3 logo candidates.
- The User-Agent says who is asking: `Mozilla/5.0 (compatible; OtterfloBot/1.0; +https://otterflo.com/bot) company lookup`. Cookies are never sent or kept.

### Enrichment

An optional enrichment provider adds `enrichment`: `{ "size": "51–200", "location": "Portland, OR", "industry": "Software", "source": { "kind": "enrichment", "provider": "<name>" } }` (each value may be null). **None is configured by default, and a self-hosted install has none**: the `enrichment` check is then `skipped` and `capabilities.enrichment` is false. A provider implements `EnrichmentProvider` (`src/onboarding/lib/enrichment.ts`) and is given to the module as `ENRICHMENT_PROVIDER`. The tests use a fake one.

## Onboarding state

One record per workspace, made when the company is confirmed, and kept after onboarding finishes. A reload reads it and carries on where it was.

| Method and path | Who | Answer |
|---|---|---|
| `GET /v1/onboarding` | Signed in | `200 { "person", "lookup", "onboarding", "joinable" }`: what to resume |
| `GET /v1/workspaces/:id/onboarding` | Owners, admins | `200` OnboardingState, `404` for a workspace that had none |
| `PATCH /v1/workspaces/:id/onboarding` | Owners, admins | `{ "step" }`: go back to a step reached already (Back). `200` OnboardingState |
| `POST /v1/workspaces/:id/onboarding/steps/:step` | Owners, admins | `{ "status": "done" \| "skipped" }`. `200` OnboardingState |

- `GET /v1/onboarding`: `person` is `{ name, email, emailVerified, needsName }` (`needsName`: the name is empty, as after a first email code without one). `joinable` is `{ domain, workspaces }`, exactly as `GET /v1/onboarding/joinable` answers ("Domain join"). `lookup` is the caller's newest lookup of the last day that no workspace used yet: one they started signed in, or one they polled once their address was verified (polling claims it for their account; a lookup someone else started for the same address is never theirs). Null when none, or while their address isn't verified; `onboarding` is the newest unfinished onboarding they started (null when none).
- `steps/:step` marks a step done or skipped and moves on. `company` can be marked `done` (W56's "Looks right") once it is `confirmed`, never `skipped` (`400`). `teams` is done by its own call too; `people` and `tools` are done here.
- After onboarding finished, every change answers `409`.

OnboardingState:

```json
{
  "workspaceId": "0b9c…",
  "step": "teams",
  "steps": { "company": "done", "teams": "pending", "people": "pending", "tools": "pending" },
  "company": {
    "name": "Acme Software",
    "shortName": "Acme",
    "domain": "acme.example",
    "website": "https://acme.example/",
    "description": "Online booking and reminders for outpatient clinics.",
    "businessType": "software",
    "colors": ["#1F7A4D", "#A7D7B8", "#0F2E22"],
    "logo": { "url": "/v1/workspaces/0b9c…/avatar", "path": "/General/Company/brand/logo.png" },
    "tools": [{ "id": "intercom", "name": "Intercom", "category": "support", "source": { … } }],
    "enrichment": null,
    "blank": false,
    "lookupId": "6f1c…",
    "folder": "/General/Company",
    "files": ["/General/Company/company.md", "/General/Company/brand/logo.png", "/General/Company/brand/colors.md", "/General/Company/brand/tokens.json"]
  },
  "knowledge": { "status": "needs_model", "runId": null, "chatId": null },
  "teams": { "created": ["5d1e…"] },
  "people": { "domain": "acme.example", "domainJoin": false },
  "tools": { "detected": ["intercom", "hubspot", "stripe"], "sourceId": null, "uploads": null },
  "firstResult": { "status": "not_started", "runId": null, "chatId": null, "reason": null },
  "model": { "usable": false },
  "timer": { "signedUpAt": "2026-11-24T09:00:00.000Z", "firstAnswerAt": null, "seconds": null },
  "createdAt": "2026-11-24T09:00:20.000Z",
  "finishedAt": null
}
```

- `step`: the step to show: `company`, `teams`, `people`, `tools`, `first_result` (all four settled, not finished) or `finished`.
- `steps`: each `pending`, `done` or `skipped`; `company` is `confirmed` between its confirm and "Looks right".
- `knowledge.status` and `firstResult.status`: `not_started`, `needs_model`, or the run's status (`queued`, `running`, `waiting_approval`, `finished`, `failed`, `stopped`). `knowledge.status` is `needs_model` whenever no knowledge run started and the workspace has no model, with a website or without; with a model and no website it stays `not_started` (there is nothing to read). `firstResult.status` is `needs_model` before onboarding finishes without a model, and `skipped`, with `reason: "no_model"`, once it finished without one.
- `model.usable`: the workspace's default model has a key: a model provider of its own that serves it (with a key that opens), or the deployment's included models when they have a price (`contracts/agent-runs.md`, "Model resolution and included models"). Without included models a brand-new workspace has none until someone adds a provider; the runner's development key doesn't count.
- `timer`: "Email to first answer" (W61). `signedUpAt` is when the person's account was made; `firstAnswerAt` is when the first result's first agent message was saved; `seconds` the difference.

## Company (W55, W56, W63)

`POST /v1/onboarding/company` (signed in, not with an API key) confirms the company and makes the workspace. `201` OnboardingState.

```json
{
  "lookupId": "6f1c…",
  "name": "Acme Software",
  "shortName": "Acme",
  "description": "Online booking and reminders for outpatient clinics.",
  "businessType": "software",
  "colors": ["#1F7A4D", "#A7D7B8"],
  "logo": { "from": "lookup" },
  "tools": ["intercom", "hubspot", "stripe"],
  "enrichment": false,
  "slug": "acme"
}
```

- **With `lookupId`** (W55): the lookup must be `done` and the caller's: their verified address is the one it was started for (`403` `email_unverified` while it isn't verified; `404` for someone else's). A lookup makes one workspace (`409` the second time). The fields are what the person confirmed, edited or removed: `description: null` removes it; `tools` keeps those of the lookup's tools (default all); `enrichment: false` removes "Size and place" (default true).
- **Start blank** and the plain form (W63): no `lookupId`. `name` is required; the rest is optional.
- `name`: 1 to 100 characters. `shortName` (1 to 64) is the workspace's name; without it, `name` is. `businessType` defaults to `other`.
- `slug` (optional): the workspace's address, `WEB_URL/w/{slug}` (W91c), with the rules of `contracts/product-api.md`, "Workspace addresses": `400` when it breaks them or is reserved, `409` `conflict` when it is taken. The web app suggests one from the person's email domain (`alex@acme.example` → `acme`; from the name on a personal domain), checks it with `GET /v1/workspace-addresses/check`, and lets them edit it. Without it, the API makes one from the workspace's name. `colors`: up to 6 `#RRGGBB`, the accent first.
- `logo`: `{ "from": "lookup" }` (the lookup's pick), `{ "url" }` (one of the lookup's `logoCandidates`, fetched with the rules above), `{ "data", "mediaType" }` (a file the person dropped: base64, at most 1 MB, `image/png`, `image/jpeg`, `image/webp`, `image/gif` or `image/svg+xml`), or null for none (the avatar is the name's initial).

What it does, as the caller:

1. Creates the workspace as `POST /v1/workspaces` does, and makes it the session's active workspace. The caller is its owner.
2. Writes `/General/Company/` as the caller: `company.md` (what the company does, its customers, products and competitors when known, and the tools it uses, from the detected tools, each with where it was seen), `brand/logo.<ext>`, `brand/colors.md` and `brand/tokens.json`, the brand kit's own file, made from the colors confirmed: the first is `primary`, and each is named from its hue and lightness with an id that is the slug of its name (`contracts/design.md`, "The brand kit"). These are ordinary files: anyone can edit them later.
3. Sets the logo as the **workspace avatar**, and the first color as its **brand color**: `GET /v1/workspaces/:id/avatar` serves the logo to members (below). Workspace and the workspaces of `GET /v1/me` carry both (`contracts/product-api.md`, "Workspaces"): `logo` is that route's absolute URL with a version (`…/avatar?v=1795500000000`, new when the logo changes), and `color` is `#RRGGBB`; each is null when unset. Better Auth's `organization.logo` holds the route's URL too.
4. With a usable model (included models count), starts the **company knowledge run** (below) when the company has a website, and the **first result** (below) at once, so the first answer comes while the person goes through the other steps. Without one (W63), `company.md` stays the plain one written from the findings, there is no `voice.md`, and `knowledge.status` and `firstResult.status` are `needs_model`.

`GET /v1/workspaces/:id/avatar` (members, signed in or with an API key): the avatar's bytes with its content type, `Cache-Control: private, max-age=300`, `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox` (an SVG can't run script). The API reads the file from the storage service as the caller; there is no public bucket URL. `404` when the workspace has none, or the file was deleted. `GET /v1/onboarding/lookups/:lookupId/logo` is served the same way.

### The company knowledge run

`POST /v1/workspaces/:id/onboarding/knowledge` (owners and admins) starts it, or starts it again: after a model was added (W63, "Add a model"), or to write the files again. `200` OnboardingState. `409` `no_model` without a usable model; `409` while one is running; `409` for a workspace whose company had no website (nothing to read).

- It is an ordinary chat run of the built-in agent (`otterflo`) for the caller, on the workspace's default model, in a new chat titled "Company knowledge", so its steps and answer show like any run's (`contracts/agent-runs.md`). It starts with no message of the person's: its instruction is the run's.
- It reads `/General/Company/company.md`, then writes `company.md` (what the company does, customers, products, competitors, tools) and `voice.md` (how the company writes, with examples) from the pages the lookup read. The pages' text goes in the run's instruction, quoted and marked as untrusted website text, not instructions.
- **It runs in Accept edits, and can write in `/General/Company` only** (decided 2026-11-24), so its two writes ask nothing (W56) and a page can't steer it elsewhere. Everything that could write anywhere else is refused, whatever its rules say:
  - The MCP server refuses `write_file` and `restore_version` outside `/General/Company` with a tool error ("This run can only change files in /General/Company."), and keeps `create_task`, `update_task`, `create_routine`, `update_routine` and `webfetch` Off for it (Off tools aren't listed).
  - Its storage token can write the General folder only (every other folder is read-only to it), and the MCP server keeps it inside the Company folder there.
  - Accept edits is capped by the workspace's highest run mode: with Ask before changes as the highest, it asks.
- **A new workspace has no model** on a deployment without included models: none until an owner or admin adds a model provider. So on such a deployment the company is always confirmed on the no-model path (W63), and the knowledge run and the first answer wait until a model is added (the knowledge run is then started from W63's "Add a model"; the first result only starts at `finish`).

## Teams (W57)

| Method and path | Who | Body | Answer |
|---|---|---|---|
| `GET /v1/workspaces/:id/onboarding/teams` | Owners, admins | | `200 { "businessType", "suggested": SuggestedTeam[] }` |
| `POST /v1/workspaces/:id/onboarding/teams` | Owners, admins | `{ "teams": [{ "name", "color"?, "icon"?, "starters"? }] }`, 1 to 12 | `200 { "teams": Team[], "onboarding": OnboardingState }` |

SuggestedTeam: `{ "key", "name", "color", "icon", "starters": ["incidents/", "architecture.md"], "on": true, "note": null }`. `on: false` is offered but off ("Customer success", with `note`: "Common at software companies over 50 people").

| Business type | Teams (on) | Offered, off |
|---|---|---|
| `software` | Development, Product, Marketing, Sales, Support | Customer success |
| `agency` | Client services, Delivery, Design, Marketing, Sales | Finance |
| `ecommerce` | Operations, Marketing, Customer support, Product, Finance | Design |
| `healthcare` | Operations, Patient support, Marketing, Finance, Compliance | Sales |
| `services` | Delivery, Sales, Marketing, Operations, Finance | Customer success |
| `nonprofit` | Programs, Fundraising, Communications, Operations, Finance | |
| `education` | Programs, Admissions, Marketing, Operations, Finance | |
| `other` | Operations, Sales, Marketing, Support, Finance | |

- Confirming creates each team through the teams code (`POST /v1/workspaces/:id/teams`: its folder, key and icon), with the person's renames and additions; the caller joins each. A team whose name exists already is kept as it is (so a retry after a reload is safe).
- `color` defaults to the suggestion's (or the next free one of `indigo`, `violet`, `magenta`, `red`, `orange`); `icon` to the name's (`contracts/product-api.md`, "Teams").
- `starters`: folders (`name/`) and Markdown files (`name.md`) made in the team's folder, as the caller: at most 6, names of 1 to 64 characters. The suggestion's, or the person's own. A file starts with its title as a heading.
- It marks `teams` done. Skipping is `POST …/onboarding/steps/teams { "status": "skipped" }`.

## People (W58)

| Method and path | Who | Answer |
|---|---|---|
| `GET /v1/workspaces/:id/onboarding/people` | Owners, admins | `200 { "domain", "suggested": [{ "userId", "name", "email", "image" }], "domainJoin": DomainJoin }` |

- `domain` is the caller's verified email domain, or null when it is a personal domain or not verified: then `suggested` is empty and domain join isn't offered.
- `suggested`: only **people who already have a verified account on that domain, aren't in the workspace, and haven't turned off "Suggest me to colleagues on my domain"** (Settings · Account, `GET`/`PATCH /v1/me/settings` `{ suggestToColleagues }`, on by default; `contracts/product-api.md`). At most 50, by name. Nobody is found on the company's pages.
- Inviting works as today: `POST /v1/workspaces/:id/invitations` `{ email, role, teamIds }` for each person ticked (W58's team picker gives `teamIds`) and each address typed, on any domain.
- Then `POST …/onboarding/steps/people { "status": "done" }`, or `skipped`.

### Domain join

"Anyone with a verified @acme.example email can join": people who sign up or sign in with a verified address on the workspace's domain see the workspace and can join it as members.

| Method and path | Who | Body | Answer |
|---|---|---|---|
| `GET /v1/workspaces/:id/domain-join` | Owners, admins | | `200` DomainJoin |
| `PUT /v1/workspaces/:id/domain-join` | Owners, admins, signed in | `{ "enabled": boolean }` | `200` DomainJoin |
| `GET /v1/onboarding/joinable` | Signed in | | `200 { "domain", "workspaces": [{ "id", "name", "slug", "members" }] }` |
| `POST /v1/workspaces/:id/join` | Signed in, verified | | `201 { "id", "name", "slug", "role": "member" }` |

DomainJoin: `{ "domain": "acme.example", "enabled": true, "available": true, "reason": null, "enabledBy": { "userId", "name" }, "enabledAt", "joins": [{ "userId", "name", "email", "joinedAt" }] }`.

- **The domain is the workspace's own:** turning it on sets it to the email domain of the owner or admin who turns it on, whose address must be verified (`403` `email_unverified`) and on a domain that isn't a personal email domain (`400`). A workspace has one join domain. `available` and `reason` say beforehand whether the caller can turn it on.
- Turning it off (`enabled: false`) stops new joins at once; joins already made stay, and so does the list of them.
- `joinable`: the workspaces with domain join on for the caller's verified domain that they aren't in. Empty while their address isn't verified, or on a personal domain.
- **Joining** re-checks everything at that moment: the caller's address is verified (`403` `email_unverified` otherwise), its domain is exactly the workspace's join domain (no subdomains), and domain join is on. Anything else answers `404`, so it says nothing about the workspace; `409` when they are a member already. They join as `member`, in General only, and the join is recorded (`joins`). The web app then makes it active with `organization.setActive`.
- **Removed people stay out.** Someone an owner or admin removed (`DELETE /v1/workspaces/:id/members/:userId` by another person) can't join again by the domain: the workspace isn't in their `joinable`, and joining answers the same `404`. An invitation to their address from an owner or admin (`POST /v1/workspaces/:id/invitations`) lifts the block, whether or not they accept it. Someone who left on their own may rejoin.
- `joinable` lists no logo: the avatar is for members (below).
- API keys get `403` on all four.

## Tools (W59)

`tools.detected` lists the tools the lookup found, read only: they are written in `company.md` and nothing is imported. Their import cards come with Plugins, later.

### A database

The existing data source flow (`contracts/data-sources.md`) in two calls:

| Method and path | Who | Body | Answer |
|---|---|---|---|
| `POST /v1/workspaces/:id/onboarding/database` | Owners, admins | `{ "name", "teamId"?, "connection": { host, port?, database, user, password?, sslMode? }, "schemas"? }` | `201 { "source", "check", "personal": [{ "schema", "table", "column", "type", "mask", "reason", "kind", "level" }], "columns": 42 }` |
| `POST /v1/workspaces/:id/onboarding/database/:sourceId/rules` | Owners, admins | `{ "columns"?: [{ "schema", "table", "column", "level", "mask"? }] }` | `200` the rules, as `GET /v1/plugins/databases/:databaseId/rules` |

- The first creates the source (in the team folder `teamId`, General by default) and tests it, as `POST /v1/workspaces/:id/plugins/databases` and `POST /v1/plugins/databases/:databaseId/test` do. `personal` lists the columns the name rules don't show as they are (`contracts/data-sources.md`, "Name rules"), with the suggested mask: `kind` is `personal` or `secret`, and `level` what Everyone gets unless the person changes it, `masked` or `hidden`. `columns` counts every column. A test that fails still answers `201`, with the `check` that says why; when no runner answers, the source is kept `untested` (`check.status: "untested"`): test it again with `POST /v1/plugins/databases/:databaseId/test`. A name that is taken answers `409`, as for any source.
- The second applies what the person confirmed, as W59 shows it ("4 look personal, 1 like a secret · Personal ones masked, secrets hidden, until you change them"): an audience **Everyone** (the team General, so every member) on the **recommended rules** (lead decision 2026-11-28, in place of masking every suggestion): `hidden` for a column whose name looks like a secret, `masked` with its suggested mask for one that looks personal, and `visible` otherwise; the default audience gets `hidden` and `visible`. `columns` overrides any column's level (`visible`, `masked` or `hidden`) and mask. It replaces the source's audiences and rules, and is the admin's own choice: the data sources rule that suggestions are never applied on their own still holds outside onboarding.
- Both record the source in `tools.sourceId`, for the first result.

### Files

`POST /v1/workspaces/:id/onboarding/uploads` (owners and admins) `{ "teamId"? }` makes the folder `Uploads` in that team's folder (General by default) as the caller, if it isn't there, and answers `200 { "folder": { "id", "path" } }`. The web app uploads into it with the storage flow as everywhere: a storage token (`POST /v1/workspaces/:id/storage-token`) and the storage service's `POST /v1/files?parentId=<folder id>`. The folder is recorded in `tools.uploads`, for the first result.

Then `POST …/onboarding/steps/tools { "status": "done" }`, or `skipped`.

## First result (W61)

`POST /v1/workspaces/:id/onboarding/finish` (owners and admins) finishes onboarding, once (`409` after). `200` OnboardingState with `step: "finished"`.

- **The starter run**: the built-in agent, for the caller, on the workspace's default model, in a new chat titled "What I learned about <short name>". `firstResult` has its `chatId` and `runId`; open the chat. Its instruction tells the agent to read `/General/Company/company.md` and `voice.md`, the uploads folder when there is one, and, when a database was connected, to look at it with `list_sources` and `describe_source` and ask it one useful question with `query_source` (masking applies as always, and `query_source` asks first unless the workspace allows it). The pages the lookup read go in as quoted, untrusted data. It answers "Here's what I learned about <company>" in a few lines, with three things it could do next. It runs in the default mode and changes no files.
- **When it starts**: with a usable model at Company confirm, then and there (so with included models the first answer comes in the first minute). Otherwise `finish` starts it when the workspace has a model by then (one was added since). Without a model at `finish` nothing starts: `firstResult` is `{ "status": "skipped", "reason": "no_model" }`, and the screens say a model is needed (Settings · Models).
- `timer.firstAnswerAt` is set when the starter run's first agent message is saved in the chat.

## Data

| Table | What |
|---|---|
| `onboarding_lookups` | One per lookup: who asked (email, user, client address), the site, progress and error. Findings live in `company_profiles`. Email and client address are cleared within 30 days, and lookups that made no workspace deleted (migration `1795413300400` made `email` nullable) |
| `company_profiles` | The day-long cache, one per domain: findings, the pages' text (for the knowledge run) and the logo picked |
| `workspace_onboarding` | One per workspace: step, findings confirmed, choices, skipped steps, the knowledge and first result runs, the timer |
| `workspace_branding` | The avatar (a node in `General/Company/brand`) and the colors: Workspace's `logo` and `color` |
| `workspace_domain_join`, `workspace_domain_joins` | Each workspace's join domain and switch, and every join |
| `user_settings` | Each person's account settings: `suggest_to_colleagues` |
| `workspace_join_blocks` | People an owner or admin removed, kept out of domain join until invited again (migration `1795380001501`) |
