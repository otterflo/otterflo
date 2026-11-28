# Chat sharing

**Status: built (2026-11-23).** The web app builds W07 (Share a chat) and W28 to W36 (hidden parts, members and access, someone else's run, view only, renaming, no access) against this contract, and W46 for "Requesting access" (asking from the no-access screen, the Inbox item that approves or denies, the denial in the asker's Inbox). Data sources in shared chats ("Hidden parts", "Data sources") are built in the API and the web app (2026-11-23). Chats, messages and runs are in `contracts/product-api.md` and `contracts/agent-runs.md`.

A chat starts private to the person who created it. They can share it with other members of the workspace, either to view or to reply. Anything in the chat that came from a place a member can't open stays hidden from that member.

## Who can do what

| Who | Read the chat, its messages and its runs | Post messages | Manage members, rename |
|---|---|---|---|
| The chat's creator | Yes | Yes | Yes |
| A member with `reply` | Yes, with hidden parts | Yes | No (`403`) |
| A member with `view` | Yes, with hidden parts | No (`403`) | No (`403`) |
| Owners and admins who aren't members | As today: runs without their content (`contentHidden`), and they can stop them. The chat itself: as other members (`403` with `details.creator`) | No | No |
| Other members of the workspace | No. Every chat endpoint answers `403` with `details: { creator: { userId, name } }`, so the web app can say whom to ask. Nothing else about the chat, including its title | No | No |
| People outside the workspace | `404` | No | No |

- Only members of the chat's workspace can be added.
- **Renaming** is the creator's alone: `PATCH /v1/chats/:chatId` from a member answers `403` ("Only the chat's creator can rename it.").
- A run started by a message acts for **whoever sent that message**: their access to files and tools, their rules, their budget. Its approvals go to them, and only they answer them. Everyone who reads the chat can see the run; the person it acts for, the chat's creator, and owners and admins can stop it (`403` for other members).
- When someone leaves the workspace, or is removed from it, their chat memberships go with them (the rows hang on their workspace membership). A chat they created stays, with its members.
- The `403` body: `{ "error": { "code": "forbidden", "message": "Alex Morgan hasn't shared this chat with you. Ask them to share it.", "details": { "creator": { "userId", "name" }, "askFrom": "creator", "canRequestAccess": true, "request": null } } }`. `askFrom`, `canRequestAccess` and `request` are in "Requesting access", below. When the creator has left the workspace, the message says so and to ask an owner or admin ("Alex Morgan started this chat and has left the workspace. Ask an owner or admin for access.").
- A member with `view` who posts gets `403` with the same `details`, for reply access.

## Endpoints

| Method and path | Body | Who | Returns |
|---|---|---|---|
| `GET /v1/chats/:chatId/members` | | Anyone who can read the chat | `{ creator: Person, members: ChatMember[] }` |
| `PUT /v1/chats/:chatId/members` | `{ people: [{ userId, access: "view" \| "reply" }] }` (at most 100) | Creator | `200` with the same shape as GET. Adds people or changes their access; people not listed are left as they are. `400` when someone isn't in the workspace (the message and `details.userIds` list them), is listed twice, or is the creator |
| `DELETE /v1/chats/:chatId/members/:userId` | | Creator, or the member themselves (leaving) | `204`, also when they weren't a member. `400` for the creator, who can't leave. `403` for a member taking someone else off |
| `POST /v1/chats/:chatId/share-check` | `{ userIds: string[] }` (1 to 100) | Creator | `{ people: [{ userId, hidden: [{ rootId, name, items }], dataSources: [{ sourceId, name, items }] }] }`, one entry per distinct id. `400` when someone isn't in the workspace |
| `PATCH /v1/chats/:chatId` | `{ title: string \| null }` (1 to 200 characters; `null` clears it) | Creator | `200` Chat. The chat keeps its place in the list: renaming doesn't move `updatedAt` |

