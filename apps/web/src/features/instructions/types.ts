/*
 * Agent instructions as the product API answers them (contracts/agents-anywhere.md,
 * "Instructions"): the workspace's "Instructions for every agent", each person's own, and the
 * requests to change the workspace's or a team's that wait for the owners and admins.
 */

/** Who made a version: the person, and the agent that made it for them. */
export interface InstructionAuthor {
  userId: string | null;
  name: string;
  agent: { id: string; name: string } | null;
  device: string | null;
  runId: string | null;
  connectionId: string | null;
}

export type StoredScope = "workspace" | "personal";
export type RequestScope = "workspace" | "team";

/** A layer as it is now: version 0 before the first. */
export interface InstructionLayer {
  scope: StoredScope;
  content: string;
  version: number;
  updatedAt: string | null;
  updatedBy: InstructionAuthor | null;
}

export interface InstructionLayers {
  workspace: InstructionLayer;
  personal: InstructionLayer;
}

export interface InstructionVersion {
  version: number;
  content: string;
  reason: string | null;
  /** A restore: the version it brought back. */
  restoredFrom: number | null;
  createdAt: string;
  createdBy: InstructionAuthor;
  /** Who approved an agent's or a person's suggested change. */
  approvedBy: { userId: string; name: string } | null;
}

export type RequestStatus = "pending" | "approved" | "denied" | "expired";

/** An Inbox item: a request the caller may answer, or the outcome of their own. */
export interface InstructionsRequest {
  id: string;
  kind: "instructions_request" | "instructions_outcome";
  scope: RequestScope;
  team: { id: string; name: string } | null;
  /** Lines: `- ` removed, `+ ` added, two spaces kept, `…` kept lines left out. */
  diff: string;
  reason: string;
  asker: { person: { userId: string; name: string }; agent: { id: string; name: string } | null; device: string | null; runId: string | null };
  status: RequestStatus;
  decidedBy: { userId: string; name: string } | null;
  message: string | null;
  /** The version approving it made. */
  version: number | null;
  createdAt: string;
  expiresAt: string;
  handledAt: string | null;
  doneAt: string | null;
}

export interface SuggestInput {
  scope: RequestScope;
  teamId?: string;
  content: string;
  baseVersion?: number;
  reason: string;
}
