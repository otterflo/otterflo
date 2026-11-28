# Search

**Status: built (2026-11-23).** People and their agents find files, tasks and chats in a workspace, each person seeing only what they may open. Agents also get `search` and `grep_files` over MCP. The web app's search screens are designed in Paper first. `grep_files` looks its candidates up in a trigram index (2026-11-27): see "grep_files and the index".

The product API builds the index (`docs/architecture.md`, "Who owns what"). The storage service owns the bytes, so `grep_files` runs there (`contracts/storage-api.yaml`, `POST /v1/grep`), narrowed by the API's index.

## REST

`GET /v1/workspaces/:id/search?q=&kind=&team=&limit=&cursor=`

Any member of the workspace, with a session or an API key. `404` for anyone else.

| Parameter | Meaning |
|---|---|
| `q` | Required, 1 to 200 characters. See "Queries" |
| `kind` | `file`, `task` or `chat`, or several separated by commas. Default: all three |
| `team` | A team id. Only files and tasks in that team's folder; chats are left out (no chat is in a team). `404` for a team that isn't in the workspace, `403` for one the caller can't open |
| `limit` | 1 to 50, default 20 |
| `cursor` | `nextCursor` of the page before |

```json
{
  "results": [
    {
      "kind": "file",
      "title": "plan.md",
      "path": "/Marketing/plan.md",
      "nodeId": "4f0e2a77-…",
      "taskId": null,
      "chatId": null,
      "messageId": null,
      "commentId": null,
      "teamId": "6f1c3d20-…",
      "status": null,
      "matchedIn": "content",
      "snippet": [{ "text": "…the spring " }, { "text": "launch", "hit": true }, { "text": " goes out on…" }],
      "updatedAt": "2026-11-21T12:00:00.000Z"
    }
  ],
  "nextCursor": "WzAuNDIsIjIwMjYtMTEtMjFUMTI…"
}
```

- **One result per thing:** a file, a task file, or a chat. Each `kind` fills its own fields and leaves the others null:
  - `file`: `title` (its name), `path`, `nodeId`, `teamId`.
  - `task`: `title`, `path`, `nodeId`, `taskId` (`MKT-12`, or null for a file without an ID), `teamId`, `status` (from the task index, or null), and `commentId` when the best hit is in a comment.
  - `chat`: `chatId`, `title` (null: the UI shows "New chat"), and `messageId` when the best hit is in a message.
- `matchedIn` says where the best hit is: `name` or `path` (files), `title`, `description` or `comment` (tasks), `title` or `message` (chats), `content` (files).
- `snippet` is plain text cut into parts, the matching words with `hit: true`. Clients render the parts as text, never as HTML. At most about 200 characters, around the first hit; `…` marks text cut off. A hit only in a name, title or path shows that.
- **Order:** best match first (Postgres `ts_rank_cd`, names and titles weigh most, then folders, then text), then the most recently changed, then a stable key. `nextCursor` is null on the last page. A cursor is opaque; a bad one answers `400`.
- `400` for a query without a letter or digit, a bad `kind`, `limit` or `cursor`.

`POST /v1/workspaces/:id/search/reindex` (owners and admins) answers `202` `{ "status": "started" }` and rebuilds the workspace's index in the background: every file is read again, and every chat title, message and comment is written again. `403` for members.

## Queries

