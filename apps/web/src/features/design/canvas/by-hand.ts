import { useSyncExternalStore } from "react";
import { isBoolean, readStored, writeStored } from "@/lib/local-storage";

/*
 * Editing by hand: the tools over the canvas, with the layers and the inspector at its sides. The device
 * keeps it, for every design. It is off at first, because picking, dragging and typing in a text work
 * without any of them.
 */

const KEY = "otterflo.designs.by-hand";

let on: boolean | null = null;
const listeners = new Set<() => void>();

const isOn = (): boolean => (on ??= readStored(KEY, false, isBoolean));

export function editByHand(next: boolean): void {
  if (isOn() === next) return;
  on = next;
  writeStored(KEY, next);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useByHand(): boolean {
  return useSyncExternalStore(subscribe, isOn, isOn);
}

/** What turns it on or off. Someone who can only read has the layers and each one's measures there, to look at. */
export function byHandLabel(on: boolean, canEdit: boolean): string {
  if (canEdit) return on ? "Hide the tools" : "Edit by hand";
  return on ? "Hide layers and details" : "Show layers and details";
}
