import type { components } from "./schema.gen";

type Schemas = components["schemas"];

// From contracts/storage-api.yaml (generated into schema.gen.ts).
export type StorageNode = Schemas["Node"];
export type NodeKind = StorageNode["kind"];
export type Author = Schemas["Author"];
export type AgentRef = NonNullable<Author["agent"]>;
export type TreeResponse = Schemas["TreeResponse"];
export type Version = Schemas["Version"];
export type CommitResult = Schemas["CommitResult"];
export type ConflictBody = Schemas["Conflict"];

export interface CreateNodeInput {
  parentId: string;
  name: string;
  kind: NodeKind;
  mediaType?: string;
}

/** Rename, or move within the same share root. */
export interface UpdateNodeInput {
  name?: string;
  parentId?: string;
}

// From contracts/change-events.md.
export type ChangeKind = "create" | "update" | "rename" | "move" | "delete" | "restore";

export interface ChangeEvent {
  /** Per-workspace sequence number, from 1. */
  seq: number;
  workspaceId: string;
  nodeId: string;
  rootId: string;
  /** `null` for share roots. */
  parentId: string | null;
  kind: ChangeKind;
  nodeKind: NodeKind;
  name: string;
  /** The node's path after the change. */
  path: string;
  /** The file's version after the change; `null` for folders. */
  version: number | null;
  /** The file's size in bytes after the change; `null` for folders. Older servers leave it out. */
  size?: number | null;
  /** The file's media type after the change; `null` for folders. Older servers leave it out. */
  mediaType?: string | null;
  by: {
    userId: string;
    name: string;
    /** `null` when the person acted directly. */
    agent: AgentRef | null;
  };
  at: string;
}

export type FeedMessage = { type: "event"; event: ChangeEvent } | { type: "ping" };
