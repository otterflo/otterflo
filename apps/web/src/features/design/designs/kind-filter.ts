import { useSyncExternalStore } from "react";
import type { DesignKindRef } from "../kinds/design-kind";
import type { DesignEntry } from "./list";

/*
 * The Designs list's kind tabs (the founder's mock, 2026-12-13): All, UI & graphics, PCB and CAD,
 * each with its count. Design's side panel sets them too ("PCB designs", "CAD models"), so the
 * choice lives here, for this page's life.
 */

export type DesignsFilter = "all" | "ui" | "pcb" | "cad";

export const DESIGNS_FILTERS: ReadonlyArray<{ id: DesignsFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "ui", label: "UI & graphics" },
  { id: "pcb", label: "PCB" },
  { id: "cad", label: "CAD" },
];

/** Whether a design of `kind` shows under `filter`. A design still being read, or of a kind this build doesn't know, is under All only. */
export function inFilter(kind: DesignKindRef | undefined, filter: DesignsFilter): boolean {
  if (filter === "all") return true;
  return kind?.id === filter;
}

export function filterByKind(designs: readonly DesignEntry[], kinds: ReadonlyMap<string, DesignKindRef>, filter: DesignsFilter): DesignEntry[] {
  return designs.filter((design) => inFilter(kinds.get(design.node.id), filter));
}

export function kindCounts(designs: readonly DesignEntry[], kinds: ReadonlyMap<string, DesignKindRef>): Record<DesignsFilter, number> {
  const counts: Record<DesignsFilter, number> = { all: designs.length, ui: 0, pcb: 0, cad: 0 };
  for (const design of designs) {
    const kind = kinds.get(design.node.id)?.id;
    if (kind === "ui" || kind === "pcb" || kind === "cad") counts[kind] += 1;
  }
  return counts;
}

let filter: DesignsFilter = "all";
const listeners = new Set<() => void>();

export function setDesignsFilter(next: DesignsFilter): void {
  if (next === filter) return;
  filter = next;
  for (const listener of listeners) listener();
}

export function useDesignsFilter(): DesignsFilter {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => filter,
    () => filter,
  );
}
