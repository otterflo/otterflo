import { useSyncExternalStore } from "react";

/*
 * The layer selected in each open design, for the chat beside it: the composer's chip for the
 * design reads "social-posts.design › Headline" while a layer is selected (W105).
 */

export interface DesignFocus {
  /** The layer's name in the Layers panel. */
  label: string;
  artboard: string;
  /** Null when the artboard itself is selected. */
  oid: string | null;
}

const focus = new Map<string, DesignFocus>();
const listeners = new Set<() => void>();
let version = 0;

export function setDesignFocus(nodeId: string, next: DesignFocus | null): void {
  const current = focus.get(nodeId);
  if (!next && !current) return;
  if (next && current && next.label === current.label && next.artboard === current.artboard && next.oid === current.oid) return;
  if (next) focus.set(nodeId, next);
  else focus.delete(nodeId);
  version += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The selected layer of the design `nodeId`, while it is open. */
export function useDesignFocus(nodeId: string | null | undefined): DesignFocus | null {
  useSyncExternalStore(subscribe, () => version);
  return nodeId ? (focus.get(nodeId) ?? null) : null;
}
