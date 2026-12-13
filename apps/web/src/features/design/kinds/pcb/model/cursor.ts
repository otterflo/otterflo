import type { Point } from "@otterflo/pcb";

/** The pointer's spot on the board, kept out of React state so moving the mouse redraws only the status bar. */
export interface CursorStore {
  get(): Point | null;
  set(point: Point | null): void;
  subscribe(listener: () => void): () => void;
}

export function createCursor(): CursorStore {
  let value: Point | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (point) => {
      if (point === value || (point && value && point[0] === value[0] && point[1] === value[1])) return;
      value = point;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
