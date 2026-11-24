# Search

**Status: built (2026-11-23).** People and their agents find files, tasks and chats in a workspace, each person seeing only what they may open. Agents also get `search` and `grep_files` over MCP. The web app's search screens are designed in Paper first.

The product API builds the index (`docs/architecture.md`, "Who owns what"). The storage service owns the bytes, so `grep_files` runs there (`contracts/storage-api.yaml`, `POST /v1/grep`).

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
- Punctuation inside a word ties its pieces in order: `plan.md`, `MKT-12`, `priya@example.com`. So do `"quoted phrases"`: the words next to each other, in that order. A quote left open runs to the end.
- Case doesn't matter. There is no stemming and there are no stop words (the `simple` configuration), so it works the same in every language that puts spaces between words. Text without spaces (Chinese, Japanese) matches from the start of each run.
- At most 12 words; a word is cut to 64 characters. Everything else (operators, `-`, `*`, `|`) is punctuation.

## Who sees what

Worked out for each person every time they search, from their access now, the way they would open each thing. **It fails closed:** anything the API can't place is left out.

| Kind | A person finds it when |
|---|---|
| File | They can read its team folder (share root): owners and admins every folder, members General and their teams' folders, as storage tokens grant |
| Task | The same, for the task file's team folder. A comment counts for the team folder its task's ID is bound to (`contracts/tasks-api.md`, "Index"), and only while a task file there holds that ID |
| Chat | They created it, or it is shared with them (`contracts/chat-sharing.md`). Its title, and each message they would see in it |

- **Hidden parts never match.** A message hidden from the reader (an agent's message whose run used a folder they can't open, or looked at a data source more openly than they may see it now: `contracts/chat-sharing.md`, "Data sources") is left out before anything is ranked or counted. One with no data sources on record (saved before they were recorded, by a run that used a source tool) matches only for the person it was written for. Agents' messages saved before chats could be shared, with no folders on record, match only for owners and admins and for the person they were written for. Attachments are not indexed.
- **Snippets, ranking and order** come from what the reader sees: the best visible part of each thing. A chat whose only hit is in a hidden message is not a result.
- **No hidden counts.** Search never says how many results were left out, overall or per chat: a count of hidden hits would tell the reader that something they can't open contains the word they typed. There is no total either.
- A file moved into a folder the reader can't open stops matching once its change event is applied (milliseconds behind storage).

## MCP tools

Added to the tools in `contracts/product-api.md` and `contracts/tasks-api.md`. Both only read, so they run without asking unless a rule says otherwise (rule keys `search` and `grep_files`, in the settings page's "Read files and tasks" group).

| Tool | Input | Result |
|---|---|---|
| `search` | `{ query, kind?: ["file" \| "task" \| "chat"], team?, limit?: 1–50 (default 20), cursor? }` | `{ results, nextCursor }`. Each result has `kind`, `title`, `path`, `taskId`, `chatId`, `messageId`, `team` (the team's name), `status`, `matchedIn`, `snippet` (plain text) and `updatedAt`, leaving out the empty ones |
| `grep_files` | `{ pattern, path?: "/" , ignoreCase?: false, maxMatches?: 1–200 (default 50) }` | `{ matches: [{ path, line, column, text }], filesSearched, filesSkipped, truncated, stoppedBy }`, from the storage service's `POST /v1/grep` |

- They act as the run's person, or the key's owner, with the same filtering as REST. `team` is a team's name, key or id, as in the task tools.
- **Task runs** reach their task's team folder only: files and tasks there, and no chats. Naming another team is a tool error.
- **Chat runs** find what their person finds, except chats: only the run's own chat, as its person reads it. An agent could otherwise copy another chat's text into this one, where its readers would see it: hidden parts follow folders, not chats.
- An API key's MCP client finds everything its owner finds.
- `grep_files` takes a regular expression in the Rust `regex` syntax (linear time: no backtracking, so no look-around or backreferences). `path` is a folder, a file, or `/` for every team folder the person can read. It searches one line at a time; `line` counts from 1, `column` is the character the match starts at, from 1. `text` is the line, cut to 400 characters around the match. One match per line.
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

- **File content** is read for files of at most 1 MiB that look like text: valid UTF-8 with no NUL in the first 8 KiB, and not an image (SVG is text), audio, video, font, PDF or archive by media type. Other files are found by name and path only.
- **Parts.** Text is cut into parts of at most 16,384 characters, at whitespace where it can be, never inside a character. Each part carries its thing's name or title and path, so every word must match within one part. At most 1 MiB of text per thing.
- **Clean text.** NUL is removed, lone surrogates become U+FFFD, text is NFC-normalised, and words are runs of letters, digits and marks, as in "Queries".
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
