import type { Team } from "@/lib/api/types";
import { idFromSlug } from "@/lib/links";
import { isCodeTab } from "@/features/github/format";
import { gitPreview } from "@/features/github/git-preview";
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

// --- a turn's changes and a pull request (contracts/git-changes.md, contracts/pull-request-review.md)

const CHANGES = "changes:";
const PULL = "pull:";

/** A turn's changes in one repo (G1's panel), beside the chat: `changes:<runId>:<turn>:<mountId>`. */
export const changesTabId = (runId: string, turn: number, mountId: string): string => `${CHANGES}${runId}:${turn}:${mountId}`;

export function isChangesTab(id: string | null | undefined): id is string {
  return typeof id === "string" && id.startsWith(CHANGES);
}

export function parseChangesTab(id: string | null | undefined): { runId: string; turn: number; mountId: string } | null {
  if (!isChangesTab(id)) return null;
  const [runId, turn, mountId, ...rest] = id.slice(CHANGES.length).split(":");
  if (!runId || !turn || !mountId || rest.length || !/^[1-9][0-9]{0,8}$/.test(turn)) return null;
  return { runId, turn: Number(turn), mountId };
}

/** A pull request's page (G3, G4), in Home: `pull:<mountId>:<number>`. Its own tab (Files, Checks…) is in its address. */
export const pullTabId = (mountId: string, number: number): string => `${PULL}${mountId}:${number}`;

export function isPullTab(id: string | null | undefined): id is string {
  return typeof id === "string" && id.startsWith(PULL);
}

export function parsePullTab(id: string | null | undefined): { mountId: string; number: number } | null {
  if (!isPullTab(id)) return null;
  const [mountId, number, ...rest] = id.slice(PULL.length).split(":");
  const parsed = pullNumber(number);
  if (!mountId || parsed === null || rest.length) return null;
  return { mountId, number: parsed };
}

/** A pull request's number as an address writes it (`318`), or null. */
export function pullNumber(text: string | null | undefined): number | null {
  return text && /^[1-9][0-9]{0,9}$/.test(text) ? Number(text) : null;
}

/** The pull request page's tabs; Conversation is the page's own address, the others a segment after it. */
export type PullPageTab = "conversation" | "files" | "checks" | "commits";

/** The address segments after `/pulls/{number}`: `files`, `checks`, `commits`. */
export const PULL_PAGE_SEGMENTS = ["files", "checks", "commits"] as const;

/** The pull request page's tab an address segment names: Conversation without one; null for a segment it has no tab for. */
export function pullPageTab(segment: string | null | undefined): PullPageTab | null {
  if (!segment) return "conversation";
  return (PULL_PAGE_SEGMENTS as readonly string[]).includes(segment) ? (segment as PullPageTab) : null;
}

/**
 * The tab and file a pull request's page shows: what its address names (`…/pulls/318/files?path=`)
 * when the address is this pull request's, else Conversation.
 */
export function pullPageAt(
  pull: { mountId: string; number: number },
  address: { repo?: string; number?: string; pullTab?: string; path?: string },
): { tab: PullPageTab; path: string | null } {
  const own = idFromSlug(address.repo) === pull.mountId && pullNumber(address.number) === pull.number;
  return own ? { tab: pullPageTab(address.pullTab) ?? "conversation", path: address.path || null } : { tab: "conversation", path: null };
}

/**
 * Whether an open tab stays once the tree has loaded: a node's while it is there; a database
 * table's, a repo file's, Home and a page's, which aren't nodes, always. The map's old tab goes.
 * A turn's changes and a pull request stay while they are being built in development only
 * (features/github/git-preview.ts).
 */
export function tabStays(id: string, hasNode: (id: string) => boolean): boolean {
  return hasNode(id) || isTableTab(id) || isCodeTab(id) || isHome(id) || isPageTab(id) || ((isChangesTab(id) || isPullTab(id)) && gitPreview());
}
