import { useRouter } from "@tanstack/react-router";
import { useCallback } from "react";
import { filesStore, type FilesState } from "@/features/files/files-store";
import { workbenchView } from "@/features/files/home/home-tab";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, workspaceRelativePath } from "@/lib/links";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { childrenOf, getNode, type TreeState } from "@/lib/tree/tree-state";

/*
 * Home's own page (the greeting, the ask box, what changed): what Home shows with no file and no
 * chat open. Home in the left menu goes there first (./menu.ts, `menuClick`).
 */

export interface HomePlace {
  /** The address inside the workspace: `/`, `/files/…`, `/guide`. */
  path: string;
  /** The chat the address names, if any. */
  chatId: string | undefined;
  files: Pick<FilesState, "tabs" | "selectedId">;
  /** The workspace's files, when they are loaded. */
  tree: TreeState | null;
}

/** Whether Home shows something else than its own page: a file, a chat, or the first steps of an empty folder. */
export function isAwayFromHome({ path, chatId, files, tree }: HomePlace): boolean {
  if (path !== "/" || workbenchView({ activeTab: files.tabs.active, chatId }) !== "home") return true;
  const selected = tree?.loaded && files.selectedId ? getNode(tree, files.selectedId) : undefined;
  return selected?.kind === "folder" && childrenOf(tree!, selected.id).length === 0;
}

/** Reads where Home is when it's asked (a click), and goes to Home's own page, its files' tabs kept. */
export function useHomePage(): { isAway: () => boolean; go: () => void } {
  const router = useRouter();
  const { workspace } = useActiveWorkspace();
  const storage = useWorkspaceStorage();
  const isAway = useCallback(() => {
    const { pathname, search } = router.state.location;
    return isAwayFromHome({
      path: workspaceRelativePath(pathname),
      chatId: (search as { chat?: string }).chat,
      files: filesStore(workspace.id).getSnapshot(),
      tree: storage?.tree.getState() ?? null,
    });
  }, [router, workspace.id, storage]);
  const go = useCallback(() => {
    // A file has an address: its tab goes out of view as the page hears of the new one (features/files/workbench.tsx). Before
    // that, the page would put the address right by itself, without `ask`. What has none shows at Home's own address.
    if (workspaceRelativePath(router.state.location.pathname) === "/") filesStore(workspace.id).goHome();
    // `ask`: the cursor is in the ask box, as after New. The chat stays behind.
    void router.navigate({ ...at.home(), search: { ask: 1, chat: undefined } });
  }, [router, workspace.id]);
  return { isAway, go };
}
