import { useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { HistoryIcon } from "@otterflo/ui/lib/icons";
import { column, useColumn, type Guest } from "@/features/chats/beside/column";
import { CHAT_WIDTH, frameNow, panes } from "@/features/chats/beside/panes";
import { ThingHistory, type ThingChange, type ThingChanges, type ThingHistoryProps } from "./thing-history";

/*
 * The History of the thing a page shows: the list has the chat's place, which waits behind it, and the
 * page shows the change that is picked. In a window too narrow for both, the list goes when a change is
 * picked, and that change leads back to it. It goes with the page it belongs to.
 */

/** Whether a thing's History is open, and at which change. */
export interface HistoryState {
  open: boolean;
  /** The key of the change that was picked. Null, or one that isn't there: the newest. */
  picked: string | null;
  /** Without a key: when the change was made that it opened at (`openHistoryAt`). */
  moment?: string | null;
  /** It opens for one change, as from a link to it. Where there is room for one of the two, that change shows and not the list. */
  forOne?: boolean;
  /** Opens it, or picks a change. Without a key at the newest. */
  show: (key?: string | null) => void;
  close: () => void;
}

/** The History another page asked for, and until when it is waited for: what it leads to may never open. */
let asked: { thing: string; moment: string; until: number } | null = null;
const WAITS_MS = 10_000;

/**
 * Has a thing open with its History, at the change that was made at this moment. For a link from another
 * page, right before it opens the thing: a design, a routine. A file has its version in its address.
 */
export function openHistoryAt(thing: string, moment: string): void {
  asked = { thing, moment, until: Date.now() + WAITS_MS };
}

/** For a page that keeps it itself. `thing` is its id: the next thing opens without the History of the last. */
export function useHistoryState(thing: string): HistoryState {
  const [at, setAt] = useState<{ thing: string; picked: string | null; moment?: string } | null>(() =>
    asked?.thing === thing && Date.now() < asked.until ? { thing, picked: null, moment: asked.moment } : null,
  );
  useEffect(() => {
    if (asked?.thing === thing) asked = null;
  }, [thing]);
  const open = at !== null && at.thing === thing;
  const show = useCallback((key?: string | null) => setAt({ thing, picked: key ?? null }), [thing]);
  const close = useCallback(() => setAt((now) => (now?.thing === thing ? null : now)), [thing]);
  return useMemo(() => {
    const moment = open ? (at.moment ?? null) : null;
    return { open, picked: open ? at.picked : null, moment, forOne: moment !== null, show, close };
  }, [open, at, show, close]);
}

export interface ShownHistory<Change extends ThingChange> {
  /** The change the page shows, in the place of what it shows else. Null: History is closed, or still loads. */
  change: Change | null;
  /** Set where the list isn't beside the page: leads back to it. */
  onBack?: () => void;
}

/**
 * Lends the chat's place to the list while History is open, and says which change the page shows. Read
 * the changes only while it is open.
 */
export function useThingHistory<Change extends ThingChange>(
  { open, picked, moment = null, forOne = false, show, close }: HistoryState,
  { history, line, empty, box }: Pick<ThingHistoryProps<Change>, "history" | "line" | "empty"> & { /** The line to ask in, under the list. */ box?: (change: Change) => ReactNode },
): ShownHistory<Change> {
  const change = open ? changeAt(history, picked, moment) : null;
  /** The list is away, for the change it led to. */
  const [away, setAway] = useState(false);
  const [wasOpen, setWasOpen] = useState(false);
  if (open !== wasOpen) {
    setWasOpen(open);
    setAway(open && forOne && coversPage());
  }

  const list = !open || away ? null : (
    <ThingHistory
      history={history}
      selected={change?.key ?? null}
      onSelect={(key) => {
        show(key);
        if (coversPage()) setAway(true);
      }}
      line={line}
      empty={empty}
      box={change && box?.(change)}
    />
  );
  useLentPlace(list, close);
  useClosesWithPage(open ? close : null);
  useCursorBack(open);
  // Once the list is really gone: until then the page under it is out of the cursor's reach.
  const isAlone = useColumn().guest === null;
  return { change, onBack: away && isAlone ? () => setAway(false) : undefined };
}

/**
 * The change with this key, else the one that was made at this moment, else the newest. A change has the
 * time of its last save, so the one a moment is in is the oldest that isn't over before it.
 */
export function changeAt<Change extends ThingChange>({ changes }: Pick<ThingChanges<Change>, "changes">, key: string | null, moment: string | null = null): Change | null {
  if (!changes) return null;
  const then = Date.parse(moment ?? "");
  const byMoment = Number.isNaN(then) ? undefined : (changes.find(({ at }) => Date.parse(at) === then) ?? changes.findLast(({ at }) => Date.parse(at) >= then));
  return changes.find((change) => change.key === key) ?? byMoment ?? changes[0] ?? null;
}

/** The cursor goes back to the clock, or what else opened it, when what it was in went away with the change. */
function useCursorBack(open: boolean): void {
  const opener = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (open) {
      opener.current = document.activeElement;
      return;
    }
    const before = opener.current;
    opener.current = null;
    if (before instanceof HTMLElement && before.isConnected && (document.activeElement === null || document.activeElement === document.body)) before.focus({ preventScroll: true });
  }, [open]);
}

