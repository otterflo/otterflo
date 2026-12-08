import { useEffect } from "react";
import { isNumber, useStoredState } from "@/lib/local-storage";

/*
 * The new dot (contracts/side-panel.md, "The side panel in the web app", 5): a collapsed section
 * with something new inside since it was last open shows a small primary dot. Each section says
 * what its newest thing is, as a time in milliseconds (a chat's last message, a favorite starred,
 * a change in a teamspace); this device remembers the newest it showed while open. Kept on the
 * device, not in UI settings.
 */

/** Whether a collapsed section has news: something newer than what it showed while open. */
export function hasNews(collapsed: boolean, latest: number | null, seen: number | null): boolean {
  return collapsed && latest !== null && seen !== null && latest > seen;
}

/** The section's dot: true while it is collapsed with something new inside. */
export function useNewDot(workspaceId: string, sectionId: string, collapsed: boolean, latest: number | null): boolean {
  const [seen, setSeen] = useStoredState<number>(`otterflo.sidePanel.seen.${workspaceId}.${sectionId}`, -1, isNumber);
  // While open, everything in it counts as seen; the first look also sets where "new" starts.
  useEffect(() => {
    if (latest === null) return;
    if (!collapsed || seen < 0) {
      if (latest !== seen) setSeen(latest);
    }
  }, [collapsed, latest, seen, setSeen]);
  return hasNews(collapsed, latest, seen < 0 ? null : seen);
}
