/*
 * Memory in the Guide (contracts/memory.md, "UI contract"; Paper 3VE6-0, 3W7W-0, 3WVW-0): STUB,
 * filled in by the memory screens' work. The guide page imports exactly these names.
 */
import type { GuideGroupSize } from "@/features/guide/guide-group";
import type { GuidePlace } from "./model";
import type { MemorySuggestion } from "./types";

/** Recently remembered: the strip at the top of For Humans. Nothing when nothing was saved this week. */
export function RecentlyRemembered(_props: { workspaceId: string }) {
  return null;
}

/** Ask first's memory suggestions the person may answer, newest first. */
export function useGuideMemorySuggestions(_workspaceId: string): MemorySuggestion[] {
  return [];
}

/** One suggestion's card in the Guide's "Suggested by Otterflo" strip (and the Inbox). */
export function MemorySuggestionCard(_props: { workspaceId: string; item: MemorySuggestion }) {
  return null;
}

/** "What Otterflo remembers" under a part: the workspace's, a teamspace's (its projects after), or the person's own. */
export function PartMemory(_props: { workspaceId: string; workspaceName: string; place: GuidePlace; size?: GuideGroupSize }) {
  return null;
}

/** How many current memories a part holds (the card's folded line); null while loading. */
export function usePartMemoryCount(_workspaceId: string, _place: GuidePlace): number | null {
  return null;
}

/** For Agents: a part's MEMORY.md raw, read only, with Copy (and Edit for the workspace's). */
export function RawPartMemory(_props: { workspaceId: string; place: GuidePlace }) {
  return null;
}
