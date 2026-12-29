import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useContext, useMemo } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { ancestorsOf, emptyTree, getNode, type TreeState } from "@/lib/tree/tree-state";
import { showChat } from "@/features/chats/beside/moves";
import type { ItemRef } from "@/features/chats/item-cards/item-links";
import { filesStore } from "@/features/files/files-store";
import { projectsQuery, taskQuery } from "@/features/tasks/queries";
import { currentLayout } from "./layout-store";
import { BesideChatContext, itemOfRef, needsLookup, openingHref, openingOf, taskFileOf, useCurrentActivity, type ActivityId, type OpenItem, type Opening } from "./open-item";

/*
 * Opening things where ./open-item.ts says, from the activity the tab shows: the router for a
 * page, Files' tree for a folder, the column beside the page for a chat. Every chip, card, link,
 * row and key that opens a task, file, design, folder, chat or plugin goes through here.
 */

export interface OpenOptions {
  /** The chat the item was named in: it comes along to the item's page. */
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
  const besideChat = useContext(BesideChatContext);
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  return useMemo(() => {
    const tree = (): TreeState => session?.tree.getState() ?? emptyTree;
    const opening = (item: OpenItem, options: OpenOptions = {}) => openingOf(from, item, { tree: tree(), chat: options.chat ?? besideChat });

    /** A folder in Files' tree: its folders opened and it selected. */
    const select = (folderId: string) => {
      const store = filesStore(workspace.id);
      store.expand([...ancestorsOf(tree(), folderId).map((ancestor) => ancestor.id), folderId]);
      store.select(folderId);
    };
    /** The tree itself, when the side panel is hidden. */
    const showTree = () => {
      const side = currentLayout().sidePanel;
      if (side && !side.open) side.toggle();
    };

    const perform = (next: Opening) => {
      switch (next.how) {
        case "reveal":
          select(next.folder);
          showTree();
          return;
        case "beside":
          showChat(next.chat);
          return;
        case "atChat":
          void navigate({ to: ".", search: (previous: Record<string, unknown>) => ({ ...previous, file: next.file }) });
          return;
        case "go": {
          if (next.reveal) select(next.reveal);
          // Within Files the address opens the tab (features/files/workbench.tsx), a new history
          // entry, and the chat beside stays unless the item names another. From elsewhere Files
          // has the tab open, its folders opened in the tree, before it shows.
          const stays = from === "files" && next.activity === "files";
          if (next.file && !stays) filesStore(workspace.id).openFile(next.file, { reveal: ancestorsOf(tree(), next.file).map((ancestor) => ancestor.id) });
          const gone = navigate({
            ...next.to,
            // `?ask=1` asked for Home's own page: what opens takes its place.
            search: stays
              ? ({ ask: _ask, ...previous }: Record<string, unknown>) => ({ ...previous, ...next.search, ...(next.chat ? { chat: next.chat } : {}) })
              : { ...next.search, ...(next.chat ? { chat: next.chat } : {}) },
          });
          // After: a panel that lies over the page goes as the person moves.
          if (next.reveal) void gone.then(showTree);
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
  }, [from, besideChat, workspace.id, workspace.slug, session, navigate, queryClient]);
}
