import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useMemo } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { ancestorsOf, emptyTree, getNode, type TreeState } from "@/lib/tree/tree-state";
import type { ItemRef } from "@/features/chats/item-cards/item-links";
import { filesStore } from "@/features/files/files-store";
import { projectsQuery, taskQuery } from "@/features/tasks/queries";
import { currentLayout } from "./layout-store";
import { itemOfRef, needsLookup, openingHref, openingOf, taskFileOf, useCurrentActivity, type ActivityId, type OpenItem, type Opening } from "./open-item";

/*
 * Opening things where ./open-item.ts says, from the activity the tab shows: the router for a
 * page, Files' tree for a folder, its chat column for a chat. Every chip, card, link, row and
 * key that opens a task, file, design, folder, chat or plugin goes through here.
 */

export interface OpenOptions {
  /** The chat the item was named in: Files opens files beside it. */
  chat?: string | null;
}

export interface ItemOpener {
  /** The activity the person is in. */
  from: ActivityId;
  /** Where the item opens. */
  opening: (item: OpenItem, options?: OpenOptions) => Opening;
  /** What a link to it points at: a path with its query. */
  href: (item: OpenItem, options?: OpenOptions) => string;
  /** Opens it, after looking up what Files needs to show it (a task's file, a project's folder). */
  open: (item: OpenItem, options?: OpenOptions) => void;
  /** Opens a node of the tree by its id: a file, a folder, a design or a file inside one. */
  openNode: (nodeId: string, options?: OpenOptions & { name?: string | null }) => void;
  /** Opens what a link names (features/chats/item-cards/item-links.ts). */
  openRef: (ref: ItemRef, options?: OpenOptions) => void;
  /** Carries an opening out. */
  perform: (opening: Opening) => void;
}

const LOOKUP = { staleTime: 30_000, retry: false } as const;

export function useOpenItem(): ItemOpener {
  const from = useCurrentActivity();
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  return useMemo(() => {
    const tree = (): TreeState => session?.tree.getState() ?? emptyTree;
    const opening = (item: OpenItem, options: OpenOptions = {}) => openingOf(from, item, { tree: tree(), chat: options.chat });

    /** A folder in Files' tree: its folders opened, it selected, and the side panel shown. */
    const reveal = (folderId: string) => {
      const store = filesStore(workspace.id);
      store.expand([...ancestorsOf(tree(), folderId).map((ancestor) => ancestor.id), folderId]);
      store.select(folderId);
      const side = currentLayout().sidePanel;
      if (side && !side.open) side.toggle();
    };

    const perform = (next: Opening) => {
      switch (next.how) {
        case "reveal":
          reveal(next.folder);
          return;
        case "beside": {
          // The chat column may be hidden (File only): showing a chat shows it again.
          const column = currentLayout().panels.find((panel) => panel.id === "chat");
          if (column && !column.open) column.toggle();
          void navigate({ to: ".", search: (previous: Record<string, unknown>) => ({ ...previous, chat: next.chat }) });
          return;
        }
        case "go": {
          if (next.reveal) reveal(next.reveal);
          // Within Files the address opens the tab (features/files/workbench.tsx), a new history
          // entry, and the chat beside stays unless the item names another. From elsewhere Files
          // has the tab open, its folders opened in the tree, before it shows. A tab with no address of
          // its own (a turn's changes: Home's) opens here either way.
          const stays = from === "files" && next.activity === "files";
          if (next.file && (!stays || !next.to.params)) filesStore(workspace.id).openFile(next.file, { reveal: ancestorsOf(tree(), next.file).map((ancestor) => ancestor.id) });
          void navigate({
            ...next.to,
            search: stays
              ? (previous: Record<string, unknown>) => ({ ...previous, ...next.search, ...(next.chat ? { chat: next.chat } : {}) })
              : { ...next.search, ...(next.chat ? { chat: next.chat } : {}) },
          });
        }
      }
    };

    /** What Files needs to show a task or a project that the place didn't know. */
    const lookUp = async (item: OpenItem): Promise<OpenItem> => {
      if (item.kind === "task") {
        const task = await queryClient.fetchQuery({ ...taskQuery(workspace.id, item.id), ...LOOKUP }).catch(() => null);
        return task ? { ...item, title: item.title ?? task.title, file: taskFileOf(task, tree()) } : { ...item, file: null };
      }
      if (item.kind === "project") {
        const projects = await queryClient.fetchQuery({ ...projectsQuery(workspace.id), ...LOOKUP }).catch(() => null);
        const project = projects?.find((candidate) => candidate.id === item.project.id);
        return { ...item, project: project ?? item.project, folder: project?.nodeId ? { id: project.nodeId, name: project.name } : null };
      }
      return item;
    };

    const open = (item: OpenItem, options: OpenOptions = {}) => {
      if (!needsLookup(from, item)) {
        perform(opening(item, options));
        return;
      }
      void lookUp(item).then((known) => perform(opening(known, options)));
    };

    return {
      from,
      opening,
      href: (item, options) => openingHref(workspace.slug, opening(item, options)),
      open,
      openNode: (nodeId, options = {}) => open({ kind: "node", node: getNode(tree(), nodeId) ?? { id: nodeId, name: options.name } }, options),
      openRef: (ref, options) => open(itemOfRef(ref, tree()), options),
      perform,
    };
  }, [from, workspace.id, workspace.slug, session, navigate, queryClient]);
}
