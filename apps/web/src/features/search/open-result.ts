import { useCallback } from "react";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { emptyTree, getNode, type TreeState } from "@/lib/tree/tree-state";
import type { OpenItem } from "@/shell/open-item";
import { useOpenItem } from "@/shell/use-open-item";
import type { SearchResult } from "./api";
import { resultTarget } from "./search-state";

/**
 * What a result opens, as shell/open-item.ts takes it: a task, a chat, or a node of the tree (a
 * file, a design). Results are only what the person may open, so their titles may go in the address.
 */
export function resultItem(result: SearchResult, tree: TreeState): OpenItem | null {
  const target = resultTarget(result);
  if (!target) return null;
  if (target.to === "task") {
    const file = result.nodeId ? { id: result.nodeId, name: result.path?.split("/").pop() ?? null } : undefined;
    return { kind: "task", id: target.taskId, title: result.title, ...(file ? { file } : {}) };
  }
  if (target.to === "chat") return { kind: "chat", chat: { id: target.chatId, title: result.title } };
  return { kind: "node", node: getNode(tree, target.nodeId) ?? { id: target.nodeId, name: result.title } };
}

/**
 * Opens a result where it opens from Search (shell/open-item.ts): its own activity, so a task in
 * Tasks, a chat in Chats, a file in Files (its folders opened) and a design full width in Design.
 */
export function useOpenResult(): (result: SearchResult) => void {
  const opener = useOpenItem();
  const session = useWorkspaceStorage();
  return useCallback(
    (result: SearchResult) => {
      const item = resultItem(result, session?.tree.getState() ?? emptyTree);
      if (item) opener.open(item);
    },
    [opener, session],
  );
}
