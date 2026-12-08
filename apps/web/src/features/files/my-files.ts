import type { FromChatsChat } from "@/lib/api/types";
import type { StorageNode } from "@/lib/storage/types";
import type { TreeNode } from "@/lib/tree/tree-state";

/*
 * Private (was My files) and From chats on the web (contracts/product-api.md, "Private and From
 * chats"): the person's own private root, shown beside the team folders, and inside it a view of
 * the files of the chats they read. Plain functions here; ./from-chats.tsx draws them.
 */

/** The person's own root's name, since 2026-12-08. */
export const MY_FILES = "Private";
/** Its name before: paths written then (`/My files/plan.md`) still find it. */
export const OLD_MY_FILES = "My files";

/** Whether a path's first name is the person's own root's, by either name, in any case. */
export const isMyFilesName = (name: string): boolean => {
  const key = name.normalize("NFC").toLowerCase();
  return key === MY_FILES.toLowerCase() || key === OLD_MY_FILES.toLowerCase();
};
export const FROM_CHATS = "From chats";

/** Whether a share root id is a private root's (a version-8 UUID: contracts/access-token.md, "Private roots"). */
export const isPrivateRootId = (id: string): boolean => /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);

/**
 * The person's My files among the tree's top folders: the session's token names no other private
 * root, so a private root at the top of the tree is theirs.
 */
export const isMyFilesRoot = (node: Pick<TreeNode, "id" | "parentId">): boolean => node.parentId === null && isPrivateRootId(node.id);

/** One chat's folder in From chats, with its files and folders by parent. */
export interface FromChatsFolder {
  chat: FromChatsChat;
  /** Node ids of what's directly in the chat's root. */
  top: StorageNode[];
  children: ReadonlyMap<string, StorageNode[]>;
}

const byName = (a: StorageNode, b: StorageNode) =>
  Number(b.kind === "folder") - Number(a.kind === "folder") || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.id.localeCompare(b.id);

/**
 * From chats' folders: one per chat, newest first as the API lists them, holding the files the
 * token's tree has in that chat's root. Chats whose root the token doesn't name (older than the
 * newest 100) are listed with nothing in them until opened.
 */
export function fromChatsFolders(chats: readonly FromChatsChat[], nodes: readonly StorageNode[]): FromChatsFolder[] {
  const children = new Map<string, StorageNode[]>();
  for (const node of nodes) {
    if (node.parentId === null) continue;
    const list = children.get(node.parentId) ?? [];
    list.push(node);
    children.set(node.parentId, list);
  }
  for (const list of children.values()) list.sort(byName);
  return chats.map((chat) => ({ chat, top: children.get(chat.rootId) ?? [], children }));
}

/** What a From chats file carries when it is dragged: enough to copy it out (it is never moved). */
export const CHAT_FILE_DRAG_TYPE = "application/x-otterflo-chat-file";

export interface DraggedChatFile {
  nodeId: string;
  name: string;
  chatId: string;
  mediaType: string | null;
}

export function encodeDraggedChatFile(file: DraggedChatFile): string {
  return JSON.stringify(file);
}

export function decodeDraggedChatFile(value: string): DraggedChatFile | null {
  try {
    const parsed = JSON.parse(value) as Partial<DraggedChatFile>;
    if (typeof parsed.nodeId !== "string" || typeof parsed.name !== "string" || typeof parsed.chatId !== "string") return null;
    return { nodeId: parsed.nodeId, name: parsed.name, chatId: parsed.chatId, mediaType: typeof parsed.mediaType === "string" ? parsed.mediaType : null };
  } catch {
    return null;
  }
}
