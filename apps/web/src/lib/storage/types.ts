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
export type DownloadLink = Schemas["DownloadLink"];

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
  /** Needed only to move into another share root: a ticket from the product API (`createMoveTicket`). */
  moveTicket?: string;
}

// From contracts/change-events.md.
export type ChangeKind = "create" | "update" | "rename" | "move" | "delete" | "restore";

/** A change event as the feed sends it (contracts/change-events.md). */
export interface FeedEvent {
  /** Per-workspace sequence number, from 1. */
  seq: number;
  workspaceId: string;
  nodeId: string;
  /** The node's share root after the change. */
  rootId: string;
  /**
   * On a `move` into another share root: the root the node left. `null` on every other event,
   * moves within one root included. Older servers leave it out.
   */
  fromRootId?: string | null;
  /**
   * `null` for share roots. Also `null`, with `name` and `path`, in a `move` sent to a token that
   * can list `fromRootId` but not `rootId`: the node left this client's view.
   */
  parentId: string | null;
  kind: ChangeKind;
  nodeKind: NodeKind;
  /** The node's name after the change; `null` only in a move out of view (see `parentId`). */
  name: string | null;
  /** The node's path after the change; `null` only in a move out of view (see `parentId`). */
  path: string | null;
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
    /** The device it was made on, from the desktop app ("Alex's Mac"); `null` otherwise. Older servers leave it out. */
    device?: string | null;
  };
  at: string;
}

/**
 * A change, as the tree tells its subscribers once it has applied it. The same as `FeedEvent`,
 * except that a move out of view still names the node: `name` and `path` are where it was
 * before it left, the last this client saw of it.
 */
export interface ChangeEvent extends Omit<FeedEvent, "name" | "path"> {
  name: string;
  path: string;
}

export type FeedMessage = { type: "event"; event: FeedEvent } | { type: "ping" };