- `Person`: `{ userId, name, image }`.
- `ChatMember`: `{ userId, name, image, access, addedBy: { userId, name } | null, addedAt }`. `addedBy` is null once the person who added them is deleted. Members come in the order they were added; people added together, by name.
- **Share-check** lists, for each person, the places that the chat has used and they can't open: each folder (share root), with the number of items that will be hidden from them: attachments in it, steps that used it, and agents' messages (posts included) whose run used it before them (an item that used two such folders counts in each). `dataSources` does the same for the data sources the chat's agents looked at more openly than the person may see them ("Data sources", below): steps and agents' messages, by source, by name. Empty `hidden` and `dataSources` mean they will see everything. It is advice for the sharer. Sharing doesn't depend on it, because hiding happens when a member reads the chat.
- **Chat list.** `GET /v1/workspaces/:id/chats` also returns chats shared with the caller. Each chat (there, in `GET /v1/chats/:chatId` and in `PATCH`) has `access` (`"owner"`, `"reply"` or `"view"`, for the caller) and `memberCount` (not counting the creator).
- **Attachments** must be files or folders the sender can open now (`400` otherwise; `503` `storage_unavailable` while the storage service is down). The API records the share root each one is in, for hiding.

## Requesting access

A member of the workspace who gets the `403` can ask for access, and a member with `view` can ask for `reply`. The request goes to the Inbox of whoever answers for the chat.

**Who answers.** The chat's creator, while they are a member of the workspace. Once they have left it, its owners and admins. Nobody answers their own request: an owner or admin who asks for a chat whose creator has left needs another owner or admin. Answering, asking and withdrawing need a signed-in person: an API key gets `403`.

| Method and path | Body | Who | Returns |
|---|---|---|---|
| `POST /v1/chats/:chatId/access-requests` | `{ access: "view" \| "reply", note? }` | A member of the workspace without that access | `201` AccessRequest. `400` when they have it already (the creator; a member with `reply`; `view` asking for `view`), or when nobody can answer. `409` `conflict` while they have a request open on this chat, with `details.request`. `429` `rate_limited` with `Retry-After` (limits below). `404` outside the workspace |
| `POST /v1/chats/:chatId/access-requests/:requestId/approve` | `{ access?: "view" \| "reply" }` | Whoever answers | `200` AccessRequest, `status: "approved"`. Shares the chat with the requester as `PUT …/members` does, at `access`: the requested access by default, or lower. Higher than requested answers `400`. It never lowers access they have already (shared with `reply` meanwhile stays `reply`). `409` once the request isn't open |
| `POST /v1/chats/:chatId/access-requests/:requestId/deny` | `{ note? }` | Whoever answers | `200` AccessRequest, `status: "denied"`. The requester gets an `access_denied` item in their Inbox. `409` once the request isn't open |
| `DELETE /v1/chats/:chatId/access-requests/:requestId` | | The requester | `204` (also when withdrawn already). `409` once it was answered or expired |

- Someone in the workspace who may not answer (or withdraw) gets `403`; outside the workspace, `404`. A request id that isn't on this chat answers `404`.
- `AccessRequest`: `{ id, chatId, requester: Person, access, note, status, createdAt, expiresAt, answeredBy: { userId, name } | null, answeredAt, grantedAccess, answerNote }`. `status` is `open`, `approved`, `denied`, `withdrawn` or `expired`. `grantedAccess` is what an approval gave (`view` or `reply`), else null. `answerNote` is the note sent with a denial, else null. `answeredBy` is null once that person is deleted.
- **One open request per person per chat.** A second one answers `409` with the open one in `details.request`; withdraw it first to ask for other access.
- **Notes** (`note` on a request or a denial) are optional, trimmed, at most 280 characters, and may hold no control characters: none of U+0000–U+001F (newlines and tabs included), U+007F–U+009F, the line and paragraph separators U+2028 and U+2029, or the bidirectional controls U+202A–U+202E and U+2066–U+2069 (`400`). An empty note is stored as null.
- **Requests expire after 7 days**, as invitations do. An expired request can't be answered or withdrawn (`409`), and its person may ask again.
- **Rate limits.** A person makes at most 10 requests an hour, across every chat, and at most 3 a day for one chat, withdrawn and answered ones included. Over either, `429` `rate_limited` with `Retry-After` in seconds.
- **Sharing settles a request.** When the creator shares the chat (`PUT …/members`) with someone at the access they asked for, or more, their open request becomes `approved`, answered by the creator, with the requested access as `grantedAccess`.
- **People who leave.** A request goes with its requester's membership of the workspace, as chat members do. One waiting on a creator who leaves moves to the owners and admins at once: who answers is worked out each time.
- Approving adds an ordinary member, so hidden parts work for them as for anyone the chat is shared with. An owner or admin who approves for a creator who left gets no access to the chat themselves.

