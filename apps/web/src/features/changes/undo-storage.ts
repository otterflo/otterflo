import type { instructionsApi } from "@/features/instructions/api";
import type { InstructionAuthor, InstructionVersion } from "@/features/instructions/types";
import { ApiError, isApiError } from "@/lib/http/errors";
import type { StorageClient } from "@/lib/storage/client";
import type { CommitResult, StorageNode, Version } from "@/lib/storage/types";
import { GUIDE, type Place } from "./change";

/*
 * The calls an undo makes. Every write names what it was planned on, and throws `ChangedSince`
 * instead of writing when that isn't what is there anymore. This is also the only place that knows
 * an older storage service: it restores over whatever is there, and brings no deleted file back.
 */

/** Someone changed it after it was read. What they did is still there: look again. */
export class ChangedSince extends Error {
  override name = "ChangedSince";
}

/** The part of the storage client an undo uses. */
export type FilesClient = Pick<StorageClient, "getNode" | "listVersions" | "getContent" | "saveContent" | "restore" | "updateNode" | "deleteNode" | "undelete">;

export type OpenNode = Pick<StorageNode, "id" | "parentId" | "rootId" | "kind" | "name" | "path" | "version" | "mediaType">;

export interface UndoStorage {
  /** A file or a folder as it is now, with a file's versions. Null when it isn't there, or not for this person. */
  open(nodeId: string): Promise<{ node: OpenNode; versions: Version[] } | null>;
  /** One version's text; null when it isn't text. */
  text(nodeId: string, version: number): Promise<string | null>;
  /** What an earlier version holds, as the version after `base`. */
  putBack(nodeId: string, version: number, base: number): Promise<CommitResult>;
  /** New text as the version after `base`. */
  save(nodeId: string, text: string, base: number, mediaType: string | null): Promise<CommitResult>;
  /** Deletes a file whose newest version is still `base`, or a folder. */
  remove(nodeId: string, base: number | null): Promise<void>;
  /** Whether a deleted file can come back. */
  bringsBack(): Promise<boolean>;
  bringBack(nodeId: string): Promise<StorageNode>;
  /** Renames and moves in one go. `was` is where it was when it was read. */
  place(was: OpenNode, to: Place): Promise<StorageNode>;
}

async function unlessStale<T>(write: Promise<T>): Promise<T> {
  try {
    return await write;
  } catch (error) {
    if (isApiError(error, "conflict")) throw new ChangedSince();
    throw error;
  }
}

const NOTHING = "00000000-0000-0000-0000-000000000000";

/** The workspace's files. `moveTicket` asks the product API to let a file into another team's folder. */
export function fileStorage(client: FilesClient, moveTicket: (nodeId: string, parentId: string) => Promise<string>): UndoStorage {
  let isNewer: Promise<boolean> | null = null;

  const ifThere = <T>(answer: Promise<T>): Promise<T | null> =>
    answer.catch((error: unknown) => {
      if (isApiError(error, "not_found")) return null;
      throw error;
    });
  const nodeNow = (nodeId: string) => ifThere(client.getNode(nodeId));

  /** Whether the service knows `undelete`. The same one looks at a restore's base version. */
  function bringsBack(): Promise<boolean> {
    isNewer ??= client.undelete(NOTHING).then(
      () => true,
      (error: unknown) => {
        if (isApiError(error, "not_found")) return error.message !== "No such route";
        isNewer = null;
        return false;
      },
    );
    return isNewer;
  }

  return {
    async open(nodeId) {
      const node = await nodeNow(nodeId);
      // It can go between the two.
      const versions = node?.kind === "file" ? await ifThere(client.listVersions(nodeId)) : [];
      return node && versions && { node, versions };
    },

    async text(nodeId, version) {
      const { blob } = await client.getContent(nodeId, { version });
      try {
        // A mark at the start of the file stays, and bytes that aren't text say so.
        return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(await blob.arrayBuffer());
      } catch {
        return null;
      }
    },

    async putBack(nodeId, version, base) {
      if (await bringsBack()) return unlessStale(client.restore(nodeId, version, { baseVersion: base }));
      // An older service would restore over a save it never told us about. It does look at a save's base.
      const { blob, mediaType } = await client.getContent(nodeId, { version });
      return unlessStale(client.saveContent(nodeId, blob, { baseVersion: base, mediaType: mediaType ?? undefined }));
    },

    save: (nodeId, text, base, mediaType) => unlessStale(client.saveContent(nodeId, text, { baseVersion: base, mediaType: mediaType ?? undefined })),

    async remove(nodeId, base) {
      const node = await nodeNow(nodeId);
      if (!node || (node.version ?? null) !== base) throw new ChangedSince();
      await client.deleteNode(nodeId);
    },

    bringsBack,
    bringBack: (nodeId) => client.undelete(nodeId),

    async place(was, to) {
      const now = await nodeNow(was.id);
      if (now?.name !== was.name || now.parentId !== was.parentId) throw new ChangedSince();
      const moves = to.parentId !== now.parentId;
      const across = moves && (await client.getNode(to.parentId)).rootId !== now.rootId;
      return client.updateNode(was.id, {
        ...(to.name !== now.name ? { name: to.name } : {}),
        ...(moves ? { parentId: to.parentId } : {}),
        ...(across ? { moveTicket: await moveTicket(was.id, to.parentId) } : {}),
      });
    },
  };
}

/** The workspace's Guide as if it were a page. `versions` answers them newest first. */
export function guideStorage(workspaceId: string, versions: () => Promise<InstructionVersion[]>, put: (typeof instructionsApi)["put"]): UndoStorage {
  const nodeAt = (version: number, by: InstructionAuthor | null, at: string | null): StorageNode => ({
    id: GUIDE,
    parentId: null,
    rootId: GUIDE,
    kind: "file",
    name: "the Guide",
    path: "Guide.md",
    size: null,
    version,
    mediaType: "text/markdown",
    contentHash: null,
    createdAt: at ?? "",
    updatedAt: at ?? "",
    updatedBy: { ...by, userId: by?.userId ?? "", name: by?.name ?? "" },
  });
  // The text itself is the hash: two versions are the same when they say the same.
  const asVersion = (version: number, content: string, node: StorageNode): Version => ({
    nodeId: GUIDE,
    version,
    size: content.length,
    contentHash: content,
    mediaType: node.mediaType,
    createdAt: node.updatedAt,
    createdBy: node.updatedBy,
    restoredFrom: null,
  });
  const contentOf = async (version: number) => {
    const found = (await versions()).find((each) => each.version === version);
    if (!found) throw new ApiError("api", 404, "not_found", "Version not found");
    return found.content;
  };
  const save = async (content: string, base: number): Promise<CommitResult> => {
    const layer = await unlessStale(put(workspaceId, "workspace", content, base));
    const node = nodeAt(layer.version, layer.updatedBy, layer.updatedAt);
    return { node, version: asVersion(layer.version, layer.content, node) };
  };
  const never = () => Promise.reject(new Error("The Guide can't be deleted or moved."));
  return {
    async open() {
      const all = (await versions()).map((each) => asVersion(each.version, each.content, nodeAt(each.version, each.createdBy, each.createdAt)));
      return { node: nodeAt(all[0]?.version ?? 0, null, null), versions: all };
    },
    text: (_, version) => contentOf(version),
    putBack: async (_, version, base) => save(await contentOf(version), base),
    save: (_, text, base) => save(text, base),
    remove: never,
    bringsBack: () => Promise.resolve(false),
    bringBack: never,
    place: never,
  };
}
