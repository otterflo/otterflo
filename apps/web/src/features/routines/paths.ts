import { expandId, idFromSlug, workspaceRelativePath } from "@/lib/links";

/*
 * Which Routines page an address shows (contracts/web-addresses.md): the person's own at
 * `/w/{ws}/routines`, the paused ones, a team folder's (`/routines/teams/{name}-{id}`), a new
 * routine (`/routines/new?team=…`), a routine (`/routines/{name}-{id}`) and its editor
 * (`…/edit`). Links come from `at` in lib/links.ts.
 */

export type RoutinesLocation =
  | { view: "yours" }
  | { view: "paused" }
  | { view: "team"; teamId: string }
  | { view: "new" }
  | { view: "routine"; routineId: string }
  | { view: "edit"; routineId: string }
  | { view: "elsewhere" };

function safeDecode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

export function parseRoutinesPath(pathname: string): RoutinesLocation {
  if (!pathname.startsWith("/w/")) return { view: "elsewhere" };
  const parts = workspaceRelativePath(pathname)
    .split("/")
    .filter(Boolean)
    .map((part) => safeDecode(part));
  if (parts[0] !== "routines") return { view: "elsewhere" };
  if (parts.length === 1) return { view: "yours" };
  if (parts[1] === "paused" && parts.length === 2) return { view: "paused" };
  if (parts[1] === "new" && parts.length === 2) return { view: "new" };
  if (parts[1] === "teams") {
    const teamId = idFromSlug(parts[2]);
    return teamId && parts.length === 3 ? { view: "team", teamId } : { view: "elsewhere" };
  }
  const routineId = idFromSlug(parts[1]);
  if (!routineId) return { view: "elsewhere" };
  if (parts.length === 2) return { view: "routine", routineId };
  if (parts.length === 3 && parts[2] === "edit") return { view: "edit", routineId };
  return { view: "elsewhere" };
}

/** The routine whose page or settings are open. */
export const openRoutineId = (location: RoutinesLocation): string | null => (location.view === "routine" || location.view === "edit" ? location.routineId : null);

/** The routines a new one can start as. */
export type TemplateId = "morning-brief" | "watch-folder" | "webhook-task";
const STARTS: readonly (TemplateId | "blank")[] = ["morning-brief", "watch-folder", "webhook-task", "blank"];

/** A new routine's query: its folder, and what its settings start with. Without a start, its page asks what it should do. */
export interface NewRoutineSearch {
  /** Also what the side panel is filtered by (features/side-panel/team-filter.ts). */
  team?: string;
  project?: string;
  /** A routine whose folder it goes in, when nothing says which: the one on screen as the person asked for a new one. */
  from?: string;
  /** `blank`: nothing filled in yet. */
  template?: TemplateId | "blank";
  /** A routine an agent proposed in a chat, to change before it is made; held in ./secret-store.ts. */
  proposal?: string;
}

const uuid = (value: unknown) => (typeof value === "string" ? (expandId(value) ?? undefined) : undefined);

export function validateNewRoutineSearch(search: Record<string, unknown>): NewRoutineSearch {
  const template = STARTS.find((start) => start === search.template);
  const proposal = typeof search.proposal === "string" && /^[a-z0-9-]{1,64}$/i.test(search.proposal) ? search.proposal : undefined;
  return {
    ...(uuid(search.team) ? { team: uuid(search.team) } : {}),
    ...(uuid(search.project) ? { project: uuid(search.project) } : {}),
    ...(uuid(search.from) ? { from: uuid(search.from) } : {}),
    ...(template ? { template } : {}),
    ...(proposal ? { proposal } : {}),
  };
}

/** Which of its starts a routine's page lists. */
export type StartsTab = "all" | "started" | "skipped" | "failed";
const STARTS_TABS: readonly StartsTab[] = ["all", "started", "skipped", "failed"];

/** A routine's page query. A webhook secret never goes in an address (./secret-store.ts). */
export interface RoutineSearch {
  /** What the side panel is filtered by (features/side-panel/team-filter.ts). */
  team?: string;
  /** Its page lists every start, or those of a kind. Without it, only the newest few. */
  tab?: StartsTab;
  /** The start whose run is shown, in place of the newest. */
  run?: string;
}

export function validateRoutineSearch(search: Record<string, unknown>): RoutineSearch {
  const [team, run] = [uuid(search.team), uuid(search.run)];
  const tab = STARTS_TABS.find((each) => each === search.tab);
  return { ...(team ? { team } : {}), ...(tab ? { tab } : {}), ...(run ? { run } : {}) };
}
