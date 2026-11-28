import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { ancestorsOf, nodeAtPath, pathOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { filesStore } from "@/features/files/files-store";
import { mountsQuery } from "./api";
import { parseCodeTab } from "./format";
import type { RepoMount } from "./types";

/*
 * Repo folders in Files (W113d, W114a–c): the tree's folders where a repo is mounted, found by
 * path from `GET …/plugins/repos`. Storage keeps the folder (empty: git owns what is in it), so the tree
 * has a node for it.
 */

export interface RepoFolders {
  mounts: readonly RepoMount[];
  /** The repo mounted at this folder, if it is one. */
  mountOf: (node: TreeNode | null | undefined) => RepoMount | null;
  /** The repo folder this folder is, or is inside: git owns what lands there. */
  containing: (folderId: string | null | undefined) => { mount: RepoMount; folder: TreeNode } | null;
}

export function repoFolders(state: TreeState, mounts: readonly RepoMount[]): RepoFolders {
  const byNode = new Map<string, RepoMount>();
  for (const mount of mounts) {
    const node = nodeAtPath(state, mount.path);
    if (node && node.kind === "folder") byNode.set(node.id, mount);
  }
  const mountOf = (node: TreeNode | null | undefined) => (node ? (byNode.get(node.id) ?? null) : null);
  return {
    mounts,
    mountOf,
    containing: (folderId) => {
      if (!folderId) return null;
      const folder = state.nodes.get(folderId);
      if (!folder) return null;
      for (const each of [folder, ...[...ancestorsOf(state, folderId)].reverse()]) {
        const mount = byNode.get(each.id);
        if (mount) return { mount, folder: each };
      }
      // A path match catches a folder the map hasn't put a node id to yet.
      const path = pathOf(state, folderId);
      const mount = path ? (mounts.find((each) => path === each.path || path.startsWith(`${each.path}/`)) ?? null) : null;
      const node = mount ? nodeAtPath(state, mount.path) : undefined;
      return mount && node ? { mount, folder: node } : null;
    },
  };
}

const EMPTY: readonly RepoMount[] = [];

/** The workspace's repo folders, against the tree. A server without GitHub has none. */
export function useRepoFolders(workspaceId: string, state: TreeState): RepoFolders {
  const mounts = useQuery(mountsQuery(workspaceId)).data ?? EMPTY;
  const folders = useMemo(() => repoFolders(state, mounts), [state, mounts]);
  useOpenPending(workspaceId, state, mounts);
  return folders;
}

// --- open a repo folder once it is in the tree (after "Add to Files", or "Open") ----------------

let pending: { workspaceId: string; path: string } | null = null;
const listeners = new Set<() => void>();

/** Opens the folder at `path` in Files as soon as the tree has it. */
export function openRepoFolderWhenThere(workspaceId: string, path: string): void {
  pending = { workspaceId, path };
  for (const listener of listeners) listener();
}

function usePending() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => pending,
  );
}

function useOpenPending(workspaceId: string, state: TreeState, mounts: readonly RepoMount[]) {
  const want = usePending();
  useEffect(() => {
    // Two hosts may watch (the tree and the editor): the first to see it takes it.
    if (!want || pending !== want || want.workspaceId !== workspaceId || !state.loaded) return;
    const node = nodeAtPath(state, want.path);
    if (!node) return;
    pending = null;
    const store = filesStore(workspaceId);
    store.openFile(node.id, { reveal: ancestorsOf(state, node.id).map((each) => each.id) });
    store.setExpanded(node.id, true);
  }, [want, workspaceId, state, mounts]);
}

/** The branch a repo's open code tab shows, for the tree's badge (W114b: `ENG-12`). */
export function viewedRef(activeTab: string | null | undefined, mount: RepoMount): string | null {
  const tab = parseCodeTab(activeTab);
  return tab && tab.mountId === mount.id ? tab.ref : null;
}

