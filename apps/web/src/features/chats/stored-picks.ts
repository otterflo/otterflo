import { useCallback, useEffect, useRef, useState } from "react";
import { readStored, writeStored } from "@/lib/local-storage";

/*
 * What a person picks in a message box and this device keeps: the agent, each agent's model, where
 * runs go, the favorites, each chat's mode and Private files. More than one box can be on screen at
 * once (Home's, or a small one at a thing on a page, beside a chat's), each with a copy of its own.
 * So a pick is told to the other boxes: it shows in all of them, and the next pick in one of them
 * doesn't write over it. And it is stored as it is made, not once it is drawn: a box that closes
 * because its message made the chat has kept that chat's mode by then.
 */

const boxes = new Map<string, Set<(picks: never) => void>>();

/** Hears what other boxes pick under `key`; the answer stops it. */
export function hearPicks<T>(key: string, hear: (picks: T) => void): () => void {
  const hearing = boxes.get(key) ?? new Set();
  boxes.set(key, hearing.add(hear));
  return () => void hearing.delete(hear);
}

/** Tells every box but `own` what is picked under `key` now. */
export function tellPicks<T>(key: string, picks: T, own?: (picks: T) => void): void {
  for (const hear of boxes.get(key) ?? []) if (hear !== own) (hear as (picks: T) => void)(picks);
}

export interface KeptPicks<T> {
  read: () => T;
  write: (picks: T) => void;
  /** Another box changed them. */
  onOther?: () => void;
}

/** The picks kept under `key`, the same in every box on screen. */
export function usePicks<T>(key: string, { read, write, onOther }: KeptPicks<T>): [T, (change: (previous: T) => T) => void] {
  const [picks, setPicks] = useState(read);
  // A new key (another workspace) reads its own.
  const [loadedKey, setLoadedKey] = useState(key);
  if (loadedKey !== key) {
    setLoadedKey(key);
    setPicks(read());
  }
  const box = useRef({ key, picks, onOther });
  box.current = { key, picks, onOther };

  const hear = useCallback((next: T) => {
    box.current.picks = next;
    setPicks(next);
    box.current.onOther?.();
  }, []);
  useEffect(() => {
    // Another box can pick between this one's first draw and now, when it starts to hear: a message
    // sent there was answered as this one opened. What is stored by now is what counts.
    const kept = read();
    if (JSON.stringify(kept) !== JSON.stringify(box.current.picks)) hear(kept);
    // The value it starts with is stored too, as `useStoredState` does.
    write(kept);
    return hearPicks(key, hear);
  }, [key, hear]);

  const change = useCallback(
    (make: (previous: T) => T) => {
      // A message can come back after its box closed, or went to another workspace: its pick is added
      // to what is stored by then, not to what the box knew when it left.
      const next = make(boxes.get(key)?.has(hear) ? box.current.picks : read());
      write(next);
      if (box.current.key === key) {
        box.current.picks = next;
        setPicks(next);
      }
      tellPicks(key, next, hear);
    },
    // `read` and `write` are the key's own.
    [key, hear],
  );
  return [picks, change];
}

/** `useStoredState` for a pick: the same in every box on screen. */
export function useStoredPick<T>(
  key: string,
  fallback: T,
  isValid: (value: unknown) => value is T,
  onOther?: () => void,
): [T, (value: T | ((previous: T) => T)) => void] {
  const [value, change] = usePicks<T>(key, { read: () => readStored(key, fallback, isValid), write: (next) => writeStored(key, next), onOther });
  const set = useCallback((next: T | ((previous: T) => T)) => change((previous) => (typeof next === "function" ? (next as (previous: T) => T)(previous) : next)), [change]);
  return [value, set];
}
