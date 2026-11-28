# Data sources

**Status: v1 built (2026-11-23), read-only, PostgreSQL only.** The web app's screens are in `apps/web/src/features/sources` (Paper boards W37 to W40): Connect Postgres under Settings › Plugins, and the Plugins activity with each database's Tables, Masking and Access (both were "Connections" until 2026-11-28). Since 2026-11-24 a table opens as a tab in Files (W39), Masking shows a made-up sample row as each audience gets it (W38), and a chat's query and describe steps show their answers (W40). The architecture is in `docs/architecture.md`, "Databases and warehouses".

**A database is a plugin** (2026-11-28, `contracts/plugins.md`): it is listed with every other plugin in `GET /v1/workspaces/:id/plugins` (`kind: "database"`), and its routes moved under `/v1/workspaces/:id/plugins/databases` and `/v1/plugins/databases/:databaseId`, with no aliases ("Routes: old and new" there). Bodies and answers didn't change. Inside the API it is still the `sources` module, and the MCP tools keep their names.

A workspace connects a database it already has. An owner or admin decides, for each column and each audience, whether people see it as it is (**visible**), see it masked (**masked**), or don't see it at all (**hidden**). People, and the agents working for them, then query the database, and each sees only what their audience may.

The rule above everything else: **a masked or hidden value never leaves the runner unmasked.** Anything the API or the runner can't decide for sure is refused.

## The source

| Field | Notes |
|---|---|
| `id` | UUID |
| `workspaceId` | |
| `kind` | `postgres`. Other kinds come later |
| `name` | 1 to 80 characters, unique in the workspace regardless of case |
| `teamId`, `folder` | The team folder the source is mounted in: `{ teamId, name, rootId }`. See "Placement" |
| `connection` | `{ host, port, database, user, sslMode, hasPassword }`. Owners and admins only. `sslMode` is `disable`, `prefer` (the default) or `require`. The password is write-only. Null when a remote runner serves the source: its settings live on that runner only ("Remote runners") |
| `runner` | `{ id, name, status }` of the remote runner that serves it (`status` `online` or `offline`), or null for the deployment's runners |
| `schemas` | The schemas it reads, in search order. Default `["public"]`. At most 10 |
| `enforcement` | `checker` (the default) or `database`: see "Masking" |
| `status` | `untested`, `ready`, `warning`, `refused` or `unreachable` ("Connection test") |
| `statusMessage` | One plain sentence for the status, or null |
| `checkedAt` | When the connection test last ran |
| `tables` | How many tables and views the last introspection found |
| `audience` | `{ id, name }`: the caller's audience (`id` null for the default audience) |
| `createdBy` | `{ userId, name }` or null |
| `createdAt`, `updatedAt` | |

- The password is sealed like model provider keys (`apps/api/src/model-providers/lib/provider-key-crypto.ts`): AES-256-GCM, with a key derived from `BETTER_AUTH_SECRET` (HKDF, info `otterflo/source-password/v1`) and the source's id bound in as additional data. It is never returned or logged. It leaves the API only sealed for the runner ("API to runner").
- Changing `connection` or `schemas` sets `status` back to `untested`. Nothing is queried until a test passes again.

## Audiences

An audience is a set of teams, with a level for every column. Each source has an ordered list of audiences, plus the **default audience**.

