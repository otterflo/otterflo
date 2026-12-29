# The conversation and the agent's session

**Status: decided (2026-11-23).** Written and approved 2026-11-23. The contracts are `contracts/agent-runs.md` ("Posts and the session"), `contracts/chat-sharing.md`, `contracts/product-api.md` and `contracts/builtin-agent.md`.

**Recommendation:** build it behind a workspace flag. Agents talk to people with a `post_message` tool; a run that never posts has its final answer posted for it; everything else is the session, opened on purpose and filtered per reader.

**The founder's answers:**

- **Build it behind a workspace flag.** Owners and admins turn it on in settings (agent settings' `agentPosts`, off by default). It applies to runs started after it is on, so one chat can hold both kinds of run.
- **The session opens in the right panel beside the chat**, so a long session never pushes the conversation down. On narrow screens it opens full screen.

**The open questions, as built** (what this document recommends, or else the more private and simpler choice; each can be changed):

1. Fallback: yes. A run's final answer becomes its post only when it posted nothing, and only when it finished (not failed or stopped).
2. Who opens a session in a shared chat: every reader of the chat, with the steps they may see (the hidden-parts rules of `contracts/chat-sharing.md`), as the table below says.
3. Approval cards in the conversation show only to the person they are for; everyone else sees "Waiting on Alex's approval". The session lists every card as its reader may see it.
4. Audience-scoped runs: not built. Shared chats start runs with the person's whole access, as today.
5. Posts appear whole, with a live status line while the run works. They don't stream.
6. API keys: no. `post_message` is for run tokens only.
7. Tasks: a task run's posts are ordinary comments on its task, by "<agent> for <person>".
8. Off by default for every workspace, new ones included.

## The idea

Today a chat shows everything a run does: streamed text, every tool step, approval cards, the summary. That is the agent's session, not a conversation. Keep them apart:

- **The conversation** is what people and agents say to each other on purpose: people's messages, and agents' **posts**. An agent posts by calling a tool, `post_message`.
- **The session** is how the agent got there: its model text, tool steps and errors. It folds into a debug view, the way you'd open the code behind a result.

Background: a growing view among people building agent platforms is that showing raw agent sessions to users is debugging UI, not product UI, and that agents should message people through explicit tool calls.

## What a person sees

**In a chat:**

- People's messages and agents' posts, nothing else in the main column. A post shows its agent, its model and who it works for ("Claude Code for Alex").
- While a run works, one live line under the last message: "Otterflo is working: reading plan.md · 4 steps". Clicking it opens the session.
- Approval cards, in the conversation, for the person the run acts for. Everyone else sees "Waiting on Alex's approval".
- Under each post, "Show steps (12)" opens its run's session.

**In a task's activity:**

- An agent's posts become comments by "<agent> for <person>".
- The run is one row, "Codex worked 6 min · 14 steps · 3 files changed"; it opens the session. What it changed stands in cards under the answer, each with an Undo.

## How it works

### The built-in agent

`apps/agent` gets `post_message` among its Otterflo MCP tools, and its prompt says: people see only what you post; post a result, a question or a decision for them. The model's own text goes to the session only. A post can attach files the run's person can open. Where the model streams tool arguments, the post streams into the chat; otherwise it appears whole.

### Coding agents that never call the tool

Claude Code, Codex and OpenCode reach the same MCP server, so they can call `post_message`, and the run's prompt tells them to. Many won't. **Proposed: when a run ends without posting anything, its final answer becomes its post**, marked "final answer": the text after its last tool step (the runner's last `message.completed`). A run that posted at least once gets no extra post. This is predictable, and never posts twice.

A run that fails or is stopped without a post gets a short system line ("Codex stopped: budget spent"), not a post.

### Several runs and models in one chat

- The conversation is shared; each run has its own session. Every post carries its run, agent and model, so a chat that used Otterflo, then Claude Code on Opus, then Codex, reads as one thread with three voices.
- The next run's `history` is the conversation (messages, posts, each earlier run's summary and changed files), not other runs' sessions. Context stays short, and one agent's half-thoughts don't steer the next.
- Posts are append-only and sessions are separate, so two agents working at once later (today it's one at a time, `409`) needs no new model.

## Shared chats and hidden parts

Today (`contracts/chat-sharing.md`, "Hidden parts") a reader who can't open a folder a run used meets six kinds of hidden part in the main view, each redacted live: attachments, steps, agents' messages and their streamed text, approval cards, the summary and error, and changed files.

With the split:

| Part | Where it is | What a reader without the folder gets |
|---|---|---|
| People's messages | Conversation | Everything (attachments per folder, as today) |
| Agents' posts | Conversation | The post, or one line: "Hidden: used Finance" |
| Approval cards | Conversation | Only the run's person sees one, so nothing to hide |
| Steps, model text, summary, error | Session, opened on purpose | Only the steps in folders they can open; the rest are left out, not redacted in place |

- The main view has two kinds of part to hide instead of six, and readers' live stream carries posts and the status line, not every delta.
- It still fails closed: a post written after its run used Finance stays hidden from people who can't open Finance.
- **Optional next step:** shared chats could start runs that work only in folders every reader can open, so posts are never hidden; the person can widen it ("Use all my access; Sam won't see the answer").

## API, events and MCP, in outline

- **MCP:** `post_message { text, attachments?: [path] }`, for run tokens only. A chat run posts to its chat; a task run posts a comment on its task. Limits: 20,000 characters, 20 posts a run. Not for API keys at first.
- **Messages:** assistant messages are posts only, with `source: "post" | "final_answer"`, `runId` and `model`. `message.completed` is no longer saved as a message.
- **Events:** `post.created` joins the run's events; `message.*` and `step.*` stay as the session (`GET /v1/runs/:runId/events`, per reader), read when someone opens a run's steps. A chat-level stream (`GET /v1/chats/:chatId/events`) would let readers follow posts across runs.
- **Context:** `history` holds posts and run summaries, built as the run's person reads the chat, as today.
- **Runner:** no change. ACP events stay the same; the API decides what becomes a post.

## Moving existing chats

- No rewrite. Existing assistant messages count as posts (`source: "legacy"`), so old chats read as now; their steps already sit in their runs' events, the session view.
- The new rule applies to runs started after a workspace's flag is on, so one chat can hold both.
- Clients of `GET …/messages` keep working: fewer assistant messages, same shape.

## Risks

- **Agents post too little or too much.** The fallback covers silence; the prompt and the cap cover chatter. Try it on real tasks first.
- **It feels slower** without streaming text. The live line and streamed posts answer that; test it with people.
- **Thin final answers** ("Done."). The run row still shows the summary and changed files.
- **Hidden posts remain possible.** The split shrinks hiding; only audience-scoped runs remove it.
- **Prompt injection.** A file can tell an agent to post something misleading, as today; posts stay labeled "<agent> for <person>" and link to their steps.

## Open questions for the founder

1. Is "final answer becomes the post only when the run posted nothing" the right fallback?
2. In a shared chat, who may open a run's session: every reader (steps per their access), or only the run's person and the chat's creator?
3. Should approval cards show only to the person they're for, with a "waiting on" line for others?
4. Should shared chats default to audience-scoped runs, so posts are never hidden?
5. Is a whole post with a live status line acceptable, or must posts stream?
6. May assistants over MCP with an API key (ChatGPT, Claude) post into chats later?
7. For tasks: agents' posts as ordinary comments, or a separate "agent updates" lane?
8. Roll out per workspace behind a flag, on by default for new workspaces?
