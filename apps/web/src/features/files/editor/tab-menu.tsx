import { useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@otterflo/ui/components/context-menu";
import { DropdownMenuItem, DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import { AiChat02Icon, Cancel01Icon, Copy01Icon, HistoryIcon, HugeiconsIcon, PinIcon, Link01Icon, SidebarLeftIcon, StarIcon, StarOffIcon, CancelSquareIcon, ArrowRightDoubleIcon, CancelCircleIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { ancestorsOf, getNode } from "@/lib/tree/tree-state";
import { currentLayout } from "@/shell/layout-store";
import { requestAttach } from "@/features/chats/attach-requests";
import { favoriteTarget } from "@/features/side-panel/favorite-target";
import { useFavoriteActions, useFavorites } from "@/features/side-panel/favorites";
import { currentPath, displayName, isDesignNode } from "../display-name";
import { fileLink } from "../explorer";
import { filesStore } from "../files-store";
import { otherTabs, tabsToTheRight, type TabsState } from "../tabs";

/*
 * A file tab's menu (right click, or the menu key / ⇧F10 on a focused tab), as in editors: close
 * it, the others, those to its right or all of them; add it to the chat; star it; copy its link
 * or its path in the workspace; show it in the side panel's tree; its version history. Items that
 * don't apply are left out: a database table's or a repo file's tab only closes.
 */

/** The wrapper around the tabs that opens the menu of the tab under the pointer (each tab sits in a `data-tab-id` span). */
export function FileTabsMenu({
  tabs,
  children,
  onClose,
  onAddToChat,
}: {
  tabs: TabsState;
  children: ReactNode;
  /** Closes these tabs, asking first about unsaved changes. */
  onClose: (ids: string[]) => void;
  /** Shows the chat column, if it's hidden, so the composer is there to take the file. */
  onAddToChat: () => void;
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
          // Only a tab has a menu: the bar's buttons and its empty end keep the browser's.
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
          const tab = event.target instanceof HTMLElement && event.target.getAttribute("role") === "tab" ? event.target : null;
          if (!menuKey || !tab || !tabOf(tab)) return;
          event.preventDefault();
          const rect = tab.getBoundingClientRect();
          tab.dispatchEvent(new window.MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2, clientX: rect.left, clientY: rect.bottom }));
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
            onAddToChat={() => {
              toChat.current = true;
              onAddToChat();
            }}
          />
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}

function TabMenuItems({ id, tabs, onClose, onAddToChat }: { id: string; tabs: TabsState; onClose: (ids: string[]) => void; onAddToChat: () => void }) {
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
          {/* The preview tab (italic): keep it, so the next single click in the tree doesn't replace it. */}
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
          <HugeiconsIcon icon={ArrowRightDoubleIcon} strokeWidth={1.5} />
          Close to the right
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
            onClick={() => {
              onAddToChat();
              requestAttach(node.id);
            }}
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
                store.activate(node.id);
                store.setHistoryOpen(true);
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
