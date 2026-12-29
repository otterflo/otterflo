import type { Team } from "@/lib/api/types";
import { isCodeTab } from "@/features/github/format";
import { isTableTab } from "@/features/sources/table-tab";
import { isHome } from "./home/home-tab";

/*
 * Pages that open as tabs in Home's workbench, so the chat stays beside them (the founder,
 * 2026-12-08): the Guide (`/w/{ws}/guide`) and a teamspace's page (`/w/{ws}/teamspaces/{name}-{id}`).
 * Tabs are node ids; these tab ids aren't UUIDs, so the files store keeps them like any tab, as it
 * keeps a database table's (features/sources/table-tab.ts). Plain functions, tested without a DOM.
 */

export const GUIDE_TAB_ID = "guide:workspace";
const TEAMSPACE = "teamspace:";

export const isGuideTab = (id: string | null | undefined): boolean => id === GUIDE_TAB_ID;

/** A teamspace page's tab id. */
export const teamspaceTabId = (teamId: string): string => `${TEAMSPACE}${teamId}`;

/** The teamspace a tab id names, or null for any other tab. */
export function teamspaceOfTab(id: string | null | undefined): string | null {
  if (!id?.startsWith(TEAMSPACE)) return null;
  const teamId = id.slice(TEAMSPACE.length);
  return teamId || null;
}

/** The Guide's tab or a teamspace page's: a page, not a node. */
export const isPageTab = (id: string | null | undefined): boolean => isGuideTab(id) || teamspaceOfTab(id) !== null;

/** What the chat's context chip offers beside a page tab: a teamspace's folder; nothing for the Guide. */
export function pageTabContext(id: string | null | undefined, teams: readonly Pick<Team, "id" | "name" | "rootId">[]): { nodeId: string; name: string; path: string } | null {
  const teamId = teamspaceOfTab(id);
  if (!teamId) return null;
  const team = teams.find((each) => each.id === teamId);
  return team ? { nodeId: team.rootId, name: team.name, path: `/${team.name}` } : null;
}

/**
 * Whether an open tab stays once the tree has loaded: a node's while it is there; a database
 * table's, a repo file's, Home and a page's, which aren't nodes, always. The map's old tab goes, and
 * those of code changes: their pages are in Code.
 */
export function tabStays(id: string, hasNode: (id: string) => boolean): boolean {
  return hasNode(id) || isTableTab(id) || isCodeTab(id) || isHome(id) || isPageTab(id);
}

/** What an empty box says that asks in a team folder. */
export const askOfTeam = (name: string): string => `What should ${name} get done?`;
