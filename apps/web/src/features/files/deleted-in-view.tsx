import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { takeLeftBehind } from "@/features/live/left-behind";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, idFromSlug, workspaceRelativePath } from "@/lib/links";
import { authorInWords } from "@/lib/storage/authors";
import type { ChangeEvent } from "@/lib/storage/types";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { ancestorsOf, getNode, type TreeState } from "@/lib/tree/tree-state";
import { displayName, isDesignNode } from "./display-name";
import { filesStore } from "./files-store";
import { useCanWrite } from "./use-teams";

/** What is open: a file or a design, and the folders it is in. */
export interface InView {
  id: string;
  name: string;
  isDesign: boolean;
  folders: ReadonlySet<string>;
}

/** The file or the design an address shows. Null for anything else, and for what isn't in the tree. */
export function inViewAt(pathname: string, tree: TreeState): InView | null {
  const [app, shown = ""] = workspaceRelativePath(pathname).split("/").filter(Boolean);
  const id = app === "files" || app === "design" ? idFromSlug(shown) : null;
  const node = id ? getNode(tree, id) : undefined;
  if (!node) return null;
  return { id: node.id, name: displayName(node, tree), isDesign: isDesignNode(node, tree), folders: new Set(ancestorsOf(tree, node.id).map((folder) => folder.id)) };
}

/** "Casey Reed deleted roadmap", or nothing when it isn't about what is open, or the person did it themselves. */
export function deletedWords(event: Pick<ChangeEvent, "kind" | "nodeId" | "name" | "by">, open: InView | null, meId: string): string | null {
  if (event.kind !== "delete" || !open || (event.by.userId === meId && !event.by.agent)) return null;
  const who = authorInWords(event.by, meId);
  if (event.nodeId === open.id) return `${who} deleted ${open.name}`;
  return open.folders.has(event.nodeId) ? `${who} deleted ${event.name}, with ${open.name} in it` : null;
}

/**
 * Says so when somebody deletes what the person has open: its page goes away, and without a word they
 * would stand somewhere else. "Bring it back" does that, opens it, and puts in what they were writing.
 */
export function DeletedInView() {
  const { workspace, me } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const tree = useTreeState();
  const navigate = useNavigate();
  const canWrite = useRef<(rootId: string, nodeId?: string) => boolean>(() => false);
  canWrite.current = useCanWrite();
  const pathname = useRouterState({ select: (router) => router.location.pathname });
  // As it was when it was last there: the tree has let go of it by the time it is told.
  const open = useRef<{ pathname: string; view: InView } | null>(null);
  useEffect(() => {
    const view = inViewAt(pathname, tree);
    if (view) open.current = { pathname, view };
    else if (open.current?.pathname !== pathname) open.current = null;
  }, [pathname, tree]);

  useEffect(() => {
    if (!session) return;
    return session.sync.subscribeEvents((event) => {
      const view = open.current?.view ?? null;
      const words = deletedWords(event, view, me.user.id);
      if (!words || !view) return;
      const bringBack = async () => {
        try {
          await session.storage.undelete(event.nodeId);
        } catch (error) {
          toast.error("Couldn't bring it back", { description: error instanceof Error ? error.message : undefined });
          return;
        }
        const left = takeLeftBehind(view.id);
        const files = filesStore(workspace.id);
        // A draft of a file that isn't in the tree is let go of, so it waits for the file.
        await inTree(session.tree, view.id);
        if (left && !files.getSnapshot().drafts[view.id]) files.setDraft(view.id, left);
        void navigate(view.isDesign ? at.design(view) : at.file(view));
      };
      const canBring = canWrite.current(event.rootId, event.parentId ?? undefined);
      toast(words, { duration: 20_000, action: canBring ? { label: "Bring it back", onClick: () => void bringBack() } : undefined });
    });
  }, [session, me.user.id, workspace.id, navigate]);
  return null;
}

/** Once the tree has it, or after a few seconds without. */
function inTree(tree: { getState: () => TreeState; subscribe: (listener: () => void) => () => void }, id: string): Promise<void> {
  return new Promise((resolve) => {
    if (getNode(tree.getState(), id)) return resolve();
    const done = () => {
      clearTimeout(late);
      stop();
      resolve();
    };
    const late = setTimeout(done, 5_000);
    const stop = tree.subscribe(() => getNode(tree.getState(), id) && done());
  });
}
