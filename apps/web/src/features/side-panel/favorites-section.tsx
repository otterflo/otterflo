import { useNavigate, useSearch } from "@tanstack/react-router";
import { useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@otterflo/ui/components/context-menu";
import { DropdownMenuItem, DropdownMenuSeparator, DropdownMenuShortcut } from "@otterflo/ui/components/dropdown-menu";
import { Tree, TreeRow } from "@otterflo/ui/components/tree";
import { HugeiconsIcon, Message01Icon, MoreHorizontalIcon, RepeatIcon, StarOffIcon, ArrowUpRight01Icon, ArrowUp01Icon, ArrowDown01Icon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { displayName, fileRole } from "@/features/files/display-name";
import { filesStore, useFilesState } from "@/features/files/files-store";
import { isMyFilesRoot } from "@/features/files/my-files";
import { NodeIcon } from "@/features/files/node-icon";
import { useFileActions } from "@/features/files/use-file-actions";
import { useTeamsByRoot } from "@/features/files/use-teams";
import { ItemIcon, iconNodeId } from "@/features/icons";
import { useTaskFiles } from "@/features/tasks/task-files";
import { sameRef, useFavoriteActions, useFavorites, type Favorite, type FavoriteRef } from "./favorites";
import { openRowMenu } from "./row-menu";
import { DropLine } from "./section-frame";

/** What a dragged favorite carries: `kind:id`. */
const FAVORITE_DRAG_TYPE = "application/x-otterflo-favorite";

const refKey = (ref: FavoriteRef) => `${ref.kind}:${ref.id}`;
const parseRefKey = (key: string): FavoriteRef | null => {
  const at = key.indexOf(":");
  const kind = key.slice(0, at);
  return at > 0 && (kind === "node" || kind === "chat" || kind === "routine") ? { kind, id: key.slice(at + 1) } : null;
};

/**
 * The favorites the side panel shows: in the person's order, without a node the tree no longer
 * has (deleted, or moved where they can't follow), which leaves at once; the API drops it for good
 * on its next look.
 */
export function shownFavorites(items: readonly Favorite[], state: Pick<TreeState, "loaded" | "nodes">): Favorite[] {
  return items.filter((item) => item.kind !== "node" || !state.loaded || state.nodes.has(item.id));
}

/** The small gray place after a favorite's name: its teamspace, "Private" for the person's own, nothing for a chat. */
export function favoritePlace(item: Favorite, node: TreeNode | undefined, teamName: (rootId: string) => string | undefined): string | null {
  if (item.kind === "chat") return null;
  const rootId = node?.rootId ?? item.node?.rootId;
  if (rootId && isMyFilesRoot({ id: rootId, parentId: null })) return "Private";
  if (item.private) return "Private";
  return (rootId ? teamName(rootId) : undefined) ?? item.teamspace?.name ?? null;
}

/**
 * Another activity's Favorites (2026-12-08): only what is of its kind (Design: designs), opened its
 * way (a design in Design), selected by its own address.
 */
export interface FavoritesFilter {
  only?: (item: Favorite, node: TreeNode | undefined, state: TreeState) => boolean;
  /** Opens it the activity's way; false leaves it to the usual (Home's). */
  openItem?: (item: Favorite, node: TreeNode | undefined) => boolean;
  isSelected?: (item: Favorite) => boolean;
}

/**
 * Favorites (Paper "Home · For everyone"): what the person starred, in their order, each with its
 * teamspace in small gray text. Click opens it (a folder opens in its teamspace's tree); drag a row
 * to reorder; ··· or a right click has Move up, Move down and Remove from Favorites.
 */
export function FavoritesRows({ only, openItem, isSelected }: FavoritesFilter = {}) {
  const { workspace } = useActiveWorkspace();
  const { items: all } = useFavorites(workspace.id);
  const state = useTreeState();
  const items = only ? all.filter((item) => only(item, item.kind === "node" ? getNode(state, item.id) : undefined, state)) : all;
  const favorites = useFavoriteActions(workspace.id);
  const files = useFilesState(workspace.id);
  const fileActions = useFileActions();
  const taskFiles = useTaskFiles();
  const { byRoot } = useTeamsByRoot();
  const navigate = useNavigate();
  const search = useSearch({ strict: false }) as { chat?: string };
  const shown = shownFavorites(items, state);

  const treeRef = useRef<HTMLDivElement>(null);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const [menuKey, setMenuKey] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [landing, setLanding] = useState<string | null | undefined>(undefined);
  const currentFocus = focusKey && shown.some((item) => refKey(item) === focusKey) ? focusKey : shown[0] ? refKey(shown[0]) : null;

  function focusRow(key: string | undefined) {
    if (!key) return;
    setFocusKey(key);
    requestAnimationFrame(() => treeRef.current?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(key)}"]`)?.focus());
  }

  function open(item: Favorite) {
    setFocusKey(refKey(item));
    if (openItem?.(item, item.kind === "node" ? getNode(state, item.id) : undefined)) return;
    if (item.kind === "chat") {
      void navigate(at.chat({ id: item.id, title: item.name }));
      return;
    }
    if (item.kind === "routine") {
      void navigate(at.routine({ id: item.id, name: item.name }));
      return;
    }
    const node = getNode(state, item.id);
    if (!node) return;
    if (node.kind === "file" || fileRole(node, state) === "design") {
      fileActions.open(node.id);
      return;
    }
    // A skill opens its page (contracts/skills.md, "The skill page").
    if (fileRole(node, state) === "skill") {
      void navigate(at.skill({ id: node.id, name: node.name }));
      return;
    }
    // A folder (a project too) opens in its teamspace's tree, shown and selected.
    const store = filesStore(workspace.id);
    const ancestors: string[] = [];
    for (let at = node.parentId ? getNode(state, node.parentId) : undefined; at; at = at.parentId ? getNode(state, at.parentId) : undefined) ancestors.push(at.id);
    store.expand([...ancestors, node.id]);
    store.select(node.id);
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[role=tree] [data-node-id="${CSS.escape(node.id)}"]`)?.scrollIntoView?.({ block: "nearest" }),
    );
  }

  function moveBy(item: Favorite, delta: -1 | 1) {
    const index = shown.findIndex((other) => sameRef(other, item));
    const target = shown[index + delta];
    if (!target) return;
    // Up: before the one above. Down: before the one after the next, else last.
    if (delta < 0) favorites.move(item, target);
    else favorites.move(item, shown[index + 2] ?? null);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const key = (event.target as HTMLElement).closest<HTMLElement>("[data-row-key]")?.dataset.rowKey;
    const index = shown.findIndex((item) => refKey(item) === key);
    const item = shown[index];
    if (!item) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      // ⌥↑ and ⌥↓ move the favorite itself.
      if (event.altKey) moveBy(item, event.key === "ArrowUp" ? -1 : 1);
      else {
        const next = shown[index + (event.key === "ArrowUp" ? -1 : 1)];
        if (next) focusRow(refKey(next));
      }
    } else if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      focusRow(refKey(shown[event.key === "Home" ? 0 : shown.length - 1]!));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      open(item);
    } else if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      event.preventDefault();
      openRowMenu(event.target as HTMLElement);
    }
  }

  // Dragging a row: it lands before the row under the pointer's upper half, else after it.
  function onDragOver(event: DragEvent, item: Favorite) {
    if (!dragging || !event.dataTransfer.types.includes(FAVORITE_DRAG_TYPE)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const rect = event.currentTarget.getBoundingClientRect();
    const index = shown.findIndex((other) => sameRef(other, item));
    const before = event.clientY < rect.top + rect.height / 2 ? item : (shown[index + 1] ?? null);
    const beforeKey = before ? refKey(before) : null;
    const from = shown.findIndex((other) => refKey(other) === dragging);
    const unchanged = beforeKey === dragging || (beforeKey === null ? from === shown.length - 1 : shown[from + 1] && refKey(shown[from + 1]!) === beforeKey);
    setLanding(unchanged ? undefined : beforeKey);
  }
  function onDrop(event: DragEvent) {
    const ref = parseRefKey(event.dataTransfer.getData(FAVORITE_DRAG_TYPE));
    if (ref && landing !== undefined) {
      event.preventDefault();
      favorites.move(ref, landing === null ? null : parseRefKey(landing));
    }
    setDragging(null);
    setLanding(undefined);
  }

  const menuItem = menuKey ? shown.find((item) => refKey(item) === menuKey) : undefined;
  const menuIndex = menuItem ? shown.indexOf(menuItem) : -1;

  return (
    <ContextMenu onOpenChange={(open) => !open && setMenuKey(null)}>
      <ContextMenuTrigger
        render={
          <Tree
            ref={treeRef}
            aria-label="Favorites"
            className="relative px-2"
            onKeyDown={onKeyDown}
            onContextMenu={(event) => setMenuKey((event.target as HTMLElement).closest<HTMLElement>("[data-row-key]")?.dataset.rowKey ?? null)}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setLanding(undefined);
            }}
          />
        }
      >
        {shown.map((item) => {
          const key = refKey(item);
          const node = item.kind === "node" ? getNode(state, item.id) : undefined;
          const role = node ? fileRole(node, state) : null;
          const place = favoritePlace(item, node, (rootId) => byRoot.get(rootId)?.name);
          const selected = isSelected
            ? isSelected(item)
            : item.kind === "chat"
              ? search.chat === item.id
              : item.kind === "node" && files.selectedId === item.id;
          return (
            <div key={key} className="relative" onDragOver={(event) => onDragOver(event, item)} onDrop={onDrop}>
              {landing === key ? <DropLine className="-top-px" /> : null}
              <TreeRow
                data-row-key={key}
                tabIndex={currentFocus === key ? 0 : -1}
                selected={selected}
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.setData(FAVORITE_DRAG_TYPE, key);
                  event.dataTransfer.effectAllowed = "move";
                  setDragging(key);
                }}
                onDragEnd={() => {
                  setDragging(null);
                  setLanding(undefined);
                }}
                icon={
                  item.kind === "chat" ? (
                    <HugeiconsIcon icon={Message01Icon} strokeWidth={1.5} aria-hidden />
                  ) : item.kind === "routine" ? (
                    <HugeiconsIcon icon={RepeatIcon} strokeWidth={1.5} aria-hidden />
                  ) : node && role ? (
                    <ItemIcon
                      nodeId={iconNodeId(node, role)}
                      fallback={
                        <NodeIcon
                          name={node.name}
                          mediaType={node.mediaType}
                          role={role}
                          status={node.kind === "file" ? (taskFiles.taskOf(node)?.status ?? null) : null}
                        />
                      }
                    />
                  ) : (
                    <NodeIcon name={item.name} mediaType={item.node?.mediaType} role={item.node?.nodeKind === "folder" ? "folder" : "file"} />
                  )
                }
                onClick={() => open(item)}
                // Where it lives, at the row's right edge, as a chat's time is in Chats; the ··· lies over it on hover.
                trailing={place ? <span className="max-w-28 truncate pl-2 text-xs text-muted-foreground">{place}</span> : null}
                actions={
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label="More"
                    className="flex size-5 shrink-0 items-center justify-center rounded-[4px] text-muted-foreground outline-none hover:bg-sidebar-border hover:text-foreground"
                    onClick={(event) => {
                      event.stopPropagation();
                      openRowMenu(event.currentTarget);
                    }}
                  >
                    <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} className="size-3.5" aria-hidden />
                  </button>
                }
              >
                <span className="truncate">{node ? displayName(node, state) : item.name}</span>
              </TreeRow>
            </div>
          );
        })}
        {landing === null ? <DropLine className="-bottom-px" /> : null}
      </ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        {menuItem ? (
          <>
            <DropdownMenuItem onClick={() => open(menuItem)}>
              <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.5} />
              Open
              <DropdownMenuShortcut>↵</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={menuIndex <= 0} onClick={() => moveBy(menuItem, -1)}>
              <HugeiconsIcon icon={ArrowUp01Icon} strokeWidth={1.5} />
              Move up
              <DropdownMenuShortcut>⌥↑</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuItem disabled={menuIndex >= shown.length - 1} onClick={() => moveBy(menuItem, 1)}>
              <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.5} />
              Move down
              <DropdownMenuShortcut>⌥↓</DropdownMenuShortcut>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => favorites.unstar(menuItem)}>
              <HugeiconsIcon icon={StarOffIcon} strokeWidth={1.5} />
              Remove from Favorites
            </DropdownMenuItem>
          </>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}
