/*
 * Which layer a click picks (W105), the way Paper and Figma do it:
 *
 * - A click picks the artboard's direct child under the pointer, or the artboard itself.
 * - Once something is selected, a click inside its parent picks among its siblings at that
 *   depth, so after double-clicking into a frame, clicks stay at that level.
 * - An artboard that is picked is dragged from anywhere on it, but a click still picks the layer there.
 * - A double-click goes one level deeper than the selection (into a frame, or into text to edit it).
 * - ⌘-click (Ctrl elsewhere) picks the deepest layer.
 *
 * `chain` is the path under the pointer: the artboard root's oid first, the deepest element last.
 */

export type ParentOf = (oid: string) => string | null;

export function pickTarget(chain: readonly string[], selected: readonly string[], parentOf: ParentOf, deep = false): string | null {
  if (chain.length === 0) return null;
  if (deep) return chain[chain.length - 1]!;
  let best: number | null = null;
  for (const oid of selected) {
    const own = chain.indexOf(oid);
    if (own >= 0) {
      best = Math.max(best ?? -1, own);
      continue;
    }
    // A sibling of the selection: the chain passes through the selected layer's parent.
    const parent = parentOf(oid);
    if (parent === null) continue;
    const at = chain.indexOf(parent);
    if (at >= 0 && at + 1 < chain.length) best = Math.max(best ?? -1, at + 1);
  }
  if (best !== null) return chain[best]!;
  return chain[Math.min(1, chain.length - 1)]!;
}

/** What a press that didn't become a drag picks, and a right click: the artboard being picked doesn't stand in the way. */
export function pickThrough(chain: readonly string[], selected: readonly string[], parentOf: ParentOf, deep = false): string | null {
  return pickTarget(chain, selected.filter((oid) => oid !== chain[0]), parentOf, deep);
}

/** A double-click: one level below the selected layer under the pointer, else what a click picks. */
export function deeperTarget(chain: readonly string[], selected: readonly string[], parentOf: ParentOf): string | null {
  for (const oid of selected) {
    const at = chain.indexOf(oid);
    if (at >= 0) return chain[Math.min(at + 1, chain.length - 1)]!;
  }
  return pickTarget(chain, selected, parentOf);
}

/** The chain from an artboard's root down to `oid`, through `parentOf`. Empty when `oid` isn't there. */
export function chainTo(oid: string, parentOf: ParentOf, limit = 512): string[] {
  const chain: string[] = [];
  let current: string | null = oid;
  while (current !== null && chain.length < limit) {
    chain.unshift(current);
    current = parentOf(current);
  }
  return chain;
}

/** Keeps the selection to the layers that are still there, and drops a layer whose ancestor is selected too. */
export function normalizeSelection(oids: readonly string[], parentOf: ParentOf, exists: (oid: string) => boolean): string[] {
  const kept = [...new Set(oids)].filter(exists);
  const set = new Set(kept);
  return kept.filter((oid) => {
    let parent = parentOf(oid);
    while (parent !== null) {
      if (set.has(parent)) return false;
      parent = parentOf(parent);
    }
    return true;
  });
}
