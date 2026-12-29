import { useSyncExternalStore } from "react";
import { isNumber, readStored, writeStored } from "@/lib/local-storage";

/*
 * The shape of each design's first artboard, as this device drew it last: its height for its width.
 * With it the wall stands right at once, before a single design was read.
 */

type Ratios = Readonly<Record<string, number>>;

export interface ShapeStore {
  get(): Ratios;
  subscribe(listener: () => void): () => void;
  set(designId: string, ratio: number): void;
}

/** The designs a device remembers. Those it learned first are forgotten first. */
const MOST_REMEMBERED = 500;
/** Shapes come one after the other as a page opens; they are written down together. */
const WRITE_AFTER_MS = 400;

const isRatios = (value: unknown): value is Ratios => typeof value === "object" && value !== null && !Array.isArray(value) && Object.values(value).every(isNumber);

export function createShapeStore(key: string): ShapeStore {
  let ratios = readStored<Ratios>(key, {}, isRatios);
  let writing: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => ratios,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set(designId, ratio) {
      const rounded = Math.round(ratio * 1000) / 1000;
      if (!(rounded > 0) || !Number.isFinite(rounded) || ratios[designId] === rounded) return;
      const { [designId]: _before, ...others } = ratios;
      ratios = Object.fromEntries([...Object.entries(others).slice(1 - MOST_REMEMBERED), [designId, rounded]]);
      writing ??= setTimeout(() => {
        writing = null;
        writeStored(key, ratios);
      }, WRITE_AFTER_MS);
      for (const listener of listeners) listener();
    },
  };
}

const stores = new Map<string, ShapeStore>();

/** The shapes seen in this workspace on this device. */
export function useShapes(workspaceId: string): { ratios: Ratios; learn: ShapeStore["set"] } {
  let store = stores.get(workspaceId);
  if (!store) {
    store = createShapeStore(`otterflo.designs.shapes.${workspaceId}`);
    stores.set(workspaceId, store);
  }
  return { ratios: useSyncExternalStore(store.subscribe, store.get, store.get), learn: store.set };
}
