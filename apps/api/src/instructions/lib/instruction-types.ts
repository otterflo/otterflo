// The shapes instructions share between the REST routes, the MCP tools and the Inbox
// (contracts/agents-anywhere.md, "Instructions"). Framework-free.
import type { InstructionChange, InstructionScope } from './instruction-rules.js';

/** Who made a version: the person, and the agent that made it for them. */
export interface InstructionAuthor {
  userId: string | null;
  name: string;
  agent: { id: string; name: string } | null;
  device: string | null;
  runId: string | null;
  connectionId: string | null;
}

/** A team: its folder is `/<name>`. */
export interface TeamRef {
  id: string;
  name: string;
  key: string;
  rootId: string;
  isGeneral: boolean;
}

/** A layer as it is now. A team's version is its file's; version 0: nothing yet. */
export interface LayerState {
  scope: InstructionScope;
  team: { id: string; name: string } | null;
  content: string;
  version: number;
  updatedAt: string | null;
  updatedBy: InstructionAuthor | null;
}

/** One version of a stored layer. */
export interface LayerVersion {
  version: number;
  content: string;
  reason: string | null;
  restoredFrom: number | null;
  createdAt: string;
  createdBy: InstructionAuthor;
  approvedBy: { userId: string; name: string } | null;
}

/** A change to apply, as the person (and agent) it is for. */
export interface ApplyInput {
  workspaceId: string;
  scope: InstructionScope;
  team: TeamRef | null;
  /** A personal layer's person. */
  userId: string | null;
  change: InstructionChange;
  /** The version the change was based on; a newer one refuses it. */
  baseVersion?: number;
  reason: string | null;
  author: InstructionAuthor;
  approvedBy?: string | null;
}

export type RequestKind = 'instructions_request' | 'instructions_outcome';

/** An Inbox item (`GET /v1/workspaces/:id/inbox/instructions`). */
export interface InstructionsRequestView {
  id: string;
  kind: RequestKind;
  scope: 'workspace' | 'team';
  team: { id: string; name: string } | null;
  diff: string;
  reason: string;
  asker: { person: { userId: string; name: string }; agent: { id: string; name: string } | null; device: string | null; runId: string | null };
  status: 'pending' | 'approved' | 'denied' | 'expired';
  decidedBy: { userId: string; name: string } | null;
  message: string | null;
  version: number | null;
  createdAt: string;
  expiresAt: string;
  handledAt: string | null;
  doneAt: string | null;
}
