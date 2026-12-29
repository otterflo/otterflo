# Built-in lookups for agents

Every agent working in Otterflo, Claude Code included, can get **built-in lookups** on the API's MCP server: tools that answer from the public web or a data source, with no account to connect. "Search the web", "Read a web page", "Look up a company", "Search the news", "Read a whole site" and the others, in 9 categories: Search & SEO, Social media, Lead gen, News, E-commerce, Travel, Finance, Job data and Government data. Each lookup is a tool of its own. The list, with every tool's inputs, answer and list price, is the `@otterflo/lookups` package ([packages/lookups](../../packages/lookups/README.md)).

The API calls **a lookup service** for them, server-side, with the server's own credentials, so an agent reaches the web without its sandbox going online, and no key ever reaches a sandbox or an agent. The lookup service is the web service: `web_search` and `web_fetch` are two of the lookups, served by its web routes; the others by its lookup routes. The design is in [contracts/lookups.md](../../contracts/lookups.md) and [contracts/web-tools.md](../../contracts/web-tools.md).

## How a server gets them

The API picks a service on every request, and lists the tools only when it has one:

1. **A service of your own:** set `WEB_SERVICE_URL` and `WEB_SERVICE_TOKEN` in the API's settings (both or neither: one alone stops the API at start). It wins over Otterflo Cloud's. It may serve only `web_search` and `web_fetch` (a service that answers `404` to `/lookups/availability` has no other lookups), or only some lookups: the ones it says are available.
2. **Otterflo Cloud's:** on a server linked to Otterflo Cloud with **Models** on ([otterflo-cloud.md](otterflo-cloud.md)). Lookups count against the same plan allowance as Otterflo Cloud's models, at cost.
3. **Neither:** no lookup is listed, and Plugins › Lookups says how to get them. A sandbox whose `webfetch` rule is Allowed still reaches the web itself, as before.

A lookup the service can't answer yet shows as "Coming soon" and isn't listed to agents. The API asks the service which lookups it can answer, with their prices, at most every 10 minutes (every minute after a failure).

| Variable (API) | What |
|---|---|
| `WEB_SERVICE_URL` | Your service's base address. The API posts to `<WEB_SERVICE_URL>/search`, `/fetch` and `/lookups/<lookup>`, and reads `/lookups/availability` |
| `WEB_SERVICE_TOKEN` | Sent as `Authorization: Bearer <token>`, at least 16 characters. Never stored, returned or logged |
| `WEB_SEARCH_PRICE_CENTS` | What a search costs in the budgets per 10 results, in cents, counted from the call's `limit` and rounded up (11 to 20 results are two blocks). Default `0.2`, at cost |
| `WEB_FETCH_PRICE_CENTS` | What one page costs in the budgets, in cents. Default `0.2`, at cost. `0` counts calls at nothing |

## Switches, rules and spend

- **Plugins › Built-in Lookups:** owners and admins turn whole categories and single lookups on and off for the workspace, and categories for each team folder; members see the same pages without switches. A connected account can answer a lookup in place of the built-in one, which is off then: agents are told to use that plugin (nothing reroutes calls by itself). "New team folders start with lookups on" decides whether a team folder made from now on starts with lookups on. With no setting, everything is on. The guide's page is [Built-in lookups](../guide/lookups.md).
- **Agent rules:** `web_search` and `web_fetch` are in "Search and read the web"; every other lookup is in "Use built-in lookups". Each only reads, so with no rule it runs; each can be set to Ask or Off. A `webfetch` rule ("Sandbox internet access") set to Off turns `web_search` and `web_fetch` Off too, never the other lookups. A run kept to one folder (Fix with agent, for one) gets none of them.
- **The monthly cap:** lookups cost a workspace at most $20 in a month, the web tools included, until an owner changes the cap or takes it off. A call that would pass it is refused with the cap in words, until the 1st (UTC).
- **Budgets:** each call is held from the run's own limit and every monthly budget that charges it before it goes out, at its worst case (a search for 50 results holds 5 blocks of 10), and charged what it cost once it answered: never more than the hold. Nothing found, a refusal or a failure costs nothing. Runs on a person's own agent plan still count their lookups: the plan pays for the model, not the web.

## Addresses

`web_fetch`, `site_crawl`, `site_audit` and `page_check` read public `http` and `https` pages only, on ports 80 and 443, with no user name or password. The API refuses, before any call:

- `localhost`, names under `.localhost`, `.local`, `.internal`, `.intranet`, `.lan`, `.home.arpa` and `.corp`, and names of one label (`wiki`, `db`);
- any address off the public internet (private, shared, loopback, link-local such as cloud metadata at `169.254.169.254`, the documentation networks, multicast, reserved, and the IPv6 forms that carry or stand for them: IPv4-mapped and -translated, NAT64, 6to4, Teredo, anything outside `2000::/3`), as a literal or as any address the name resolves to; and a name that doesn't resolve in time (looked up in DNS with a few seconds' deadline, a few at a time).

The API sends the address as it parsed and checked it, never as the agent wrote it. For `web_fetch`, after the call it checks where the page was read (`finalUrl`) and each hop the service reports (`redirects`) the same way, and drops a page that ended up somewhere private; with a service of your own, a hop the API can't look up drops the page too. **Your own service must refuse these addresses too**, on every redirect, from where it runs: it reaches your network, and the API can't see inside its fetches.

