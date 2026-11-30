import type { ChatFilesToken } from "@/lib/api/types";
import { isApiError } from "@/lib/http/errors";
import { createStorageClient, type StorageClient } from "@/lib/storage/client";
import { StorageTokenManager } from "@/lib/storage/token-manager";
import { nextFreeName } from "@/lib/tree/names";
import { childrenOf, pathOf, shareRoots, type TreeNode, type TreeState } from "@/lib/tree/tree-state";

/*
 * A chat's own files (contracts/product-api.md, "Pasting and dropping files into a message"): the
 * pasted and dropped ones, in the chat's private root, reached with a token that names only that
 * root (`POST /v1/chats/:chatId/files-token`). One per chat, while the chat is on screen.
 */

export interface ChatFiles {
  chatId: string;
  storage: StorageClient;
  /** The chat's files root (made with the first token its creator or a reply member asks for). */
  rootId(): Promise<string>;
  dispose(): void;
}

export function createChatFiles(chatId: string, fetchToken: (chatId: string) => Promise<ChatFilesToken>): ChatFiles {
  let root: string | null = null;
  const tokens = new StorageTokenManager({
    fetchToken: async () => {
      const issued = await fetchToken(chatId);
      root = issued.rootId;
      return issued;
    },
    // Only while it is used: no timer keeps a token fresh for a chat nobody pastes into.
    autoRefresh: false,
  });
  return {
    chatId,
    storage: createStorageClient({ tokens }),
    rootId: async () => {
      if (!root) await tokens.getToken();
      return root!;
    },
    dispose: () => tokens.dispose(),
  };
}

/** A folder "Save to Files" can copy into: in a team folder the person can change. */
export interface SaveTarget {
  id: string;
  path: string;
}

/** How many folders the picker lists; typing narrows them. */
export const SAVE_TARGETS = 40;

/**
 * The folders a chat file can be saved into, team folders first, then their folders by path;
 * only where the person can write, and those whose path holds `query` (any case).
 */
export function saveTargets(state: TreeState, canWrite: (rootId: string) => boolean, query = "", limit = SAVE_TARGETS): SaveTarget[] {
  const needle = query.trim().toLowerCase();
  const found: SaveTarget[] = [];
  const visit = (node: TreeNode) => {
    if (found.length >= limit) return;
    const path = pathOf(state, node.id) ?? node.path;
    if (!needle || path.toLowerCase().includes(needle)) found.push({ id: node.id, path });
    for (const child of childrenOf(state, node.id)) if (child.kind === "folder") visit(child);
  };
  for (const root of shareRoots(state)) if (canWrite(root.id)) visit(root);
  return found;
}

/** How many names to try when the folder already has the file's. */
const NAME_TRIES = 50;

/**
 * "Save to Files": copies a chat file into a folder of the workspace's Files. Read with the chat's
 * files token, written with the person's own (so the folder's access decides); a name the folder
 * has gets " 2", " 3"…. The chat's copy stays.
 */
export async function copyToFiles(input: {
  from: Pick<StorageClient, "getContent">;
  to: Pick<StorageClient, "createFile">;
  nodeId: string;
  name: string;
  folderId: string;
  /** Whether the folder already has the name, as far as this tab knows. */
  taken: (name: string) => boolean;
}): Promise<{ id: string; name: string }> {
  const { blob, mediaType } = await input.from.getContent(input.nodeId);
  const tried = new Set<string>();
  for (let attempt = 0; ; attempt++) {
    const name = nextFreeName(input.name, (candidate) => input.taken(candidate) || tried.has(candidate));
    try {
      const result = await input.to.createFile({ parentId: input.folderId, name, body: blob, mediaType: mediaType ?? (blob.type || undefined) });
      return { id: result.node.id, name: result.node.name };
    } catch (error) {
      if (isApiError(error, "name_taken") && attempt < NAME_TRIES) {
        tried.add(name);
        continue;
      }
      throw error;
    }
  }
}
