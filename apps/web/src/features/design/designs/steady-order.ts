import { useEffect, useMemo, useRef, useState } from "react";
import type { DesignEntry } from "./list";

/*
 * The order of the wall while a person looks at it. Newest first, each save would send its design to the
 * front: with two agents at work the pictures would change places all the time, also under a pointer that
 * is about to click. So the order is taken when the page opens, when another choice is made, and when a
 * design comes or goes, and holds until then. The times under the pictures go on.
 */

/** The designs in the order of `ids`; null when they aren't the same ones any more. */
export function inOrder(designs: readonly DesignEntry[], ids: readonly string[]): DesignEntry[] | null {
  if (designs.length !== ids.length) return null;
  const byId = new Map(designs.map((design) => [design.node.id, design]));
  const ordered = ids.flatMap((id) => byId.get(id) ?? []);
  return ordered.length === ids.length ? ordered : null;
}

/** `view` is what was chosen to show. Another one has an order of its own. */
export function useSteadyOrder(designs: readonly DesignEntry[], view: string): readonly DesignEntry[] {
  // Coming back to the browser's tab is looking anew. Coming back to the window isn't: that click may be on a picture.
  const [visit, setVisit] = useState(0);
  useEffect(() => {
    const look = () => document.visibilityState === "visible" && setVisit((before) => before + 1);
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, []);
  const key = `${visit} ${view}`;
  const kept = useRef<{ key: string; ids: string[] } | null>(null);
  return useMemo(() => {
    const same = kept.current?.key === key ? inOrder(designs, kept.current.ids) : null;
    if (!same) kept.current = { key, ids: designs.map(({ node }) => node.id) };
    return same ?? designs;
  }, [designs, key]);
}