- **Words** are runs of letters, digits and combining marks. Each word matches the words that start with it, so results come as you type: `lau` finds "launch".
- Every word must match, in the same part of the same thing (a file's name, folder and text count together; see "Index").
- Punctuation inside a word ties its pieces in order: `plan.md`, `MKT-12`, `alex@example.com`. So do `"quoted phrases"`: the words next to each other, in that order. A quote left open runs to the end.
- Case doesn't matter. There is no stemming and there are no stop words (the `simple` configuration), so it works the same in every language that puts spaces between words. Text without spaces (Chinese, Japanese) matches from the start of each run.
- At most 12 words; a word is cut to 64 characters. Everything else (operators, `-`, `*`, `|`) is punctuation.

## Who sees what

Worked out for each person every time they search, from their access now, the way they would open each thing. **It fails closed:** anything the API can't place is left out.

| Kind | A person finds it when |
|---|---|
| File | They can read its team folder (share root): owners and admins every folder, members General and their teams' folders, as storage tokens grant |
| Task | The same, for the task file's team folder. A comment counts for the team folder its task's ID is bound to (`contracts/tasks-api.md`, "Index"), and only while a task file there holds that ID |
| Chat | They created it, or it is shared with them (`contracts/chat-sharing.md`). Its title, and each message they would see in it |

- **Hidden parts never match.** A message hidden from the reader (an agent's message whose run used a folder they can't open, looked at a data source more openly than they may see it now, or used an app account they couldn't use: `contracts/chat-sharing.md`, "Data sources" and "Plugins") is left out before anything is ranked or counted. One with no data sources on record (saved before they were recorded, by a run that used a source tool) matches only for the person it was written for. Agents' messages saved before chats could be shared, with no folders on record, match only for owners and admins and for the person they were written for. Attachments are not indexed.
- **Snippets, ranking and order** come from what the reader sees: the best visible part of each thing. A chat whose only hit is in a hidden message is not a result.
- **No hidden counts.** Search never says how many results were left out, overall or per chat: a count of hidden hits would tell the reader that something they can't open contains the word they typed. There is no total either.
- A file moved into a folder the reader can't open stops matching once its change event is applied (milliseconds behind storage).

## MCP tools

Added to the tools in `contracts/product-api.md` and `contracts/tasks-api.md`. Both only read, so they run without asking unless a rule says otherwise (rule keys `search` and `grep_files`, in the settings page's "Read files and tasks" group).

| Tool | Input | Result |
|---|---|---|
| `search` | `{ query, kind?: ["file" \| "task" \| "chat"], team?, limit?: 1–50 (default 20), cursor? }` | `{ results, nextCursor }`. Each result has `kind`, `title`, `path`, `taskId`, `chatId`, `messageId`, `team` (the team's name), `status`, `matchedIn`, `snippet` (plain text) and `updatedAt`, leaving out the empty ones |
| `grep_files` | `{ pattern, path?: "/" , ignoreCase?: false, maxMatches?: 1–200 (default 50) }` | `{ matches: [{ path, line, column, text }], filesSearched, filesSkipped, truncated, stoppedBy, index }`, from the storage service's `POST /v1/grep`. `index` says how the index was used ("grep_files and the index") |

- They act as the run's person, or the key's owner, with the same filtering as REST. `team` is a team's name, key or id, as in the task tools.
- **Task runs** reach their task's team folder only: files and tasks there, and no chats. Naming another team is a tool error.
- **Chat runs** find what their person finds, except chats: only the run's own chat, as its person reads it. An agent could otherwise copy another chat's text into this one, where its readers would see it: hidden parts follow folders, not chats.
- An API key's MCP client finds everything its owner finds.
- `grep_files` reads text files only: the words inside PDFs and Office files are found with `search` (`contracts/documents.md`, "Search").
- `grep_files` takes a regular expression in the Rust `regex` syntax (linear time: no backtracking, so no look-around or backreferences). `path` is a folder, a file, or `/` for every team folder the person can read. It searches one line at a time; `line` counts from 1, `column` is the character the match starts at, from 1. `text` is the line, cut to 400 characters around the match. One match per line. Matches come in tree order: shallowest first, then by name.
- A pattern with a literal of three letters or digits in a row (`budget`, `parseConfig`, `TODO(alex)`) finds every match in a workspace of any size (up to `maxMatches`) when at most 5,000 of the caller's files hold its literals: only those are read. One without (`.*`, `^\d+$`, `q4`) reads files one by one, up to 5,000 files, 64 MiB and 10 seconds, and says which limit stopped it in `stoppedBy`.
- In a shared chat (`contracts/chat-sharing.md`, "Hidden parts"), `search` counts as using every folder its person can open; `grep_files` as using the team folder of its `path`, and every folder for `/` or no path.

## Index

Everything is in the API's Postgres schema, in `search_documents`, with a GIN index on a `tsvector`.

| What | Indexed as | Text |
|---|---|---|
| File | `file` | Name (weight A), folder path (B), content (D) |
| Task file (a `.md` directly in a `tasks/` folder of a team folder) | `task` | ID and title (A), folder path (B), description (D). Not also as a `file` |
| Task comment | `comment` | Its task's ID (A), content (D) |
| Chat title | `chat` | Title (A) |
| Chat message, a person's or an agent's | `message` | Content (D) |

- **File content** is read for files of at most 1 MiB that look like text: valid UTF-8 with no NUL in the first 8 KiB, and not an image (SVG is text), audio, video, font, PDF or archive by media type. **Documents** (`.pdf`, `.docx`, `.xlsx`, `.pptx`, at most 25 MiB) are read for their text by the document workers, as `read_document` reads them (`contracts/documents.md`, "Search"); one that can't be read is found by its name and path only. Other files are found by name and path only.
- **Parts.** Text is cut into parts of at most 16,384 characters, at whitespace where it can be, never inside a character. Each part carries its thing's name or title and path, so every word must match within one part. At most 1 MiB of text per thing.
- **Clean text.** NUL is removed, lone surrogates become U+FFFD, text is NFC-normalized, and words are runs of letters, digits and marks, as in "Queries".
- **Kept current:**
  - **Files and task files**, from storage change events on `otterflo:changes` with the consumer group `api-search` (`contracts/change-events.md`). Each event is applied as storage has the node now, so order doesn't matter: a file that is gone is removed, and a file whose version is already indexed only takes its new name, path and folder. A renamed, moved or restored folder brings its files along; a deleted one takes the rows under its path, unless a folder is at that path again (its files stay). A file that turns from a task into a file (or back) loses its row of the other kind, never its own. A failed event is retried, and skipped after 8 failures counted in Redis (`otterflo:search-index:failures:<entry id>`, kept a day); failures while storage or Postgres is down don't count. If the stream or the group disappears, the API makes the group again.
  - **Chats:** a chat's title when it is created or renamed; a person's message when it is posted; an agent's messages when their run ends (`RunsService.onRunEnded`, at least once).
  - **Comments**, when they are added.
- **Backfill.** When the API starts, it backfills each workspace the index hasn't seen yet (or saw with an older index format), one at a time, in the background. A workspace's backfill takes a lease in `search_state`, so two API instances never run it at once, and a crashed one's lease runs out after 10 minutes. It is idempotent and safe to rerun:
  - every live file is indexed, skipping those whose version is already indexed;
  - rows for files that are no longer in the tree go, except rows written after the backfill started;
  - every chat title, message and comment is written, skipping messages and comments already indexed (they never change).
  `POST …/search/reindex` runs the same with nothing skipped. A file that can't be read is logged and keeps its rows; the others go on.
- Rows go with their workspace, chat, message or comment (foreign keys).
- The index reads files with its own token: every root, `list` and `read` only (`otterflo-search-index`).
- **Index formats.** One number, `INDEX_VERSION` (now 3), covers every change to what is indexed: 2 added documents' text (`contracts/documents.md`, "Search"), 3 adds grep's columns and watermark ("grep_files and the index"). A workspace backfilled with an older format is backfilled once when the API starts, and that one backfill makes up every format it missed: from format 1 it reads documents again, and a file row without grep's columns is read again even when its version is indexed.

## grep_files and the index

`grep_files` used to read every file under its `path`, so it gave up on a large workspace at 5,000 files. Now the index says which files may hold a match, storage reads only those, and the matches are exactly the ones reading every file would give, in the same order.

```
grep_files ─▶ API: the workspace's watermark ─▶ storage POST /v1/grep/plan: the literals a match contains
           ─▶ API: trigram index → candidate files (the person's folders only)
           ─▶ storage POST /v1/grep { candidates, since: watermark } → reads them, and every file changed since
```

### The plan

Storage works out the plan (`contracts/storage-api.yaml`, `POST /v1/grep/plan`) with regex-syntax, the parser its grep runs, so the plan and the search never disagree on what a pattern means. The plan is a condition of literals with AND and OR (`(foo|bar)baz` is `foobaz OR barbaz`; `foo\d+bar` is `foo AND bar`) that every text holding a match meets. Each place in a literal is a set of up to 4 characters, so case-insensitive patterns use Unicode's case folding, as grep does: `(?i)kit` is `[Kk\u212A][Ii][Tt]`, with the Kelvin sign. Literals are at most 256 characters.

The API uses the literals pg_trgm can take trigrams from: three places in a row of letters or digits. Any other literal counts as "anything", so the condition can only grow: the index never rules out a file that holds a match.

### What the index holds for grep

Each file and task row says how its text stands for grep (`grep_state`):

| State | When | grep reads the file |
|---|---|---|
| `exact` | The text grep reads (UTF-8, a byte order mark kept) is exactly what the rows hold: `grep_before`, then the parts, then `grep_after` | Only when its text holds the literals |
| `check` | The index holds something else: text that cleaning changes (decomposed accents, NUL after the first 8 KiB, the Kelvin sign), invalid UTF-8, a task file over the tasks index's limit, a document's extracted text, a file the index couldn't read (its backfill read failed, or its change event was given up on) | Always |
| `skip` | grep never reads it: over 1 MiB, binary by media type, or NUL in its first 8 KiB | Never |

- **Parts and their seams.** A part's `grep_before` holds the last 255 characters before it (the end of the part before), so a literal that runs across a cut between parts is inside one part's `grep_before || body || grep_after`. The first part's `grep_before` holds a byte order mark, or a task file's front matter (at most 16,384 characters); the last part's `grep_after` holds a task file's trailing space (at most 4,096). A task's rows hold its description, so the front matter is there for grep only.
- **The trigram index:** `idx_search_documents_grep`, GIN `gin_trgm_ops` over `grep_before || body || grep_after`, for `exact` rows only. Literals are looked up with `LIKE '%…%'`, and literals with sets of characters with `~` (each character written as `\uXXXX`); Postgres checks every row it returns against the text, so the index only ever narrows.
- **Candidates:** the `exact` rows whose text meets the condition, and every `check` row, in the person's readable folders: the share roots their storage token can `read` (or `path`'s root), and below `path` when it is a folder in a root. At most 5,000 files (5,000 matching parts, so a pattern in many long files gives up a little early), found in at most 2 seconds; past either, the pattern isn't selective enough to help.

### Freshness

The index follows change events, so a file saved a moment ago may not be in it yet. Each workspace has a **watermark** (`search_state.grep_seq`): the change event up to which every event has been applied.

- The consumer (`api-search`) moves it up past the events it applied, before acknowledging them. An event applied out of order (one failed and is retried) is kept in `grep_done` until the gap fills.
- A backfill sets it to its tree's cursor: at the start when there is none yet, and up to the cursor once every file is indexed.
- grep sends it to storage as `since`: storage also reads every live file in the search's roots changed after it, wherever it is now. And when a folder was renamed, moved or restored after it (`foldersMoved` in the plan), the API looks up candidates by root instead of by `path`, since the index's paths may be old; storage reads each candidate where it is now.
- An event given up on after its 8 failures: for a file, the file is marked `check` and the watermark moves on; for a folder, the watermark stays before it, and grep reads more files directly until a reindex (`POST …/search/reindex`) moves it past.

**The guarantee:** `grep_files` finds every match in every file as it was when the call started, in the files the caller can read. A change committed while the call runs may or may not be seen. Two failures of the whole index fall outside it, as they do for `search`: Redis losing change events before the index read them, and a file whose backfill read fails while it has no rows (it gets a `check` row then, so this needs the database to fail too).

### When it reads every file

`index` in the result says what happened. Everything but `used` reads files one by one in tree order, with the limits of reading every file (5,000 files, 64 MiB, 10 seconds), and `stoppedBy` says which stopped it.

| `index` | When |
|---|---|
| `used` | The index narrowed the search. Only the candidates and the files changed since the watermark were read: the 5,000-files limit doesn't apply, the bytes and time limits do |
| `no-literal` | The pattern has no literal of three letters or digits in a row |
| `too-many` | More than 5,000 files (or parts) hold its literals, or finding them took more than 2 seconds. Such a pattern usually reaches `maxMatches` soon anyway |
| `not-ready` | The workspace hasn't been backfilled with index format 3 yet, more than 5,000 files changed since the watermark, or the storage service can't plan |
| `file` | `path` is one file |

- `filesSearched` and `filesSkipped` count the files looked at, so with the index they are smaller than reading every file gives, and never count a file in a folder the caller can't read.
- **Who sees what** is as before: the candidates come from the caller's readable roots, decoded from the storage token the call uses, and storage checks every file again against the same token, leaving out without a word any it can't read. A candidate list never includes a file the caller can't read, so nothing about such a file shows in what is read, counted, or how the index was used.

### Database

- **pg_trgm** is created by the migration (`CREATE EXTENSION IF NOT EXISTS pg_trgm`). It is a trusted extension since Postgres 13, so whoever has `CREATE` on the database can add it, its owner included; nothing needs a superuser. On Amazon RDS and Aurora it is on the supported list: the master user (`rds_superuser`) or the database's owner runs the migration. Where an operator installs extensions in their own schema, that schema must be on the migration's `search_path` for `gin_trgm_ops`.
- pg_trgm's words are runs of letters and digits by the database's `LC_CTYPE`: a UTF-8 locale (as in development, `en_US.utf8`) gives trigrams to every script; under `C` only ASCII letters and digits have them, and other literals fall back to reading the whole index (slow, still exact).
- Building the trigram index on a large table locks writes to it while it builds; the migration builds it in place, as there is no production data yet. On a deployment with data, build it `CONCURRENTLY` first.
