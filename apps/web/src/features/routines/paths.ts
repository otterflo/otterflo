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

/** The templates a new routine can start from (W48's empty state). */
export type TemplateId = "morning-brief" | "watch-folder" | "webhook-task";
export const TEMPLATE_IDS: readonly TemplateId[] = ["morning-brief", "watch-folder", "webhook-task"];

/** A new routine's query: its folder, and a template or an agent's proposal to start from. */
export interface NewRoutineSearch {
  team?: string;
  project?: string;
  template?: TemplateId;
  /** A routine an agent proposed in a chat (W53's "Edit in full"), held in ./proposal-store.ts. */
  proposal?: string;
}

const uuid = (value: unknown) => (typeof value === "string" ? (expandId(value) ?? undefined) : undefined);

export function validateNewRoutineSearch(search: Record<string, unknown>): NewRoutineSearch {
  const template = TEMPLATE_IDS.includes(search.template as TemplateId) ? (search.template as TemplateId) : undefined;
  const proposal = typeof search.proposal === "string" && /^[a-z0-9-]{1,64}$/i.test(search.proposal) ? search.proposal : undefined;
  return {
    ...(uuid(search.team) ? { team: uuid(search.team) } : {}),
    ...(uuid(search.project) ? { project: uuid(search.project) } : {}),
    ...(template ? { template } : {}),
    ...(proposal ? { proposal } : {}),
  };
}

/** A routine's page query: the firings tab. A webhook secret never goes in an address (./secret-store.ts). */
export interface RoutineSearch {
  tab?: "all" | "started" | "skipped" | "failed";
}

export function validateRoutineSearch(search: Record<string, unknown>): RoutineSearch {
  const tab = search.tab;
  return tab === "started" || tab === "skipped" || tab === "failed" ? { tab } : {};
}
