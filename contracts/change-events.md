# Change events

Every committed change in the storage service becomes exactly one event. Events are numbered per workspace, in commit order, with no gaps.

## Shape

```json
{
  "seq": 1042,
  "workspaceId": "0b9c6c1e-…",
  "nodeId": "4f0e2a77-…",
  "rootId": "6f1c3d20-…",
  "fromRootId": null,
  "parentId": "6f1c3d20-…",
  "kind": "update",
  "nodeKind": "file",
  "name": "plan.md",
  "path": "/Marketing/plan.md",
  "version": 3,
  "size": 2048,
  "mediaType": "text/markdown",
  "by": {
    "userId": "u_8d2…",
    "name": "Alex Morgan",
    "agent": { "id": "claude-code", "name": "Claude Code" },
    "runId": null,
    "device": "Alex's Mac"
  },
  "at": "2026-11-21T12:00:00.000Z"
}
```

| Field | Notes |
|---|---|
| `seq` | Per-workspace sequence number, from 1 |
| `kind` | `create`, `update`, `rename`, `move`, `delete` or `restore` |
| `nodeKind` | `folder` or `file` |
| `rootId` | The node's share root after the change |
| `fromRootId` | On a `move` into another share root: the root the node left. Always present: `null` on every other event, moves within one root included |
| `parentId` | `null` for share roots. Also `null`, with `name` and `path`, in a `move` the feed sends to a token that can `list` `fromRootId` but not `rootId` (see "Moves between share roots") |
| `name`, `path` | The node's name and path after the change; `null` only in that case |
| `version` | The file's version after the change; `null` for folders |
| `size`, `mediaType` | The file's size in bytes and media type after the change; `null` for folders. Clients update the tree without fetching it again |
| `by.agent` | `null` when the person acted directly |
| `by.runId` | The agent run that made the change: the `run` claim of the storage token it was made with (`contracts/access-token.md`, "Agent runs"), and never anything a client sent. Always present: `null` when no run made it, for a change made with a token minted before runs were recorded, and for changes from before then. Set only with `by.agent` |
| `by.device` | The device the change was made on, such as "Alex's Mac": the `dev` claim of the storage token it was made with (`contracts/access-token.md`), which the product API sets only for the desktop app (`contracts/desktop.md`, "Agent and device labels"), and never anything a client sent. Always present: `null` when no device was named, for a change made with a token minted before devices were recorded, and for changes from before then. Set with or without `by.agent`: "Claude Code on Alex's Mac", or "Alex Morgan on Alex's Mac" |

## Moves between share roots

A node moves into another share root only with a move ticket (`contracts/access-token.md`, "Move tickets"). Everything in it moves with it, deleted files and folders included, so who may see a deleted file's history follows the folder it was in. That is still one `move` event, for the moved node only: `rootId` is the root it joined, `fromRootId` the root it left.

- The feed sends it to tokens that can `list` either root. A token that can `list` the root the node left but not the one it joined gets it without where the node went: `parentId`, `name` and `path` are `null`; `nodeId`, `rootId`, `fromRootId` and the other fields stay. The journal and the Redis Stream keep the whole event.
- A `move` whose `rootId` the client can't `list` means the node and everything in it left the client's view: remove them.
- A `move` into view from a root the client couldn't `list` brings nodes the client hasn't seen (everything in the node). Read `GET /v1/tree?since=<cursor>` with the cursor from before the event to load them.
- `GET /v1/tree?since=` lists the nodes that moved out of view in `removed`.
- Consumers that keep state per root (search, the task index) apply the move to everything in the node.

## Cursors

A cursor is the last `seq` a client has seen, as a string. `GET /v1/tree` without `since` returns the full tree plus the current cursor. With `since`, it returns the nodes changed after that cursor plus the ids removed (deleted, or moved into a root the token can't `list`).

## Delivery

1. **Journal.** The table `storage.changes` is the source of truth. Its column `run_id` (nullable) holds `by.runId`; rows from before the column have it null. `by.device` is kept in the row's `author` (jsonb) with the rest of `by`, as on versions and nodes; rows from before it read as `null`.
2. **Live feed.** WebSocket `GET /v1/feed?since=<cursor>` on the storage service.
   - The access token never goes in the URL, which proxies log. A browser can't set headers on a WebSocket, so the client offers the token as a second subprotocol: `new WebSocket(url, ["otterflo.feed", "bearer.<token>"])`, which sends `Sec-WebSocket-Protocol: otterflo.feed, bearer.<token>`. The server answers with `otterflo.feed` only.
   - Deprecated: `access_token=<token>` in the query string still works for one more release, and the server logs a warning each time.
   - It first sends every event after `since`, then new events as they commit.
   - Events are skipped unless the token can `list` their `rootId` or their `fromRootId`. Seen only through `fromRootId`, a `move` comes without where the node went (see "Moves between share roots").
   - Events carry `by.runId` and `by.device` like the journal and the stream, replayed or live.
   - Messages: `{ "type": "event", "event": { … } }`, and `{ "type": "ping" }` every 25 seconds.
   - When the token expires the server closes with code `4401`. The client reconnects with a fresh token and its last cursor.
   - When the server can no longer replay from the client's cursor (for example after the journal is trimmed), it closes with code `4410`. The client reloads the full tree with `GET /v1/tree` and reconnects with the new cursor.
   - Instances fan events out to each other with Postgres `LISTEN`/`NOTIFY` (channel `otterflo_changes`). The notice is sent after the change commits, outside its transaction, so changes in different workspaces don't queue for Postgres's notify lock. A notice that never arrives only costs time: the event is in the journal, and feeds read it there at the workspace's next notice.
3. **Product API.** Each event is also added to the Redis Stream `otterflo:changes` (`XADD … * event <json>`), `by.runId` and `by.device` included. The API reads it with the consumer group `api` for the audit log and notifications, with the group `api-tasks` for the task index (`contracts/tasks-api.md`), with the group `api-search` for search (`contracts/search.md`), with the group `api-routines` for routines' event triggers (`contracts/routines.md`, "Event"), and with the group `api-workspace-map` to keep workspace maps current (`contracts/workspace-map.md`).
   - `api-routines` is made at the stream's end (`$`), not its start, so a routine never fires for changes from before its group existed (after Redis lost its data, say). Task changes reach routines from the task index instead, not from this group.
   - `api-workspace-map` is made at the stream's end too: a map built later reads the tree as it is then.
   - The storage service trims the stream every 5 minutes (`XTRIM … MINID`). It keeps every entry a consumer group still needs: the oldest entry any group has read but not acknowledged, or hasn't read yet, and everything after it. An unacknowledged entry is never trimmed.
   - With no consumer group on the stream nothing is trimmed, because groups are created to read it from the start.
   - A group created later sees only what is left, and a group that stops reading holds the whole stream back. Remove a group nobody reads any more (`XGROUP DESTROY`). The storage service logs a warning when more than 100,000 entries are kept for a group that is behind.