- **A person's audience** is the first audience in the source's list that has one of their teams (General counts as one of everyone's teams). The list is kept **most permissive first**: the order is the owner's or admin's call, and the API doesn't rank audiences itself.
- Someone in none of those teams gets the **default audience**. It sees **visible columns only**: its level for a column is `visible` or `hidden`, never `masked`.
- Owners and admins get an audience the same way, by their teams. Managing a source doesn't let them see more through it. They can change the rules, and every change is recorded (`updatedAt`; an audit log comes later).
- For an agent run, the asker is the run's person (`startedBy`), with their teams as they are at the call.
- In a shared chat, what an agent saw as its person's audience is hidden from readers whose levels now don't cover the levels it saw (`contracts/chat-sharing.md`, "Hidden parts", "Data sources"). The MCP server records the audience and the column levels each of a run's `describe_source` and `query_source` calls runs with (for a query, the levels sent to the runner), for that.
- A new audience starts with the default audience's levels.
- Audience: `{ id, name, teamIds, dbRole }`. `name` is 1 to 60 characters, unique on the source. `dbRole` is the database role for the audience under `enforcement: "database"`, or null (its default is `otterflo_<name as a slug>`). The default audience's is the source's `defaultDbRole` (`otterflo_default`). At most 20 audiences.

## Column rules

For each column of each table, one level per audience: `visible`, `masked` or `hidden`, and a mask for masked values.

- **A column with no rule is hidden**, for every audience: new columns, and every column of a new table, stay hidden until someone sets them. Tables the introspection hasn't seen can't be queried.
- **Masks** (`mask`), chosen per column:

| `mask` | `kendall.reed@acme.example` | `+1 415 555 0142` | `4242 4242 4242 4242` | `Kendall Reed` |
|---|---|---|---|---|
| `email` | `k•••@acme.example` (first character, then the domain) | | | |
| `phone` | | `•••42` (the last two digits) | | |
| `card` | | | `•••• 4242` (the last four digits) | |
| `name` | | | | `K•••` (the first character) |
| `full` (the default) | `•••` | `•••` | `•••` | `•••` |

  A null stays null. Each mask works on the value's text, as Postgres prints it, and masking a masked value changes nothing, so the database's views and the runner's check agree ("Masking"). A value an `email` mask can't read (no `@` after the first character) becomes `•••`, as do phones and cards with too few digits.
- **Suggestions.** Columns whose name looks personal are suggested masked: email, phone, mobile, fax, name (first, last, full, given, family, surname, contact), address, street, zip, postal, card, pan, iban, ssn, tax id, national id, passport, birth date, token, secret, password, hash, salt, api key, ip. Each suggestion names a mask (`email`, `phone`, `name`, `card`, else `full`), and `hidden` for the default audience. **Suggestions are never applied on their own:** the admin applies them (the web app's "Apply suggestions" sends them as rules).

## Masking

Two layers. The first is mandatory and the second, where it is set up, sits under it.

### (b) The runner's column check (every source)

The runner parses each query with the PostgreSQL dialect (`sqlparser`) and resolves every column against the live columns of the tables it names, with the asker's levels. A query passes only when all of this holds:

- **One statement**, `SELECT` or `WITH … SELECT`, at most 20,000 characters. No `SELECT … INTO`, no `TABLE x`, no `VALUES` on its own, no data-changing `WITH`, no `WITH RECURSIVE`, no locking clause (`FOR UPDATE`, `FOR SHARE`, …), no parameters (`$1`).
- **Tables** are tables and views the source's introspection knows, in its `schemas`, plus the query's own CTEs and subqueries. No table functions (`generate_series`, `unnest`, …) in `FROM`, no `NATURAL JOIN`.
- **Hidden columns appear nowhere.** To the asker they don't exist: "Unknown column".
- **Masked columns appear only as bare column references in the outermost select list**, or passed through unchanged by subqueries, CTEs and `UNION ALL` to it. They can't be used in `WHERE`, `JOIN … ON` or `USING`, `GROUP BY`, `HAVING`, `ORDER BY` (by name or position), window clauses, functions, casts, operators, `CASE`, `DISTINCT` or `DISTINCT ON`, `UNION`, `INTERSECT` or `EXCEPT` (which compare values), or a subquery read by `IN`, `EXISTS` or a comparison. The output column is then masked with the column's mask.
- **No `*`, `t.*` or whole-row references** (`SELECT t FROM accounts t`, `to_jsonb(t)`, `row_to_json(t)`): "Name the columns you want, such as SELECT id, name FROM accounts." `count(*)` is fine.
- **Functions come from an allowlist**: aggregates (`count`, `sum`, `avg`, `min`, `max`, `string_agg`, `array_agg`, `bool_and`, `bool_or`, `stddev`, `variance`, `percentile_cont`, `percentile_disc`, `mode`), and the common string, number, date and JSON functions (`lower`, `upper`, `length`, `substr`, `left`, `right`, `trim`, `concat`, `replace`, `split_part`, `coalesce`, `nullif`, `greatest`, `least`, `round`, `abs`, `ceil`, `floor`, `date_trunc`, `date_part`, `extract`, `age`, `to_char`, `now`, `jsonb_array_length`, `jsonb_extract_path_text`, …; `apps/runner/src/sources/checker.rs` has the list). Everything else is refused, `pg_sleep`, `dblink`, `lo_*`, `pg_read_*`, `pg_ls_*`, `set_config`, `current_setting`, `query_to_xml`, `nextval`, `pg_advisory_*` and functions of the customer's own included. Window functions are fine over visible columns. Casts to `reg*` types are refused.
- **Anything the check can't resolve without doubt is refused**, with a message that says what to change: an ambiguous column ("qualify it: contacts.email"), a schema-qualified table under `enforcement: "database"`, a syntax the check doesn't support yet.

The output keeps Postgres' column names. When a column is masked in one branch of a `UNION ALL`, it is masked in all of them; two different masks become `full`.

### (a) Database roles and masked views (`enforcement: "database"`)

`GET /v1/plugins/databases/:databaseId/setup-script` generates SQL for the database's owner to run:

- a login role for the source (`otterflo_reader` unless the source's `user` names another): `LOGIN NOINHERIT`, no superuser, create or replication rights, and `default_transaction_read_only = on`. The script grants it no write rights; a login that has some from elsewhere is allowed with a warning ("Connection test");
- a role and a schema for each audience and for the default audience, named by `dbRole`. The schema holds one view per table of the source's first schema, `WITH (security_barrier)`, with visible columns as they are, masked columns through the same masks in SQL, and hidden columns left out. The audience's role gets `USAGE` on its schema and `SELECT` on its views, and nothing else;
- the login role as a member of each audience role `WITH INHERIT FALSE, SET TRUE` (Postgres 16 and later), so it reads nothing until the runner sets a role;
- a comment on each schema with the rules' fingerprint, so the connection test can tell when the views are out of date.

The runner then works as the asker's audience: `SET LOCAL ROLE <dbRole>` and `SET LOCAL search_path = <dbRole>` inside each transaction. The column check (b) still runs, against the views' columns, and masks again what it returns (the masks don't change a masked value).

- When the rules change, the views stay as they were until the script runs again. That can only fail closed: a column hidden since then is refused by the check, a column visible since then stays masked or missing.
- An audience without its role, or a role the login role can't set, fails the query: "The database roles for <audience> aren't set up. Run the setup script again."
- Under `database`, the views live in one schema per audience, so the source reads one schema: `schemas` has one entry.

## Connection test

`POST /v1/plugins/databases/:databaseId/test` (owners and admins). The runner connects and reports; the API sets `status`:

| Check | Fails as |
|---|---|
| It can connect and sign in | `unreachable`, with the reason ("The database refused the password for otterflo_reader.") |
| `transaction_read_only` is `on` inside the runner's `BEGIN READ ONLY` | `refused` |
| The role isn't a superuser and has no replication right | `refused` |
| The role can't `INSERT`, `UPDATE`, `DELETE` or `TRUNCATE` any table, directly or through its roles (`has_table_privilege`) | `warning`: "This login can write. Every query still runs read-only." |
| The role can't `CREATE` in the database or in a schema, and has no `CREATEDB` or `CREATEROLE` | `warning`, saying which |
| Under `database`: each audience role exists, the login role may set it, the role isn't a superuser and can't write, and its schema has views with the current fingerprint | `refused` when a role or schema is missing, the login role can't set it, or it is a superuser; `warning` when it can write ("The role otterflo_support can write. Every query still runs read-only.") or the views are out of date |

- `ready` and `warning` can be queried. `untested`, `refused` and `unreachable` can't (`409`).
- **A login that can write is allowed** (decided 2026-11-23). Read-only sessions are the guarantee, not the login's grants: every query runs in `BEGIN READ ONLY` on a session with `default_transaction_read_only = on`, passes the column check (one `SELECT`, functions from the allowlist only) and is rolled back. Postgres refuses a write inside a read-only transaction, and a transaction can't turn read-write once it has run a query. The test still warns, so an owner can take the rights away; the web app shows the `REVOKE` to run. A superuser or a role with the replication right stays refused: either can turn the read-only setting off.
- Each warning and problem is one sentence in `warnings` and `problems`; `message` is the first problem, else the first warning. A login that can write comes first among the warnings.
- The test also introspects the schemas: tables and views (not `pg_`-prefixed), their columns with type and nullability, primary keys and approximate row counts. The result is kept on the source and drives describe, rules and the setup script.
- A query on a source whose last test is more than an hour old runs the test again first.

## Limits

| Limit | Value |
|---|---|
| Query text | 20,000 characters |
| Rows | `maxRows` 1 to 1,000, default 100. Then `truncated: true` |
| Bytes | 1 MiB of values (their text, in UTF-8), then `truncated: true` |
| Statement timeout | 15 seconds a statement (`statement_timeout`), 20 seconds for the whole query, `lock_timeout` 2 seconds, `idle_in_transaction_session_timeout` 30 seconds |
| Waiting for the runner | 25 seconds for a query, 30 for a test |
| At once | 8 source requests in a runner, 2 connections per source |

Every query runs in `BEGIN READ ONLY`, through a cursor (`DECLARE … NO SCROLL CURSOR FOR <query>` over the extended protocol, which takes one statement only), and is rolled back.

## REST

| Method and path | Who | Body | Returns |
|---|---|---|---|
| `GET /v1/workspaces/:id/plugins/databases?teamId=` | Members | | `200` Source[]: the sources whose folder the caller can read, by name. `teamId` keeps one folder's |
| `POST /v1/workspaces/:id/plugins/databases` | Owners, admins | `{ name, kind: "postgres", teamId, connection: { host, port?, database, user, password?, sslMode? }, schemas? }`, or `runnerId` in place of `connection` | `201` Source, `untested`. `400` for both or neither |
| `GET /v1/plugins/databases/:databaseId` | Who can read its folder | | `200` Source |
| `PATCH /v1/plugins/databases/:databaseId` | Owners, admins | `{ name?, teamId?, connection?, runnerId?, schemas?, enforcement?, defaultDbRole? }`. In `connection`, a missing `password` keeps the saved one; `null` removes it. `runnerId`: a runner serves it from now on, and its connection and password here are dropped; `null` together with a whole `connection` goes back to the deployment's runners. Either sets `status` back to `untested` | `200` Source |
| `DELETE /v1/plugins/databases/:databaseId` | Owners, admins | | `204` |
| `POST /v1/plugins/databases/:databaseId/test` | Owners, admins | | `200` `{ source, check }`. `check`: `{ status, message, problems: string[], warnings: string[], serverVersion, tables }` |
| `GET /v1/plugins/databases/:databaseId/schema` | Who can read its folder | | `200` `{ audience, tables: [{ schema, name, kind, rows, columns: [{ name, type, nullable, primaryKey, access, mask }] }] }`, as the caller's audience sees it: hidden columns, and tables with none left, are left out |
| `GET /v1/plugins/databases/:databaseId/rules` | Owners, admins | | `200` `{ audiences, defaultAudience: { dbRole }, tables: [{ schema, name, kind, rows, columns: [{ name, type, default, audiences: { [audienceId]: level }, mask, suggestion }] }] }`. `rows` is the introspection's approximate count. `default` is the default audience's level; a column with no rule shows `hidden`. `suggestion` is `{ access, mask, defaultAccess, reason }` or null |
| `PUT /v1/plugins/databases/:databaseId/audiences` | Owners, admins | `{ audiences: [{ id?, name, teamIds, dbRole? }] }`, most permissive first | `200` Audience[]. Replaces the list: an audience left out is deleted, with its levels; one without `id` is new |
| `PATCH /v1/plugins/databases/:databaseId/rules` | Owners, admins | `{ columns: [{ schema, table, column, default?, audiences?: { [audienceId]: level }, mask? }] }`, at most 2,000 | `200`, the rules as `GET`. Merges: what a column entry leaves out stays |
| `GET /v1/plugins/databases/:databaseId/setup-script` | Owners, admins | | `200` `text/plain`: the SQL of (a) |
| `POST /v1/plugins/databases/:databaseId/query` | Who can read its folder | `{ sql, maxRows? }` | `200` QueryResult |

- QueryResult: `{ columns: [{ name, type, masked }], rows: unknown[][], rowCount, truncated, audience: { id, name }, elapsedMs }`. Values are JSON: numbers for integer and float columns, `true`/`false` for booleans, parsed JSON for `json` and `jsonb`, strings for everything else (numeric included, as Postgres prints it), null for null. A masked value is always a string.
- Someone who can't read the source's folder gets `404` for a source they can't see at all, and `403` for one in a folder they know but can't read (a member of the workspace asking for a source in another team's folder): "You can't open the Customer data folder, so you can't query sources in it."
- A rule for a column the introspection doesn't know, a level other than the three, `masked` for the default audience, or an audience id that isn't the source's answers `400`.

## MCP tools

| Tool | Input | Result | Rule with none set |
|---|---|---|---|
| `list_sources` | `{ team? }` | `{ sources: [{ id, name, kind, folder, status, tables, audience }] }`: the sources the asker can query | Allowed |
| `describe_source` | `{ source, table? }` | Without `table`: every table the asker can see, with its columns' names. With it: its columns with type, access (`visible`, `masked`) and mask. Plus a note on how masked columns may be used | Allowed |
| `query_source` | `{ source, sql, maxRows? }` | QueryResult, with a note when it was cut | **Ask** |

- `source` is the source's id or its name (any case). A source the asker can't query is "No source named X here. Use list_sources to see the ones you can query."
- All three are read-only (`readOnlyHint`). `query_source` still asks by default: it sends rows of the workspace's data to the agent's model provider. A workspace or a person can set it to Allowed. The tool keys are in the tool rules (`GET /v1/workspaces/:id/tool-rules`), in a group of their own: `data`, "Query data sources".
- For a run, the asker is the run's person. A **task run** reaches the sources mounted in its task's team folder only, as its file tools do; a chat run reaches the sources its person can query.
- Problems the agent can fix come back as tool errors with the same messages as REST.
- **In a chat** (2026-11-24): what a chat run's `describe_source` and `query_source` return, already masked for its person, is kept and shown with the run's step, capped at 200 rows and 256 KB, to the readers who may see it (`contracts/agent-runs.md`, "Database answers"; `contracts/chat-sharing.md`, "Data sources"). Task runs and API keys keep nothing.

## API to runner

Connectors live in the runner, and source queries never run in a sandbox: agents reach sources only through the MCP tools. The API never opens a connection to a runner, so a runner on a customer's network can serve the same requests later by dialing out.

**Server mode (now): a request and a reply over Redis.**

| Key | From → to | What |
|---|---|---|
| `otterflo:source-requests` (stream, consumer group `runner`) | API → runners | `id` (UUID) and `sealed`: the request |
| `otterflo:source-replies:<id>` (list, expires after 60 seconds) | runner → API | One entry, `sealed`: the reply. The API waits on it with `BLPOP` |

- **Sealed.** Requests and replies are sealed with AES-256-GCM under a key derived from `AGENTS_SERVICE_TOKEN` (HKDF-SHA256, salt `otterflo-sources`, info `otterflo/source-requests/v1`), as `v1.<nonce>.<ciphertext and tag>` in base64url, with `request:<id>` or `reply:<id>` as additional data, so a reply can't be swapped for another request's.
- **Why the service token, and not a token per request.** Redis is shared by every service and keeps an append-only file on disk, and a request carries the source's password and a reply carries rows. A token per request would sit in Redis beside what it protects. Sealing with the runner's existing secret keeps both out of Redis in the clear and proves each side to the other: only the API and the runners hold the token, and a reply anyone else writes doesn't open. Server runners already hold it to read run contexts, which carry model keys.
- **Request:** `{ id, op: "test" | "introspect" | "query", expiresAt, source: { id, workspaceId, kind, connection: { host, port, database, user, password, sslMode }, schemas, enforcement }, roles?, query? }`. `roles` (test, under `database`) lists the audience roles to check. `query`: `{ sql, maxRows, audience: { id, name, dbRole }, tables: [{ schema, table, columns: { <name>: { access: "visible" | "masked", mask } } }] }`, the asker's levels: a column it leaves out is hidden.
- **Reply:** `{ ok: true, result }`, or `{ ok: false, error: { code, message, sqlstate? } }` with `code` `rejected` (the column check, `400`), `query_failed` (Postgres refused it, `400` with `sqlstate`), `unreachable` (`503`), `timeout` (`400`) or `internal` (`500`).
- A runner drops a request past its `expiresAt` without running it, and a request it can't open. It never logs a request's connection, SQL or rows.
- **Postgres' errors never pass through.** They become their SQLSTATE and a sentence written for its class ("A column in the query doesn't exist (SQLSTATE 42703)."), never Postgres' message, detail or hint, which can quote values.
- Nothing new listens in the runner: sandbox networks reach the runner's container, where only the model proxy listens.
- `ALLOW_PRIVATE_SOURCES` (runner; default `true`): with `false`, the runner refuses a host that is, or resolves to, a private, loopback or link-local address, checked as it connects. Set it to `false` on a server many workspaces share, so a source can't point at the deployment's own databases.

**Remote runners (built 2026-11-24, `contracts/remote-runners.md`, "Sources on a runner").** A source with a `runnerId` is served by that runner only, which holds its settings in its own sources file; the API stores none of them.

- The request goes to that runner's channel instead of `otterflo:source-requests`: a `source` item in its work poll (`GET /v1/runner/work`, with its runner token), the same request without `connection`. The runner fills the connection in from its file, runs the same checks (b), and (a) under `enforcement: "database"`, and posts the same reply to `POST /v1/runner/source-requests/:requestId/reply`, once. The asker's levels still come from the API.
- In Redis the request and the reply stay sealed with the key above. The API instance that answers the poll opens the request to send it over HTTPS, and the one that takes the reply seals it onto `otterflo:source-replies:<id>`, where the asking instance waits as for server runners.
- While the runner is offline (no heartbeat or poll for 60 seconds), a request answers `503` at once: "The runner <name> is offline, so <source> can't be read." A runner that doesn't answer in time: "The runner <name> didn't answer for <source>. Try again shortly." A revoked runner's sources are `unreachable` until they get another runner or a connection.
- The setup script names the login role `otterflo_reader`: the source's `user` is on the runner, not here.

## Errors

`{ "error": { "code", "message", … } }` as everywhere (`contracts/product-api.md`).

| Status, code | When |
|---|---|
| `400 invalid` | A query the check refuses (`details.reason: "check"`), or one Postgres refused (`details.reason: "database"`, `details.sqlstate`). Rules, audiences or a connection that don't fit |
| `403 forbidden` | Managing a source as a member; querying one in a folder the caller can't read |
| `404 not_found` | A source that doesn't exist, or that the caller can't see at all |
| `409 conflict` | Querying a source that is `untested`, `refused` or `unreachable`: "Test the connection of <source> first." |
| `503 unavailable` | No runner answered in time ("No runner answered for <source>. Try again shortly."), the database can't be reached, `AGENTS_SERVICE_TOKEN` isn't set, or the remote runner that serves the source is offline |

## Placement

A source is mounted in one team folder (`teamId`), General included. Who can read that folder can query it; owners and admins can read every folder. Moving a source to another folder is `PATCH { teamId }`.

The tree's mount entries in the storage service are out of scope for v1: the API lists sources per folder (`GET /v1/workspaces/:id/plugins/databases?teamId=`), and the web app shows them in the tree beside the folder's files.

## Not in v1

- Writes. v1 is read-only. Proposed changes, approved by a person and applied by the runner, come later.
- MySQL, SQL Server, Supabase and the warehouses (`docs/architecture.md`).
- Hidden rows (row-level security).
- An audit log of queries and rule changes.
