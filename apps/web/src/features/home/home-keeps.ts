import type { TabsState } from "@/features/files/tabs";
import { filesStore } from "@/features/files/files-store";
import { pruneTabUse, tabUsage } from "@/lib/tab-usage";

/*
 * Home keeps what you open (2026-12-08): a task's page in Tasks and a design in Design (and a file
 * from Search or the Inbox, which already open in Files) also open as a tab in Home, in the
 * background: you stay where you are, and coming back to Home finds them open, the latest one in
 * view. Only opening an item does this, never browsing a list. Home keeps at most 20 file tabs; past
 * that the least recently used tab closes, never the one in view or a file with unsaved changes.
 */

export const HOME_TAB_LIMITS = { files: 20 } as const;

/**
 * The tabs to close to get down to `max`: the least recently used first (never used: oldest),
 * never the tab in view or one `keep` holds on to.
 */
export function tabsToClose(state: TabsState, max: number, lastUsed: (id: string) => number, keep: (id: string) => boolean): string[] {
  const over = state.tabs.length - max;
  if (over <= 0) return [];
  const candidates = state.tabs.filter((id) => id !== state.active && !keep(id)).sort((a, b) => lastUsed(a) - lastUsed(b));
  return candidates.slice(0, over);
}

/** Opens a file (a task's file, a design) as a sticky tab in Home's file panel, and keeps Home within its cap. */
export function keepFileInHome(workspaceId: string, nodeId: string): void {
  const store = filesStore(workspaceId);
  store.openFile(nodeId);
  trimFileTabs(workspaceId);
}

export function trimFileTabs(workspaceId: string): void {
  const store = filesStore(workspaceId);
  const state = store.getSnapshot();
  const usage = tabUsage("files", workspaceId);
  for (const id of tabsToClose(state.tabs, HOME_TAB_LIMITS.files, (id) => usage[id] ?? 0, (id) => Boolean(state.drafts[id]))) store.closeFile(id);
  pruneTabUse("files", workspaceId, store.getSnapshot().tabs.tabs);
}
