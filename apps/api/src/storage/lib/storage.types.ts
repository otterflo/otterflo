// Shapes from contracts/storage-api.yaml.

export interface AgentAuthor {
  id: string;
  name: string;
}

/** Who made a change. `agent` is set when an agent acted for the person. */
export interface Author {
  userId: string;
  name: string;
  agent?: AgentAuthor | null;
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
