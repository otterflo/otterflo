import { useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@otterflo/ui/components/context-menu";
import { DropdownMenuItem, DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import { AiChat02Icon, Cancel01Icon, Copy01Icon, HistoryIcon, HugeiconsIcon, PinIcon, Link01Icon, SidebarLeftIcon, StarIcon, StarOffIcon, CancelSquareIcon, ArrowDownDoubleIcon, CancelCircleIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { ancestorsOf, getNode } from "@/lib/tree/tree-state";
import { currentLayout } from "@/shell/layout-store";
import { favoriteTarget } from "@/features/side-panel/favorite-target";
import { useFavoriteActions, useFavorites } from "@/features/side-panel/favorites";
import { currentPath, displayName, isDesignNode } from "../display-name";
import { fileLink } from "../explorer";
import { filesStore } from "../files-store";
import { otherTabs, tabsToTheRight, type TabsState } from "../tabs";
import { askAboutFile } from "./ask-about-file";

/*
 * An open file's menu (right click, or the menu key / ⇧F10 on its row), in the list of open files and
 * on the header of the one in view: close it, the others, those below it or all of them; add it to the
 * chat; star it; copy its link or its path in the workspace; show it in the side panel's tree; its
 * version history. Items that don't apply are left out: a database table or a repo's file only closes.
 */

/** The wrapper that opens the menu of the file under the pointer: whatever sits in an element with its `data-tab-id`. */
export function FileTabsMenu({
  tabs,
  children,
  onClose,
  onLeave,
}: {
  tabs: TabsState;
  children: ReactNode;
  /** Closes these files, asking first about unsaved changes. */
  onClose: (ids: string[]) => void;
  /** Something was picked that shows elsewhere: a list this menu opened from can go. */
  onLeave?: () => void;
}) {
  const [tabId, setTabId] = useState<string | null>(null);
  // "Add to chat" hands focus to the composer: the menu mustn't take it back as it closes.
  const toChat = useRef(false);
  const tabOf = (target: EventTarget | null) => (target instanceof Element ? (target.closest<HTMLElement>("[data-tab-id]")?.dataset.tabId ?? null) : null);

  return (
    <ContextMenu>
      <ContextMenuTrigger
        className="contents"
        onContextMenuCapture={(event: MouseEvent) => {
          // Only a file has a menu: what is around it keeps the browser's.
          const id = tabOf(event.target);
          if (!id) {
            event.stopPropagation();
            return;
          }
          setTabId(id);
          toChat.current = false;
        }}
        onKeyDown={(event: KeyboardEvent) => {
          const menuKey = event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);
          // The row in the list, or the name in the header.
          const from = event.target instanceof HTMLElement ? event.target : null;
          if (!menuKey || !from || !tabOf(from)) return;
          event.preventDefault();
          const rect = from.getBoundingClientRect();
          from.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: rect.left, clientY: rect.bottom }));
        }}
      >
        {children}
      </ContextMenuTrigger>
      <ContextMenuContent className="w-56" finalFocus={() => !toChat.current}>
        {tabId ? (
          <TabMenuItems
            id={tabId}
            tabs={tabs}
            onClose={onClose}
            onLeave={onLeave}
            onAddToChat={(nodeId) => {
              toChat.current = true;
              onLeave?.();
              askAboutFile(nodeId);
            }}
          />
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}

function TabMenuItems({ id, tabs, onClose, onLeave, onAddToChat }: { id: string; tabs: TabsState; onClose: (ids: string[]) => void; onLeave?: () => void; onAddToChat: (nodeId: string) => void }) {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const favorites = useFavorites(workspace.id);
  const favoriteActions = useFavoriteActions(workspace.id);
  const node = getNode(state, id) ?? null;
  const others = otherTabs(tabs, id);
  const right = tabsToTheRight(tabs, id);
  const star = node ? favoriteTarget(node, state) : null;
  const starred = star ? favorites.isFavorite({ kind: "node", id: star.id }) : false;

  const copy = (text: string, done: string, failed: string) =>
    void navigator.clipboard
      .writeText(text)
      .then(() => toast.success(done))
      .catch(() => toast.error(failed));

  const showInSidePanel = () => {
    if (!node) return;
    onLeave?.();
    const store = filesStore(workspace.id);
    store.expand(ancestorsOf(state, node.id).map((ancestor) => ancestor.id));
    store.select(node.id);
    const side = currentLayout().sidePanel;
    if (side && !side.open) side.toggle();
    requestAnimationFrame(() => document.querySelector(`[role=treeitem][data-node-id="${CSS.escape(node.id)}"]`)?.scrollIntoView({ block: "nearest" }));
  };

  return (
    <>
      {tabs.preview === id ? (
        <>
          {/* Opened by a single click: keep it, so the next one in the tree doesn't replace it. */}
          <DropdownMenuItem onClick={() => filesStore(workspace.id).keepTab(id)}>
            <HugeiconsIcon icon={PinIcon} strokeWidth={1.5} />
            Keep open
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      ) : null}
      <DropdownMenuItem onClick={() => onClose([id])}>
        <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.5} />
        Close
      </DropdownMenuItem>
      {others.length ? (
        <DropdownMenuItem onClick={() => onClose(others)}>
          <HugeiconsIcon icon={CancelSquareIcon} strokeWidth={1.5} />
          Close others
        </DropdownMenuItem>
      ) : null}
      {right.length ? (
        <DropdownMenuItem onClick={() => onClose(right)}>
          <HugeiconsIcon icon={ArrowDownDoubleIcon} strokeWidth={1.5} />
          Close those below
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem onClick={() => onClose([...tabs.tabs])}>
        <HugeiconsIcon icon={CancelCircleIcon} strokeWidth={1.5} />
        Close all
      </DropdownMenuItem>
      {node ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => onAddToChat(node.id)}
          >
            <HugeiconsIcon icon={AiChat02Icon} strokeWidth={1.5} />
            Add to chat
          </DropdownMenuItem>
          {star ? (
            <DropdownMenuItem onClick={() => favoriteActions.toggle({ kind: "node", id: star.id, name: displayName(star, state) }, starred)}>
              <HugeiconsIcon icon={starred ? StarOffIcon : StarIcon} strokeWidth={1.5} />
              {starred ? "Remove from Favorites" : "Add to Favorites"}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => copy(fileLink(workspace.slug, node), "Link copied", "Couldn't copy the link")}>
            <HugeiconsIcon icon={Link01Icon} strokeWidth={1.5} />
            Copy link
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => copy(currentPath(node, state), "Path copied", "Couldn't copy the path")}>
            <HugeiconsIcon icon={Copy01Icon} strokeWidth={1.5} />
            Copy path
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={showInSidePanel}>
            <HugeiconsIcon icon={SidebarLeftIcon} strokeWidth={1.5} />
            Show in side panel
          </DropdownMenuItem>
          {node.kind === "file" && !isDesignNode(node, state) ? (
            <DropdownMenuItem
              onClick={() => {
                const store = filesStore(workspace.id);
                onLeave?.();
                store.activate(node.id);
                store.openHistory(node.id);
              }}
            >
              <HugeiconsIcon icon={HistoryIcon} strokeWidth={1.5} />
              Version history
            </DropdownMenuItem>
          ) : null}
        </>
      ) : null}
    </>
  );
}
