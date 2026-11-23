# Chat sharing

**Status: built (2026-11-23).** The web app builds W07 (Share a chat) against this contract. Chats, messages and runs are in `contracts/product-api.md` and `contracts/agent-runs.md`.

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
- The `403` body: `{ "error": { "code": "forbidden", "message": "Priya Shah hasn't shared this chat with you. Ask them to share it.", "details": { "creator": { "userId", "name" } } } }`.

## Endpoints

| Method and path | Body | Who | Returns |
|---|---|---|---|
| `GET /v1/chats/:chatId/members` | | Anyone who can read the chat | `{ creator: Person, members: ChatMember[] }` |
| `PUT /v1/chats/:chatId/members` | `{ people: [{ userId, access: "view" \| "reply" }] }` (at most 100) | Creator | `200` with the same shape as GET. Adds people or changes their access; people not listed are left as they are. `400` when someone isn't in the workspace (the message and `details.userIds` list them), is listed twice, or is the creator |
| `DELETE /v1/chats/:chatId/members/:userId` | | Creator, or the member themselves (leaving) | `204`, also when they weren't a member. `400` for the creator, who can't leave. `403` for a member taking someone else off |
| `POST /v1/chats/:chatId/share-check` | `{ userIds: string[] }` (1 to 100) | Creator | `{ people: [{ userId, hidden: [{ rootId, name, items }] }] }`, one entry per distinct id. `400` when someone isn't in the workspace |
| `PATCH /v1/chats/:chatId` | `{ title: string \| null }` (1 to 200 characters; `null` clears it) | Creator | `200` Chat. The chat keeps its place in the list: renaming doesn't move `updatedAt` |

- `Person`: `{ userId, name, image }`.
- `ChatMember`: `{ userId, name, image, access, addedBy: { userId, name } | null, addedAt }`. `addedBy` is null once the person who added them is deleted. Members come in the order they were added; people added together, by name.
- **Share-check** lists, for each person, the places that the chat has used and they can't open: each folder (share root), with the number of items that will be hidden from them: attachments in it, steps that used it, and agents' messages whose run used it before them (an item that used two such folders counts in each). An empty `hidden` means they will see everything. It is advice for the sharer. Sharing doesn't depend on it, because hiding happens when a member reads the chat.
- **Chat list.** `GET /v1/workspaces/:id/chats` also returns chats shared with the caller. Each chat (there, in `GET /v1/chats/:chatId` and in `PATCH`) has `access` (`"owner"`, `"reply"` or `"view"`, for the caller) and `memberCount` (not counting the creator).
- **Attachments** must be files or folders the sender can open now (`400` otherwise; `503` `storage_unavailable` while the storage service is down). The API records the share root each one is in, for hiding.

## Hidden parts

These are worked out for each reader every time they read, so access changes apply at once (an open event stream reads the reader's access again every 15 seconds). "Can't open" means the reader can't read that share root today: owners and admins open every root, members General and their teams' roots. Connections (for example "prod database") will join the same rule when they exist. The run's own person is a reader like any other.

| Part | Hidden from a reader when | What they see instead |
|---|---|---|
| An attachment | They can't open its folder | `{ hidden: true, name: "<folder>" }` without the node id. An attachment saved before sharing existed has no folder on record: only its author sees it; others get `{ hidden: true, name: null }` |
| A step (a tool call) | It read or wrote in a folder they can't open | `step.started`: `{ stepId, hidden: true, source: "<folder>" }`; `step.finished`: `{ stepId, status, hidden: true, source }`. No tool, title, input or summary |
| An agent's message | Its run used a folder they can't open before that message | In `GET …/messages`: `content: ""`, `hidden: true`, `sources: ["<folder>", …]`. In events: `{ hidden: true, sources }` (with `messageId` on `message.completed`) |
| An approval card | Its run used a folder they can't open before it, its own call included | `approval.requested` with `{ approval: { id, runId, requestedFor, createdAt, status, expiresAt, run, …, hidden: true, sources } }`: no `tool`, `title`, `details` or `input`. `approval.resolved` is never hidden: it is the person's answer |
| The run's summary and error | The run used a folder they can't open | `summary` and `error` are null (in `GET /v1/runs/:runId`, and in `run.finished` and `run.failed`, which also gain `hidden: true, sources`) |
| Changed files and conflicts | The path is in a folder they can't open, or in no folder of today's teams | Left out of `changedFiles` and `conflicts` |
| A person's message | Never. Its attachments follow the attachment rule | |

- To do this, the API records the share roots each step and approval card of a chat run used, when it stores the event (`run_roots`), and on each agent's message the roots its run had used before it. The runner sends each step's arguments in `step.started` `input` (`contracts/agent-runs.md`, "Events"); the API reads where the call works from them and never stores or forwards them.
- **It fails closed.** A step counts as using every folder its person can open when its tool isn't one the API knows, when it has no `input`, when the input lacks the location its tool needs (or names a folder, team or task that matches none), and for a search or a listing of "/". An approval card whose input was cut (`inputTruncated`) counts the same way. A path with "." or ".." in it matches no folder. Partial input never narrows the roots.
- **Coding agents.** Their calls to Otterflo's tools (`tool.server` `otterflo`) follow the Otterflo tools' rules. Their own tools (`tool.server` `sandbox`):
  - File tools (`read`, `edit`, `write`, `patch`, `glob`, `grep`, and the names Claude Code and OpenCode give them, such as `Read`, `MultiEdit`, `NotebookEdit`, `LS`, in any case) use the folders of every path they name: each of `locations` (from ACP), `path`, `filePath`, `file_path`, `filepath`, `notebook_path`, and any other path argument present (`paths`, `files`, `dir`, `directory`, `cwd`, a move's `source`, `destination` or `to`, …). Each must be a workspace path, from `/`, in a team folder. A file tool with no path, or with any path that isn't one (relative, left as the sandbox saw it, outside the run's folder), counts as every folder.
  - The shell, web fetch and search, skills and anything else count as every folder, whatever they name: the run's token is in the sandbox, so a command can read other folders through the MCP server.
  - The runner sends `input` for them, with sandbox paths under its working folder as workspace paths in the run's folder.
- Task runs record nothing: everyone who sees a task run reaches its task's team.
- Events and messages stored before sharing was built have no roots on record and count as every folder their person can open now.
- Live events follow the same rule for each reader. A hidden step's `step.*` events arrive redacted, and once a run has a hidden step, its later `message.delta`, `message.completed`, approval cards and its end arrive hidden. Reading from `?since=` remembers what came before.
- **The agent sees what the person it acts for sees.** `GET /internal/runs/:runId/context` builds `history` from the chat as that person reads it, so agents' messages hidden from them are left out. Without this, a member could ask the agent to repeat what was hidden from them.

## Later

- Presence ("3 here") and live member lists need a realtime channel. The header shows the member list until then.
- "Request access" from the `403` screen, delivered to the creator's Inbox.
- Sharing with a whole team.
