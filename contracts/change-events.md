# Change events

Every committed change in the storage service becomes exactly one event. Events are numbered per workspace, in commit order, with no gaps.

## Shape

```json
{
  "seq": 1042,
  "workspaceId": "0b9c6c1e-…",
  "nodeId": "4f0e2a77-…",
  "rootId": "6f1c3d20-…",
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
    "name": "Priya Shah",
    "agent": { "id": "claude-code", "name": "Claude Code" }
  },
  "at": "2026-11-21T12:00:00.000Z"
}
```

| Field | Notes |
|---|---|
| `seq` | Per-workspace sequence number, from 1 |
| `kind` | `create`, `update`, `rename`, `move`, `delete` or `restore` |
| `nodeKind` | `folder` or `file` |
| `parentId` | `null` for share roots |
| `path` | The node's path after the change |
| `version` | The file's version after the change; `null` for folders |
| `size`, `mediaType` | The file's size in bytes and media type after the change; `null` for folders. Clients update the tree without fetching it again |
| `by.agent` | `null` when the person acted directly |

## Cursors

A cursor is the last `seq` a client has seen, as a string. `GET /v1/tree` without `since` returns the full tree plus the current cursor. With `since`, it returns the nodes changed after that cursor plus the ids removed.

## Delivery

1. **Journal.** The table `storage.changes` is the source of truth.
2. **Live feed.** WebSocket `GET /v1/feed?since=<cursor>&access_token=<token>` on the storage service.
   - It first sends every event after `since`, then new events as they commit.
   - Events in roots the token can't `list` are skipped.
   - Messages: `{ "type": "event", "event": { … } }`, and `{ "type": "ping" }` every 25 seconds.
   - When the token expires the server closes with code `4401`. The client reconnects with a fresh token and its last cursor.
   - When the server can no longer replay from the client's cursor (for example after the journal is trimmed), it closes with code `4410`. The client reloads the full tree with `GET /v1/tree` and reconnects with the new cursor.
   - Instances fan events out to each other with Postgres `LISTEN`/`NOTIFY` (channel `otterflo_changes`).
3. **Product API.** Each event is also added to the Redis Stream `otterflo:changes` (`XADD … * event <json>`). The API reads it with the consumer group `api` for the audit log, search and notifications, and with the group `api-tasks` for the task index (`contracts/tasks-api.md`).
