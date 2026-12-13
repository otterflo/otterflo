import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { HugeiconsIcon, Message01Icon, SquareLock02Icon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import type { TreeState } from "@/lib/tree/tree-state";
import { chatsListQuery } from "@/features/chats/api";
import { NEW_PAGE_NAME } from "@/features/files/display-name";
import { FilesTree } from "@/features/files/explorer";
import { filesStore } from "@/features/files/files-store";
import { isMyFilesRoot } from "@/features/files/my-files";
import { SharedWithYouBody, useHasSharedItems, useNewestShared } from "@/features/files/shared-with-you";
import { freeName } from "@/features/files/tree-ops";
import { useFileActions } from "@/features/files/use-file-actions";
import { useTeamsByRoot } from "@/features/files/use-teams";
import { at } from "@/lib/links";
import { ChatsSectionRows, useOpenChat } from "./chats-section";
import { FavoritesRows } from "./favorites-section";
import { useFavorites } from "./favorites";
import { useFolderHeaderActions, useHiddenFilesMenuItem } from "./folder-actions";
import { openNewTeamspace } from "./new-teamspace-dialog";
import { registerSidePanelSection } from "./registry";

/*
 * The side panel's own sections (contracts/side-panel.md): Chats, Favorites, Team Folders, Shared with you
 * (features/files/shared-with-you), and Private. Registered when the side panel
 * loads; ./registry.ts says how another feature adds or fills one.
 */

/** The newest change among the tree's nodes under some share roots, in milliseconds. */
export function newestIn(state: TreeState, inScope: (rootId: string) => boolean): number | null {
  let newest: number | null = null;
  for (const node of state.nodes.values()) {
    if (node.parentId === null || !inScope(node.rootId)) continue;
    const at = Date.parse(node.updatedAt);
    if (Number.isFinite(at) && (newest === null || at > newest)) newest = at;
  }
  return newest;
}

function useNewestIn(isPrivate: boolean): number | null {
  const state = useTreeState();
  return useMemo(() => (state.loaded ? newestIn(state, (rootId) => isMyFilesRoot({ id: rootId, parentId: null }) === isPrivate) : null), [state, isPrivate]);
}

registerSidePanelSection({
  id: "favorites",
  label: "Favorites",
  Body: FavoritesRows,
  useVisible: () => {
    const { workspace } = useActiveWorkspace();
    return useFavorites(workspace.id).items.length > 0;
  },
  useLatest: () => {
    const { workspace } = useActiveWorkspace();
    const { items } = useFavorites(workspace.id);
    return items.reduce<number | null>((newest, item) => Math.max(newest ?? 0, Date.parse(item.starredAt) || 0), null);
  },
});

registerSidePanelSection({
  id: "teamspaces",
  label: "Team Folders",
  Body: () => <FilesTree scope="teams" />,
  useLatest: () => useNewestIn(false),
  // New team folder lives in the ··· menu, for owners and admins (the founder, 2026-12-13).
  useMenuItems: () => {
    const { workspace } = useActiveWorkspace();
    const hidden = useHiddenFilesMenuItem();
    const admin = workspace.role === "owner" || workspace.role === "admin";
    return admin ? [{ label: "New team folder", group: "new", onSelect: openNewTeamspace }, hidden] : [hidden];
  },
  // New file, New folder, Collapse all folders (./folder-actions.tsx); new items fall back to General.
  useHeaderActions: () => {
    const { byRoot } = useTeamsByRoot();
    return useFolderHeaderActions("teams", [...byRoot].find(([, team]) => team.isGeneral)?.[0] ?? null);
  },
});

// Shared with you (contracts/person-shares.md): what others shared with the person from their
// Private, shown only while something is.
registerSidePanelSection({
  id: "shared",
  label: "Shared with you",
  Body: SharedWithYouBody,
  useVisible: useHasSharedItems,
  useLatest: useNewestShared,
});

registerSidePanelSection({
  id: "private",
  label: "Private",
  labelIcon: <HugeiconsIcon icon={SquareLock02Icon} strokeWidth={2} aria-label="Only you" className="size-3 shrink-0" />,
  Body: () => <FilesTree scope="private" />,
  useVisible: () => {
    const state = useTreeState();
    return !state.loaded || [...(state.children.get(null) ?? [])].some((id) => isMyFilesRoot({ id, parentId: null }));
  },
  useLatest: () => useNewestIn(true),
  // New file, New folder, Collapse all folders, as in Team Folders (./folder-actions.tsx); new items
  // fall back to Private itself. New page moves to the ··· menu (the founder, 2026-12-13).
  useHeaderActions: () => {
    const state = useTreeState();
    const root = [...(state.children.get(null) ?? [])].find((id) => isMyFilesRoot({ id, parentId: null })) ?? null;
    return useFolderHeaderActions("private", root);
  },
  useMenuItems: () => {
    const { workspace } = useActiveWorkspace();
    const state = useTreeState();
    const actions = useFileActions();
    const hidden = useHiddenFilesMenuItem();
    const root = [...(state.children.get(null) ?? [])].find((id) => isMyFilesRoot({ id, parentId: null }));
    if (!root) return [hidden];
    return [
      {
        label: "New page",
        group: "new",
        onSelect: () =>
          void actions.create(root, freeName(state, root, NEW_PAGE_NAME), "file").then(
            (created) => {
              if (created) filesStore(workspace.id).setMode(created.id, "preview");
            },
            () => toast.error("Couldn't make the page."),
          ),
      },
      hidden,
    ];
  },
});

registerSidePanelSection({
  id: "chats",
  label: "Chats",
  Body: ChatsSectionRows,
  useLatest: () => {
    const { workspace } = useActiveWorkspace();
    const chats = useQuery(chatsListQuery(workspace.id));
    return (chats.data ?? []).reduce<number | null>((newest, chat) => Math.max(newest ?? 0, Date.parse(chat.updatedAt) || 0), null);
  },
  useNewItem: () => {
    const openChat = useOpenChat();
    return { label: "New chat", icon: <HugeiconsIcon icon={Message01Icon} strokeWidth={1.5} />, onSelect: () => openChat(undefined) };
  },
  // The same destination as All chats below the recent rows.
  useMenuItems: () => {
    const navigate = useNavigate();
    return [{ label: "Open Chats page", onSelect: () => void navigate(at.chats()) }];
  },
});
