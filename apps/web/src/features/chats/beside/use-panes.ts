import { useMemo, useSyncExternalStore } from "react";
import { panes, type Panes, type PanesInput } from "./panes";

export function onWindowResize(listener: () => void): () => void {
  window.addEventListener("resize", listener);
  return () => window.removeEventListener("resize", listener);
}

/** Who has a part of this window (./panes.ts). Dragging the window's edge draws nothing again until that changes. */
export function usePanes(input: Omit<PanesInput, "width">): Panes {
  const now = () => JSON.stringify(panes({ ...input, width: globalThis.innerWidth ?? 1440 }));
  const found = useSyncExternalStore(onWindowResize, now, now);
  return useMemo(() => JSON.parse(found) as Panes, [found]);
}
