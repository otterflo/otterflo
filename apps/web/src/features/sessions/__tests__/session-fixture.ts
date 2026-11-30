import type { AgentSession } from "../api";

/** A session as the API answers it: Alex Morgan's, in a chat. */
export const session = (change: Partial<AgentSession> = {}): AgentSession => ({
  id: "6f1c3d20-0000-4000-8000-0000000000a1",
  workspaceId: "6f1c3d20-0000-4000-8000-0000000000aa",
  kind: "chat",
  chatId: "6f1c3d20-0000-4000-8000-0000000000cc",
  taskId: null,
  person: { userId: "u-alex", name: "Alex Morgan" },
  state: "ready",
  agent: { id: "claude-code", name: "Claude Code" },
  folder: null,
  lastRunId: null,
  lastUsedAt: "2026-11-27T16:10:00.000Z",
  stateSince: "2026-11-27T16:12:00.000Z",
  expiresAt: "2026-11-28T16:10:00.000Z",
  createdAt: "2026-11-27T15:00:00.000Z",
  endedAt: null,
  endReason: null,
  ...change,
});
