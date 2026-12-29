import type { TreeState } from "@/lib/tree/tree-state";
import { designOrKitOf } from "./brand-kits";

/** The files agents write now (`useAgentActivity().nodes`), by the design or the brand kit they are in. Any other file is left out. */
export function filesOfDesigns(state: TreeState, files: ReadonlySet<string>): ReadonlyMap<string, ReadonlySet<string>> {
  const byDesign = new Map<string, Set<string>>();
  for (const id of files) {
    const design = designOrKitOf(state, id);
    if (design) byDesign.set(design.id, (byDesign.get(design.id) ?? new Set()).add(id));
  }
  return byDesign;
}
