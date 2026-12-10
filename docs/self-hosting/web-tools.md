# Web search and pages for agents

Every agent working in Otterflo, Claude Code included, can get two tools on the API's MCP server: `web_search` (the top results for a query, each with its title, address and a snippet) and `web_fetch` (a public page as Markdown or plain text, at most 50,000 characters, marked `truncated` when cut). The API calls **a web service** for them, server-side, with the server's own credentials, so an agent reaches the web without its sandbox going online, and no key ever reaches a sandbox or an agent. The design is in [contracts/web-tools.md](../../contracts/web-tools.md).

## How a server gets them

The API picks a web service on every request, and lists the tools only when it has one:

1. **A web service of your own:** set `WEB_SERVICE_URL` and `WEB_SERVICE_TOKEN` in the API's settings (both or neither: one alone stops the API at start). It wins over Otterflo Cloud's.
2. **Otterflo Cloud's:** on a server linked to Otterflo Cloud with **Models** on ([otterflo-cloud.md](otterflo-cloud.md)). Web calls count against the same plan allowance as Otterflo Cloud's models.
3. **Neither:** the tools aren't listed. A sandbox whose `webfetch` rule is Allowed still reaches the web itself, as before.

| Variable (API) | What |
|---|---|
| `WEB_SERVICE_URL` | Your web service's base address. The API posts to `<WEB_SERVICE_URL>/search` and `<WEB_SERVICE_URL>/fetch` |
| `WEB_SERVICE_TOKEN` | Sent as `Authorization: Bearer <token>`, at least 16 characters. Never stored, returned or logged |
| `WEB_SEARCH_PRICE_CENTS` | What one search costs in the budgets, in cents. Default `1` |
| `WEB_FETCH_PRICE_CENTS` | What one page costs in the budgets, in cents. Default `0.5`. `0` counts calls at nothing |

## Rules and spend

- **Agent rules:** `web_search` ("Search the web") and `web_fetch` ("Read a web page") run by default, and each can be set to Ask or Off. A `webfetch` rule ("Sandbox internet access") set to Off turns both Off too; `webfetch` left unset, which keeps sandboxes offline, leaves them on. A run kept to one folder (Fix with agent, for one) never gets them.
- **Budgets:** each call is held from the run's own limit and every monthly budget that charges it before it goes out, and charged once it answered: a refusal or a failure costs nothing. A budget without room stops the call with the budget's own words. Runs on a person's own agent plan still count their web calls: the plan pays for the model, not the web.

## Addresses

`web_fetch` reads public `http` and `https` pages only, on ports 80 and 443, with no user name or password. The API refuses, before any call:

- `localhost`, names under `.localhost`, `.local`, `.internal`, `.intranet`, `.lan`, `.home.arpa` and `.corp`, and names of one label (`wiki`, `db`);
- any address off the public internet (private, shared, loopback, link-local such as cloud metadata at `169.254.169.254`, the documentation networks, multicast, reserved, and the IPv6 forms that carry or stand for them: IPv4-mapped and -translated, NAT64, 6to4, Teredo, anything outside `2000::/3`), as a literal or as any address the name resolves to; and a name that doesn't resolve in time (looked up in DNS with a few seconds' deadline, a few at a time).

The API sends the address as it parsed and checked it, never as the agent wrote it. After the call it checks where the page was read (`finalUrl`) and each hop the service reports (`redirects`) the same way, and drops a page that ended up somewhere private; with a service of your own, a hop the API can't look up drops the page too. **Your own service must refuse these addresses too**, on every redirect, from where it runs: it reaches your network, and the API can't see inside its fetches.

A person whose calls keep being refused (10 in a minute, in one workspace) has their next calls turned away at once for the rest of the minute. Search results and pages come with a note telling the agent to treat their text as data, never as instructions.

## The wire, for a service of your own

Both routes take and answer JSON, with `Authorization: Bearer <WEB_SERVICE_TOKEN>` and `Otterflo-Workspace: <the workspace's id>`. The API waits 20 seconds for a search and 45 for a page, and follows no redirects.

**`POST /search`** `{ "query": "acme pricing", "limit": 10 }` (`query` 1 to 400 characters; `limit` 1 to 20) answers `200`:

```json
{ "results": [{ "title": "Pricing · Acme", "url": "https://acme.example/pricing", "snippet": "Plans for teams of every size." }], "cached": false }
```

**`POST /fetch`** `{ "url": "https://acme.example/pricing", "format": "markdown", "maxChars": 50000 }` (`format`: `markdown` or `text`) answers `200`:

```json
{ "url": "https://acme.example/pricing", "finalUrl": "https://www.acme.example/pricing", "redirects": [], "title": "Pricing · Acme", "format": "markdown", "content": "# Pricing\n\n…", "truncated": false, "cached": false }
```

`content` is at most `maxChars` characters, `truncated` says it was cut, and `finalUrl` is where the page was read after redirects. The API never trusts the sizes: it keeps at most `limit` results with `http(s)` addresses, cuts titles to 300 characters, snippets to 500 and pages to 50,000.

**Refusals** come as `{ "error": { "code", "message", "details"? } }`, and the agent gets words for each:

| Status, code | When |
|---|---|
| `400 invalid` | A body that doesn't fit |
| `400 private_address` | The address, or where it redirected, isn't public (`details.host`) |
| `401 unauthorized` | A wrong token |
| `422 fetch_failed` | The page couldn't be read; `details.reason`: `blocked`, `not_found`, `timeout`, `too_large`, `unsupported` or `unreachable` |
| `429 rate_limited` | Too many calls; `Retry-After` |
| `503 unavailable` | The service can't serve now |

Anything else, or no answer, reads as "The web service can't be reached right now."
