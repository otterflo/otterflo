// Shapes from contracts/storage-api.yaml.

export interface AgentAuthor {
  id: string;
  name: string;
}

/**
 * Who made a change. `agent` is set when an agent acted for the person; `runId` when the agent
 * acted in a run, with a storage token minted for it (contracts/change-events.md). Changes
 * recorded before runs were have none. `device` is the desktop app's device label, from the
 * token's `dev` claim (contracts/access-token.md); null otherwise.
 */
export interface Author {
  userId: string;
  name: string;
  agent?: AgentAuthor | null;
  runId?: string | null;
  device?: string | null;
}

export interface StorageNode {
  id: string;
  /** Null for share roots. */
  parentId: string | null;
  /** The share root; equals `id` for a root. */
  rootId: string;
  kind: 'folder' | 'file';
  name: string;
  path: string;
  size?: number | null;
  version?: number | null;
  mediaType?: string | null;
  contentHash?: string | null;
  createdAt?: string;
  updatedAt: string;
  updatedBy: Author;
}

export interface TreeResponse {
  cursor: string;
  full: boolean;
  nodes: StorageNode[];
  removed: string[];
}

/** What `GET /v1/tree` lists with `under`, `depth`, `match` or `limit`. */
export interface TreeQuery {
  /** A folder or share root: its descendants, not the folder itself. Without it, from the top (the share roots are level 1). */
  under?: string;
  /** Levels to include, from 1 (the children). Every level when left out. */
  depth?: number;
  /** Only names containing this text (case-insensitive). */
  match?: string;
  /** At most this many nodes; `truncated` says when more matched. */
  limit?: number;
}

/** A listing from `GET /v1/tree`: shallowest first, then by name, parents before children. */
export interface TreeListing {
  cursor: string;
  nodes: StorageNode[];
  truncated: boolean;
}

export interface StorageVersion {
  nodeId: string;
  version: number;
  size: number;
  contentHash: string;
  mediaType?: string | null;
  createdAt: string;
  createdBy: Author;
  restoredFrom?: number | null;
}

export interface CommitResult {
  node: StorageNode;
  version: StorageVersion;
}

/** A file's content as read from the storage service. */
export interface FileContent {
  bytes: Buffer;
  mediaType: string | null;
  version: number | null;
}
