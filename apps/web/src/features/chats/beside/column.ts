import { useSyncExternalStore, type ReactNode } from "react";
import type { IconSvgElement } from "@otterflo/ui/lib/icons";

/*
 * What the address doesn't say about the chat's column: something a page lent its place to for a
 * moment, and what the pages say about themselves. In memory only.
 */

/** Something in the chat's place for a moment: a page's history. The chat waits behind it. */
export interface Guest {
  title: string;
  /** Before its title. */
  icon?: IconSvgElement;
  content: ReactNode;
  /** It stays when the person goes to another page; without it, it goes with the page that lent the place. */
  stays?: boolean;
}

export interface Column {
  guest: Guest | null;
  /** The page on screen has nothing in it yet, and a line of its own to ask in. */
  emptyPage: boolean;
  /** Home shows something beside a chat without a tab being open: an empty folder's first steps. */
  homeShows: boolean;
}

const NOTHING: Column = { guest: null, emptyPage: false, homeShows: false };

let state = NOTHING;
let emptyPages = 0;
const listeners = new Set<() => void>();

function set(patch: Partial<Column>): void {
  const keys = Object.keys(patch) as (keyof Column)[];
  if (keys.every((key) => patch[key] === state[key])) return;
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

export const column = {
  get: (): Column => state,
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Something else has the chat's place until it is given back. */
  lend: (guest: Guest): void => set({ guest }),
  giveBack: (): void => set({ guest: null }),
  showsInHome: (shows: boolean): void => set({ homeShows: shows }),
  pageIsEmpty: (): (() => void) => {
    emptyPages += 1;
    set({ emptyPage: true });
    return () => {
      emptyPages -= 1;
      if (emptyPages === 0) set({ emptyPage: false });
    };
  },
};

export function useColumn(): Column {
  return useSyncExternalStore(column.subscribe, column.get, column.get);
}

/** For tests. */
export function resetColumn(): void {
  emptyPages = 0;
  state = NOTHING;
}
