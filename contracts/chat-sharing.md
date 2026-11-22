# Chat sharing

**Status: agreed, not built.** The web app builds W07 (Share a chat) against this contract, with Share turned off until the API serves it. Chats, messages and runs are in `contracts/product-api.md` and `contracts/agent-runs.md`.

A chat starts private to the person who created it. They can share it with other members of the workspace, either to view or to reply. Anything in the chat that came from a place a member can't open stays hidden from that member.

## Who can do what

| Who | Read the chat, its messages and its runs | Post messages | Manage members, rename |
|---|---|---|---|
| The chat's creator | Yes | Yes | Yes |
| A member with `reply` | Yes, with hidden parts | Yes | No |
| A member with `view` | Yes, with hidden parts | No (`403`) | No |
| Owners and admins who aren't members | As today: runs without their content (`contentHidden`), and they can stop them | No | No |
| Other members of the workspace | No. `GET /v1/chats/:chatId` answers `403` with `details: { creator: { userId, name } }`, so the web app can say whom to ask. Nothing else about the chat, including its title | No | No |
| People outside the workspace | `404` | No | No |

- Only members of the chat's workspace can be added.
- A run started by a message acts for **whoever sent that message**: their access to files and tools, their rules, their budget. Its approvals go to them. Members can see the run; the person it acts for, the chat's creator, and owners and admins can stop it.
- When someone leaves the workspace, their chat memberships go with them.

## Endpoints

| Method and path | Body | Who | Returns |
|---|---|---|---|
| `GET /v1/chats/:chatId/members` | | Anyone who can read the chat | `{ creator: Person, members: ChatMember[] }` |
| `PUT /v1/chats/:chatId/members` | `{ people: [{ userId, access: "view" \| "reply" }] }` | Creator | `200` with the same shape as GET. Adds people or changes their access; people not listed are left as they are. `400` when someone isn't in the workspace |
| `DELETE /v1/chats/:chatId/members/:userId` | | Creator, or the member themselves (leaving) | `204` |
| `POST /v1/chats/:chatId/share-check` | `{ userIds: string[] }` | Creator | `{ people: [{ userId, hidden: [{ rootId, name, items }] }] }` |

- `Person`: `{ userId, name, image }`.
- `ChatMember`: `{ userId, name, image, access, addedBy: { userId, name }, addedAt }`.
- **Share-check** lists, for each person, the places that the chat has used and they can't open: each folder (share root), with the number of items that will be hidden from them. An empty `hidden` means they will see everything. It is advice for the sharer. Sharing doesn't depend on it, because hiding happens when a member reads the chat.
- **Chat list.** `GET /v1/workspaces/:id/chats` also returns chats shared with the caller. Each chat gains `access` (`"owner"`, `"reply"` or `"view"`, for the caller) and `memberCount` (not counting the creator).

## Hidden parts

These are worked out for each reader every time they read, so access changes apply at once. "Can't open" means the reader can't read that share root today. Connections (for example "prod database") will join the same rule when they exist.

| Part | Hidden from a reader when | What they see instead |
|---|---|---|
| An attachment | They can't open its folder | `{ hidden: true, name: "<folder>" }` without the node id |
| A step (a tool call) | It read or wrote in a folder they can't open | `{ stepId, hidden: true, source: "<folder>" }`; no title, input or summary |
| An agent's message | Its run made a hidden step before that message | `{ hidden: true, sources: ["<folder>", …] }` in place of `content` |
| A person's message | Never. Its attachments follow the attachment rule | |

- To do this, the API records the share roots each step touched. The MCP server knows them from each call's paths, and a coding agent's steps touch its run's folder.
- Live events follow the same rule for each reader. A hidden step's `step.*` events arrive redacted, and once a run has a hidden step, its later `message.delta` and `message.completed` arrive as `{ hidden: true, sources }`.
- **The agent sees what the person it acts for sees.** `GET /internal/runs/:runId/context` builds `history` from the chat as that person reads it, so hidden messages and attachments are left out. Without this, a member could ask the agent to repeat what was hidden from them.

## Later

- Presence ("3 here") and live member lists need a realtime channel. The header shows the member list until then.
- "Request access" from the `403` screen, delivered to the creator's Inbox.
- Sharing with a whole team.
