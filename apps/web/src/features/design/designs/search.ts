import type { DesignKindRef } from "../kinds/design-kind";
import { byName, type DesignEntry } from "./list";

/*
 * What the page of designs shows, as its address says it, so Back, a reload and a copied link work and
 * the side panel agrees with the page: `?show=` one kind, `?sort=name`, and `?team=` a team folder
 * (features/side-panel/team-filter.ts).
 */

export type DesignsShown = "all" | "ui" | "pcb" | "cad" | "kits";

/** Each with its name in the menu, and as the page and an empty one call it. */
export const DESIGNS_SHOWN: ReadonlyArray<{ id: DesignsShown; label: string; title: string; none: string }> = [
  { id: "all", label: "All", title: "All designs", none: "designs" },
  { id: "ui", label: "UI & graphics", title: "UI & graphics", none: "UI designs" },
  { id: "pcb", label: "PCB", title: "PCB designs", none: "PCB designs" },
  { id: "cad", label: "CAD", title: "CAD models", none: "CAD models" },
  { id: "kits", label: "Brand kits", title: "Brand kits", none: "brand kits" },
];

export interface DesignsSearch {
  show?: Exclude<DesignsShown, "all">;
  /** Newest first without it. */
  sort?: "name";
  team?: string;
}

export function validateDesignsSearch(search: Record<string, unknown>): DesignsSearch {
  const show = DESIGNS_SHOWN.find((each) => each.id === search.show)?.id;
  return {
    show: show && show !== "all" ? show : undefined,
    sort: search.sort === "name" ? "name" : undefined,
    team: typeof search.team === "string" && /^[A-Za-z0-9-]{1,64}$/.test(search.team) ? search.team : undefined,
  };
}

/** Whether a design of `kind`, or a brand kit, is one of what shows. One still being read, or of a kind this build doesn't know, is in "All" only. */
export function isShown(design: Pick<DesignEntry, "isKit">, kind: DesignKindRef | undefined, shown: DesignsShown): boolean {
  if (shown === "all") return true;
  return design.isKit ? shown === "kits" : kind?.id === shown;
}

/** What shows, in the order the person picked. `designs` come newest first. */
export function pickDesigns(
  designs: readonly DesignEntry[],
  kinds: ReadonlyMap<string, DesignKindRef>,
  { shown, sort, rootId }: { shown: DesignsShown; sort?: DesignsSearch["sort"]; /** Of this team's folder only. */ rootId?: string | null },
): DesignEntry[] {
  const picked = designs.filter((design) => (!rootId || design.node.rootId === rootId) && isShown(design, kinds.get(design.node.id), shown));
  return sort === "name" ? picked.sort(byName) : picked;
}

export function countDesigns(designs: readonly DesignEntry[], kinds: ReadonlyMap<string, DesignKindRef>): Record<DesignsShown, number> {
  const count = (shown: DesignsShown) => designs.filter((design) => isShown(design, kinds.get(design.node.id), shown)).length;
  return { all: designs.length, ui: count("ui"), pcb: count("pcb"), cad: count("cad"), kits: count("kits") };
}