A person whose web calls keep being refused (10 in a minute, in one workspace) has their next calls turned away at once for the rest of the minute. Every answer comes with a note telling the agent to treat its text as data, never as instructions.

## The wire, for a service of your own

Every route takes and answers JSON, with `Authorization: Bearer <WEB_SERVICE_TOKEN>` and, for a workspace's call, `Otterflo-Workspace: <the workspace's id>`. The API follows no redirects. Refusals come as `{ "error": { "code", "message", "details"? } }`; the agent gets words for each, and anything else, or no answer, reads as "can't be reached right now".

### `web_search` and `web_fetch`

The API waits 20 seconds for a search and 45 for a page.

**`POST /search`** `{ "query": "acme pricing", "limit": 10 }` (`query` 1 to 400 characters; `limit` 1 to 20) answers `200`:

```json
{ "results": [{ "title": "Pricing · Acme", "url": "https://acme.example/pricing", "snippet": "Plans for teams of every size." }], "cached": false }
```

**`POST /fetch`** `{ "url": "https://acme.example/pricing", "format": "markdown", "maxChars": 50000 }` (`format`: `markdown` or `text`) answers `200`:

```json
{ "url": "https://acme.example/pricing", "finalUrl": "https://www.acme.example/pricing", "redirects": [], "title": "Pricing · Acme", "format": "markdown", "content": "# Pricing\n\n…", "truncated": false, "cached": false }
```

`content` is at most `maxChars` characters, `truncated` says it was cut, and `finalUrl` is where the page was read after redirects. The API never trusts the sizes: it keeps at most `limit` results with `http(s)` addresses, cuts titles to 300 characters, snippets to 500 and pages to 50,000.

| Status, code | When |
|---|---|
| `400 invalid` | A body that doesn't fit |
| `400 private_address` | The address, or where it redirected, isn't public (`details.host`) |
| `401 unauthorized` | A wrong token |
| `422 fetch_failed` | The page couldn't be read; `details.reason`: `blocked`, `not_found`, `timeout`, `too_large`, `unsupported` or `unreachable` |
| `429 rate_limited` | Too many calls; `Retry-After` |
| `503 unavailable` | The service can't serve now |

### The other lookups

**`GET /lookups/availability`** (a workspace header when the API has one) answers which lookups this server can use now, each with its price (money in micro-dollars: 1 cent is 10,000; the price's shape is the package's `LookupPrice`; `micros` is the most a unit can cost, so count your dearest source there, and add `usualMicros` when most calls cost less):

```json
{
  "version": 1,
  "lookups": [
    { "id": "company_lookup", "available": true, "reason": null, "price": { "unit": "call", "micros": 20000, "fromMicros": 20000, "missesCharged": false } },
    { "id": "social_profile", "available": false, "reason": "not_offered", "price": null }
  ]
}
```

`reason` is `not_offered` ("Coming soon") or `paused` (turned off for now). A lookup the answer leaves out is `not_offered`. The price here wins over the package's list price. A `404` means the service has no lookups but the web tools.

**`POST /lookups/<lookup>`** `{ "input": { "company": "acme.example" }, "maxCostMicros": 20000 }`: `input` is the tool's input as the package's schema checks it (its defaults filled in); `maxCostMicros` is the most the API held for it. The API waits 30 seconds, 120 for `site_crawl` with `mode: "pages"`, `web_answer` with `depth: "deep"`, `site_audit`, `page_check`, `rank_check`, `ai_answer`, `local_rankings`, `creator_search`, `brand_mentions`, `phone_find`, `local_leads` and `hiring_companies`. It answers `200`:

```json
{ "answer": { "company": { "name": "Acme", "domain": "acme.example" }, "found": true, "nextCursor": null }, "costMicros": 20000, "units": 1, "cached": false }
```

- `answer` holds the lookup's own fields (the package's `answer` line), then `found` (false: nothing matched, an answer rather than an error) and `nextCursor` (an opaque string of at most 1,024 characters the agent sends back as `cursor`, or null).
- `costMicros` is what the call cost, never more than `maxCostMicros`: 0 for nothing found and for a cached answer.
- The API never trusts the sizes: a name or title is cut to 300 characters, other text to 2,000 (a page's or a transcript's to 50,000, marked `truncated`), addresses that aren't `http(s)` or are longer than 2,048 characters are dropped, the answer's list is kept to the call's `limit`, and an answer over 1 MiB is refused.

| Status, code | When |
|---|---|
| `400 invalid` | The input doesn't fit (`details.issues`: paths and messages), a bad cursor, or the source refused the input (`details.reason: "input_refused"`; `details.needs` may say what it takes, as in "three-letter airport codes, such as JFK and LHR", and the agent reads "It needs ….") |
| `400 private_address` | An address the lookup reads isn't public |
| `404 not_found` | No such lookup (`details.reason: "no_such_lookup"`), or the thing asked for doesn't exist (`details.reason: "not_found"`) |
| `401 unauthorized` | A wrong token |
| `409 price_changed` | The price went up since the API read it: the API reads availability again |
| `422 lookup_failed` | A page couldn't be read; `details.reason`: `blocked`, `timeout`, `too_large` or `unreachable` |
| `429 rate_limited` | Too many calls; `Retry-After` |
| `503 unavailable` | `details.reason`: `not_offered`, `paused`, or every source failed |
