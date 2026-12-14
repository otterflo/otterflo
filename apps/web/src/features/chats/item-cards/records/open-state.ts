import { useCallback, useState } from "react";
import { readStored, writeStored } from "@/lib/local-storage";

/*
 * Which record rows a person opened, kept per answer on this device (local storage), so a row they
 * opened is still open when they come back to the chat. An answer's list is known by its workspace,
 * its chat and the links in it (an answer has no id where its Markdown draws, and the same answer
 * draws first as a run's text and then as its message: its links don't change). One key holds every
 * list, the newest MAX_LISTS of them.
 */

export const OPEN_RECORDS_KEY = "otterflo.chats.open-records";

/** The most answers whose open rows are kept: the oldest go first. */
export const MAX_LISTS = 200;

/** Open rows by list: each list's rows by `hashText` of their id, newest list last. */
export type OpenRecords = Record<string, string[]>;

export const isOpenRecords = (value: unknown): value is OpenRecords =>
  typeof value === "object" &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every((rows) => Array.isArray(rows) && rows.every((row) => typeof row === "string"));

/** A short, stable hash of some text (FNV-1a, 32 bits, base 36): keys, never anything secret. */
export function hashText(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** A list of records in an answer: its workspace, its chat (`-` outside one) and its links. */
export function recordListKey(workspaceId: string, chatId: string | null | undefined, links: string): string {
  return `${workspaceId}:${chatId ?? "-"}:${hashText(links)}`;
}

/** The rows open in a list, by row hash; undefined when the person never opened or closed one there. */
export function openRowsIn(store: OpenRecords, list: string): readonly string[] | undefined {
  return Object.hasOwn(store, list) ? store[list] : undefined;
}

/**
 * The store with `row` opened or closed in `list`, from the rows open there now (`current`, which
 * counts a row open by default). The list moves to the end, and the oldest lists past `max` go.
 */
export function withRowOpen(store: OpenRecords, list: string, row: string, open: boolean, current: readonly string[], max = MAX_LISTS): OpenRecords {
  const rows = current.filter((candidate) => candidate !== row);
  if (open) rows.push(row);
  const next: OpenRecords = {};
  const kept = Object.keys(store).filter((key) => key !== list);
  for (const key of kept.slice(Math.max(0, kept.length - (max - 1)))) next[key] = store[key]!;
  next[list] = rows;
  return next;
}

export interface OpenRows {
  isOpen: (rowId: string) => boolean;
  setOpen: (rowId: string, open: boolean) => void;
}

/**
 * The open rows of one list. `list` null keeps them for this page only. `openByDefault`: rows are
 * open until the person closes them (an answer with one record row).
 */
export function useOpenRows(list: string | null, openByDefault: boolean): OpenRows {
  const [stored, setStored] = useState<readonly string[] | undefined>(() => (list ? openRowsIn(readStored(OPEN_RECORDS_KEY, {}, isOpenRecords), list) : undefined));
  const [loadedList, setLoadedList] = useState(list);
  if (loadedList !== list) {
    setLoadedList(list);
    setStored(list ? openRowsIn(readStored(OPEN_RECORDS_KEY, {}, isOpenRecords), list) : undefined);
  }
  const isOpen = useCallback((rowId: string) => (stored ? stored.includes(hashText(rowId)) : openByDefault), [stored, openByDefault]);
  const setOpen = useCallback(
    (rowId: string, open: boolean) => {
      const row = hashText(rowId);
      const current = stored ?? (openByDefault ? [row] : []);
      const rows = current.filter((candidate) => candidate !== row).concat(open ? [row] : []);
      setStored(rows);
      if (!list) return;
      // Read the store again: other answers on the page write to it too.
      writeStored(OPEN_RECORDS_KEY, withRowOpen(readStored(OPEN_RECORDS_KEY, {}, isOpenRecords), list, row, open, current));
    },
    [stored, openByDefault, list],
  );
  return { isOpen, setOpen };
}