/** The list lies over the page: there is no room for the two side by side. */
const coversPage = () => panes({ ...frameNow(), chatWidth: CHAT_WIDTH.default, chat: true, page: true }).covered;

/** What a lent place shows. It draws itself anew when that changes, so the chat's own column needn't. */
interface Slot {
  get: () => ReactNode;
  set: (content: ReactNode) => void;
  subscribe: (listener: () => void) => () => void;
}

function newSlot(): Slot {
  let content: ReactNode = null;
  const listeners = new Set<() => void>();
  return {
    get: () => content,
    set(next) {
      if (next === content) return;
      content = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const InSlot = ({ slot }: { slot: Slot }) => useSyncExternalStore(slot.subscribe, slot.get, slot.get);

/**
 * Puts the list in the chat's place while there is one, and takes it away with the page. `onClosed`:
 * the person gave the place back, by ×, by Escape, or by asking the chat.
 */
function useLentPlace(content: ReactNode | null, onClosed: () => void): void {
  const { guest } = useColumn();
  const [slot] = useState(newSlot);
  const lent = useRef<Guest | null>(null);
  const closed = useRef(onClosed);
  // What is lent while a page is still on its way in would go with the page before it. The first page has none before it.
  const arrived = useRouterState({ select: ({ location, resolvedLocation }) => !resolvedLocation || resolvedLocation.pathname === location.pathname });
  const isOn = content !== null && arrived;

  useLayoutEffect(() => {
    closed.current = onClosed;
    if (content !== null) slot.set(content);
  });

  useEffect(() => {
    if (!isOn) return;
    const mine: Guest = { title: "History", icon: HistoryIcon, content: <InSlot slot={slot} /> };
    lent.current = mine;
    column.lend(mine);
    return () => {
      lent.current = null;
      if (column.get().guest === mine) column.giveBack();
    };
  }, [isOn, slot]);

  useEffect(() => {
    if (!lent.current || column.get().guest === lent.current) return;
    lent.current = null;
    closed.current();
  }, [guest]);
}

/** A page that goes closes its History, also where the state outlives the page (features/files/files-store.ts). */
function useClosesWithPage(close: (() => void) | null): void {
  const latest = useRef(close);
  latest.current = close;
  const pages = useRef(0);
  useEffect(() => {
    pages.current += 1;
    return () => {
      pages.current -= 1;
      // Development takes every page away once and puts it back at once.
      queueMicrotask(() => {
        if (pages.current === 0) latest.current?.();
      });
    };
  }, []);
}