### What the `403` tells the requester

`details` on the `403` from any chat endpoint (and on a `view` member's `403` when posting):

| Field | Notes |
|---|---|
| `creator` | `{ userId, name }`: who started the chat |
| `askFrom` | `creator`, or `admins` once the creator has left the workspace |
| `canRequestAccess` | `true` when the caller can make a request now: signed in (not an API key), without an open request on this chat, and someone other than them can answer. The rate limits aren't checked here: a request over them answers `429` |
| `request` | The caller's open request on this chat (AccessRequest), or null. Withdrawn, answered and expired ones aren't shown |

### In the Inbox

`GET /v1/workspaces/:id/inbox/access-requests` (`contracts/product-api.md`, "Inbox") lists two kinds of item for the caller:

- `access_request`: an open request they answer for (Needs you), or one they answered (handled). For an owner or admin answering because the creator left, the chat's `title` is null: they can't read the chat.
- `access_denied`: a request of theirs that was denied, until they mark it done.

## Hidden parts

These are worked out for each reader every time they read, so access changes apply at once (an open event stream reads the reader's access again every 15 seconds). "Can't open" means the reader can't read that share root today: owners and admins open every root, members General and their teams' roots. Connections (for example "prod database") will join the same rule when they exist. Data sources have a rule of their own, by audience ("Data sources", below), with the same effect on what follows. The run's own person is a reader like any other.

| Part | Hidden from a reader when | What they see instead |
|---|---|---|
| An attachment | They can't open its folder | `{ hidden: true, name: "<folder>" }` without the node id. An attachment saved before sharing existed has no folder on record: only its author sees it; others get `{ hidden: true, name: null }` |
| A step (a tool call) | It read or wrote in a folder they can't open, or looked at a data source more openly than they may see it now | `step.started`: `{ stepId, hidden: true, source: "<folder>" }` when a folder hides it, else `{ stepId, hidden: true, dataSource: "<data source>" }`; `step.finished`: the same with `status`. A step whose place couldn't be told (below, "It fails closed") is `{ stepId, hidden: true, unplaced: true }` instead: it counts as every folder only to fail closed, so it names no folder or data source it may never have touched. Exactly one of `source`, `dataSource` and `unplaced`. No tool, title, input, summary or answer |
| An agent's message | Its run used a folder they can't open, or looked at a data source more openly than they may see it now, before that message | In `GET …/messages`: `content: ""`, `hidden: true`, `sources: ["<folder>", …]`, `dataSources: ["<data source>", …]`. In events: `{ hidden: true, sources, dataSources }` (with `messageId` on `message.completed`). Both lists are always there on a hidden part; either may be empty, never both |
| An approval card | Its run used a folder they can't open, or looked at a data source more openly than they may see it now, before it, its own call included | `approval.requested` with `{ approval: { id, runId, requestedFor, createdAt, status, expiresAt, run, …, hidden: true, sources, dataSources } }`: no `tool`, `title`, `details` or `input`. `approval.resolved` is never hidden: it is the person's answer |
| The run's summary and error | The run used a folder they can't open, or looked at a data source more openly than they may see it now | `summary` and `error` are null (in `GET /v1/runs/:runId`, and in `run.finished` and `run.failed`, which also gain `hidden: true, sources, dataSources`) |
| Changed files and conflicts | The path is in a folder they can't open, or in no folder of today's teams | Left out of `changedFiles` and `conflicts` |
| A person's message | Never. Its attachments follow the attachment rule | |
| An agent's post (a run with `posts`) | Its run used a folder they can't open before it, or it attaches a file or folder in one | In `GET …/messages`: `content: ""`, `hidden: true`, `sources`, as an agent's message. In events: `post.created` with `{ messageId, source, hidden: true, sources, dataSources }` |

- To do this, the API records the share roots each step and approval card of a chat run used, when it stores the event (`run_roots`), and on each agent's message the roots its run had used before it. The runner sends each step's arguments in `step.started` `input` (`contracts/agent-runs.md`, "Events"); the API reads where the call works from them and never stores or forwards them.
- **It fails closed.** A step counts as using every folder its person can open when its tool isn't one the API knows, when it has no `input`, when the input lacks the location its tool needs (or names a folder, team or task that matches none), and for a search or a listing of "/". An approval card whose input was cut (`inputTruncated`) counts the same way. A path with "." or ".." in it matches no folder. Partial input never narrows the roots.
  - Except for a search, a listing of "/" and a call that names no place (it works from the top), such a step is **unplaced**: where it works couldn't be told, so it may have touched none of those folders. The API records it on the step's event (`unplaced`, its own, never sent as it is), and a reader it is hidden from gets `unplaced: true` in place of a folder's or a data source's name ("A step Otterflo couldn't place"). The same goes for a coding agent's step that counts as every folder (below), a source tool's step whose source can't be told ("Data sources"), and a step whose place the API failed to work out. What comes after it is hidden as after any step that used those folders, naming them.
- **Design and comment tools** (`contracts/design.md`) use the folder of the design or file their `path` names, and `design_add_asset` the folder of the file its `from` names too. Without `path`, or with a `path` (or `from`) outside a team folder, the step counts as every folder. `reply_comment` and `resolve_comment` name a comment, not a path, and `design_bind_data` queries a data source, so they count as every folder.
- **Coding agents.** Their calls to Otterflo's tools (`tool.server` `otterflo`) follow the Otterflo tools' rules. Their own tools (`tool.server` `sandbox`):
  - File tools (`read`, `edit`, `write`, `patch`, `glob`, `grep`, and the names Claude Code and OpenCode give them, such as `Read`, `MultiEdit`, `NotebookEdit`, `LS`, in any case) use the folders of every path they name: each of `locations` (from ACP), `path`, `filePath`, `file_path`, `filepath`, `notebook_path`, and any other path argument present (`paths`, `files`, `dir`, `directory`, `cwd`, a move's `source`, `destination` or `to`, …). Each must be a workspace path, from `/`, in a team folder. A file tool with no path, or with any path that isn't one (relative, left as the sandbox saw it, outside the run's folder), counts as every folder.
  - The shell, web fetch and search, skills and anything else count as every folder, whatever they name: the run's token is in the sandbox, so a command can read other folders through the MCP server.
  - The runner sends `input` for them, with sandbox paths under its working folder as workspace paths in the run's folder.
- Task runs record nothing from their steps: everyone who sees a task run reaches its task's team. Their workspace view's folders are recorded (below).
- Events and messages stored before sharing was built have no roots on record and count as every folder their person can open now.
- **Data sources.** An agent that called `query_source` or `describe_source` saw each column of the source at its person's audience's level then (`contracts/data-sources.md`, "Audiences"): visible, masked with the column's mask, or not at all. Another reader may see those columns masked or not at all. So the API records the levels each look saw, and such a step, and what chat sharing hides after a folder (the run's later messages, approval cards, the summary and the error), is hidden from a reader unless the reader's own levels on that source now are at least as open on every column the look saw:
  - visible covers anything; a mask covers the same mask, and anything covers the full mask; a column the reader doesn't see (no rule, hidden, or gone from the catalog) covers nothing. Two different partial masks (`email` and `name`, say) don't cover each other.
  - Being in the same audience isn't enough. Tightening an audience later hides the look from that audience's readers, the person it ran for included; loosening one may show it.

  It is worked out at every read, so a change of teams or of the rules applies at once, either way. A source deleted since is "a deleted data source", and what looked at it is hidden from everyone. `list_sources` reads no data: it follows the folder rule alone.
  - **Level sets.** The levels a look saw are the audience's levels as the runner is sent them (visible and masked columns of the tables the introspection knows; anything left out was hidden), kept in `source_level_sets` under an id made from the source, the audience and the levels (equal looks share one). A key names a look as `<sourceId>:<audienceId>:<levelsId>` (`default` for the default audience). A key or record without its levels is hidden from everyone.
  - **Recorded at the step.** For an Otterflo `query_source` or `describe_source` step or approval card, the API reads `source` from its input (the source's id, or its name in any case) among the sources its person can query, and records the source, the person's audience on it then and that audience's levels then (`run_roots.sources`). The step's folder is the source's folder alone. When the input names no source they can query (no input, `inputTruncated`, no `source`, a name that matches none), the step counts as every folder its person can open and every source they can query, each as their audience and levels then.
  - **Recorded at the call.** The MCP server records the audience and the levels each of a run's calls runs with, before it runs (`run_source_calls`; a call fails if that can't be saved): for `query_source`, the very levels sent to the runner, after any connection test the query runs first; for `describe_source`, the levels it describes. The person's teams, or the rules, can change between the step and the call (a query waits for its approval). A step counts both records, and a reader must cover each: the stricter of the two decides. A step whose source couldn't be told counts every call of its run.
  - Agents' messages record the uses their run had before them (`chat_messages.source_uses`), from both. Steps and messages stored before this was built have none on record: a source tool's step, or a message whose run had one, counts as every source its person can query now, as their audience now.
  - Search (`contracts/search.md`) finds an agent's message only when the reader may see each of its uses; one with none on record, only by its own person.
  - **Answers** (added 2026-11-24). A `query_source` or `describe_source` step's `step.finished` carries what the call returned (`answer`: rows or columns, masked for the run's person, capped at 200 rows and 256 KB; `contracts/agent-runs.md`, "Database answers"). A reader who may see the step gets it as it is, the same masked rows the person got, provided they also cover the levels that call ran with (`answerUse`, the call's record) and nothing the run used before it is hidden from them (its SQL is the agent's own words, as a message is). Anyone else gets the step's hidden marker on `step.finished` (naming the first folder, else data source, that hides it), with no rows, column names or SQL, in events as in every replay. Answers are stored with the run's events, are never in `GET /v1/runs/:runId` or in messages, and are never searched. Task runs keep none.
- Live events follow the same rule for each reader. A hidden step's `step.*` events arrive redacted, and once a run has a hidden step, its later `message.delta`, `message.completed`, approval cards and its end arrive hidden. Reading from `?since=` remembers what came before.
- **Posts and the session** (`contracts/agent-runs.md`, "Posts and the session"). In a run with `posts`, the conversation holds people's messages and agents' posts, and the run's events are its session, which every reader of the chat may open with the parts above hidden. A post's folders are recorded as it is saved: every folder its run used before it (each step the runner sent before the call), and the folders of its attachments. A post's attachments in `GET …/messages` and in `post.created` follow the attachment rule too.
- **The workspace map** (added 2026-11-27, `contracts/workspace-map.md`, "The run context"). A chat run's context carries a map of folders: all its person can open in a chat only they read, or, in a chat already shared, only the folders every current reader can open. The folders the map shows count as used from the run's start, as a step that touched them: the API records them when the runner reads the context, in `run_roots` as a step at seq `0` named `workspace-map`, and copies them onto the run's stored `run.started` (never sent on). So everything after the start (every message, post, approval card, the summary and the error) is hidden from a reader who can't open one of them, naming the folder, and a reader added to the chat later sees the answers only if they can open every folder the map showed. The `workspace_map` tool still counts as using what it returns (every folder its person can open without a path, the path's team folder with one).
- **The workspace view** (added 2026-11-27, `contracts/workspace-view.md`, "Reporting reads"). A coding agent's run with the view (`WORKSPACE_VIEW=fuse`) can read its person's tree from its sandbox without a step saying where. So the view reports the folders it touched, and the runner sends them in `view.roots` within about 2 seconds, and before the run's last event. The API records them in `run_roots` as a step named `workspace-view` at that event's `seq`, so what comes after (messages, posts, approval cards, the summary and the error) is hidden from a reader who can't open one of them, naming the folder, as after a step that touched it. A run in a chat already shared when it started reads only the folders every reader then could open (`contracts/access-token.md`, "Run tokens"), so nothing is hidden from them needlessly; a reader added later sees the answers only if they can open what the view touched. Paths under the view's `/workspace` are workspace paths, so a coding agent's file tools name their folders in chat runs too. Task runs record the view's folders as well, though nothing hides on them yet.
- **The agent sees what the person it acts for sees.** `GET /internal/runs/:runId/context` builds `history` from the chat as that person reads it, so agents' messages hidden from them are left out. Without this, a member could ask the agent to repeat what was hidden from them.

## Later

- Presence ("3 here") and live member lists need a realtime channel. The header shows the member list until then.
- An Inbox item telling the requester their request was approved (the chat appears in their list today).
- Sharing with a whole team.
