import { useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, type FileRef, type Target } from "@/lib/links";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { ancestorsOf, emptyTree, getNode, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { isDesignNode } from "./display-name";
import { filesStore } from "./files-store";

/*
 * Where a node opens (contracts/design.md, "Where a design opens"): a design, or any file inside
 * one, full width in Design; everything else in Files. Every place that opens something by its
 * node (Search, ⌘K, chats, tasks, runs) asks here, so a design never opens beside the chat.
 */

/** The design a node is, or sits inside (its nearest design folder); null for anything else. */
export function designOf(state: TreeState, nodeId: string): TreeNode | null {
  const seen = new Set<string>();
  let node = getNode(state, nodeId);
  while (node && !seen.has(node.id)) {
    if (isDesignNode(node, state)) return node;
    seen.add(node.id);
    node = node.parentId ? getNode(state, node.parentId) : undefined;
  }
  return null;
}

/** The address a node opens at: its design's in Design, else its own in Files. */
export function nodeTarget(state: TreeState, node: FileRef): Target {
  const design = designOf(state, node.id);
  return design ? at.design(design) : at.file(node);
}

export interface OpenNodeOptions {
  /** The name to put in the address while the tree doesn't have the node yet. */
  name?: string;
  /** A chat to keep beside a file in Files (`?chat=`). A design opens without one. */
  chat?: string | null;
}

/**
 * Opens a node where it opens: a design in Design; a file in a tab in Files, its folders opened
 * in the tree, the chat beside it when one is given.
 */
export function useOpenNode(): (nodeId: string, options?: OpenNodeOptions) => void {
  const navigate = useNavigate();
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  return useCallback(
    (nodeId: string, options: OpenNodeOptions = {}) => {
      const state = session?.tree.getState() ?? emptyTree;
      const design = designOf(state, nodeId);
      if (design) {
        void navigate(at.design(design));
        return;
      }
      filesStore(workspace.id).openFile(nodeId, { reveal: ancestorsOf(state, nodeId).map((ancestor) => ancestor.id) });
      const node = getNode(state, nodeId) ?? { id: nodeId, name: options.name };
      void navigate({ ...at.file(node), search: options.chat ? { chat: options.chat } : {} });
    },
    [navigate, session, workspace.id],
  );
}
