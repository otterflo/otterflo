import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { BoxAbout } from "../box-about";
import { column } from "./column";
import { usePlace } from "./use-place";

/*
 * What the next message is about: the thing on the page beside the chat, or the part of it the
 * person pointed at. A page says it with `usePageAbout` and `usePointedAt`, and the message box shows
 * it as a chip. What goes out with the message is only `kind`, `id` and `parts`. A page also says
 * which folder a new chat beside it works in.
 */

/** What a page says it is about, with what only the app needs. What fits the API's limits is cut to them as it goes out. */
export interface About extends BoxAbout {
  /** × on the chip: the page takes its mark away. */
  onClear?: () => void;
}

type Level = "page" | "pointed";

/** One component's word about the page. The one drawn last wins, and a page is drawn before what is on it. */
interface Entry {
  level: Level;
  order: number;
  /** What it says; the same object until its words change. */
  shown: About | null;
  /** As it was drawn last: its × may close over newer state. */
  latest: About | null;
  /** The thing the person took off the chip; it stays off until this says something else. */
  dismissed: string | null;
  /** The folder a new chat beside the page works in. */
  folder: string | null;
}

const entries = new Set<Entry>();
const listeners = new Set<() => void>();
let drawn = 0;
let current: About | null = null;
/** The page's own thing, also after the person took it off the chip. */
let onPage: About | null = null;
let folder: string | null = null;

const thing = (level: Level, about: About): string =>
  // Taken off, a page's own thing stays off for this visit, whatever version of it is on screen.
  level === "page" ? `${about.kind}:${about.id}` : JSON.stringify([about.kind, about.id, about.parts]);

/** What it says, for telling a change from the same thing drawn again. */
const words = (about: About): string => JSON.stringify([about.kind, about.id, about.parts, about.label, about.placeholder]);

function winner(): Entry | null {
  const said = [...entries].filter((entry) => entry.shown && entry.dismissed !== thing(entry.level, entry.shown));
  const first = (level: Level) => said.filter((entry) => entry.level === level).sort((a, b) => b.order - a.order)[0];
  return first("pointed") ?? first("page") ?? null;
}

function tell(): void {
  const next = winner()?.shown ?? null;
  const works = [...entries].filter((entry) => entry.folder).sort((a, b) => b.order - a.order)[0]?.folder ?? null;
  const its = [...entries].filter((entry) => entry.level === "page" && entry.shown).sort((a, b) => b.order - a.order)[0]?.shown ?? null;
  if (next === current && works === folder && its === onPage) return;
  current = next;
  onPage = its;
  folder = works;
  for (const listener of listeners) listener();
}

function say(entry: Entry, about: About | null, worksIn: string | null = null): void {
  entry.folder = worksIn;
  entry.latest = about;
  entry.shown = about && { ...about, onClear: () => entry.latest?.onClear?.() };
  // Taken off, a thing stays off until something else had its place: that was another visit.
  if (!about || entry.dismissed !== thing(entry.level, about)) entry.dismissed = null;
  entries.add(entry);
  tell();
}

const entryOf = (level: Level): Entry => ({ level, order: ++drawn, shown: null, latest: null, dismissed: null, folder: null });

const about = {
  get: (): About | null => current,
  page: (): About | null => onPage,
  folder: (): string | null => folder,
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** Takes off what the person pointed at, else the page's own thing for this visit. */
  clear: (): void => {
    const entry = winner();
    if (!entry?.shown) return;
    const onClear = entry.latest?.onClear;
    entry.dismissed = thing(entry.level, entry.shown);
    tell();
    onClear?.();
  },
};

function useSaid(level: Level, value: About | null, worksIn: string | null = null): void {
  const entry = useRef<Entry>(null!);
  entry.current ??= entryOf(level);
  const said = value && words(value);
  useEffect(() => say(entry.current, value, worksIn), [said, worksIn]);
  useEffect(() => {
    entry.current.latest = value;
  });
  useEffect(() => {
    const mine = entry.current;
    return () => {
      entries.delete(mine);
      tell();
    };
  }, []);
}

/**
 * The thing this page is about: the file, the task, the design. Null while there is none, or it still
 * loads. And the folder a new chat beside it works in until the person picks another: a team's root or
 * a project's folder, by its node id. A list says only that: the team it is filtered by.
 */
export function usePageAbout(value: About | null, folderId?: string | null): void {
  useSaid("page", value, folderId ?? null);
}

/** What the person pointed at on it, which wins over the page's own thing. Null when nothing is. */
export function usePointedAt(value: About | null): void {
  useSaid("pointed", value);
}

/** What the next message is about, for the message box, and how to take it off. A chat alone is about nothing on a page. */
export function useAbout(): { about: About | null; clear: () => void } {
  const said = useSyncExternalStore(about.subscribe, about.get, about.get);
  const beside = usePlace().page;
  return useMemo(() => ({ about: beside ? said : null, clear: about.clear }), [said, beside]);
}

/**
 * The thing on the page beside the chat, also after the person took it off the message box: what stands
 * there whole, the chat draws small. Null for a chat alone.
 */
export function usePageThing(): About | null {
  const said = useSyncExternalStore(about.subscribe, about.page, about.page);
  return usePlace().page ? said : null;
}

/** The folder a new chat works in, as the page beside it says. */
export function useChatFolder(): string | null {
  const said = useSyncExternalStore(about.subscribe, about.folder, about.folder);
  return usePlace().page ? said : null;
}

/**
 * For a page with nothing in it yet, which has its own line to ask in: a new chat that came beside
 * it by itself isn't drawn there. One the person opens is.
 */
export function useEmptyPage(empty = true): void {
  useEffect(() => (empty ? column.pageIsEmpty() : undefined), [empty]);
}

/** For tests, and nothing else. */
export const aboutForTests = {
  get: about.get,
  page: about.page,
  folder: about.folder,
  clear: about.clear,
  entry: entryOf,
  say,
  leave: (entry: Entry): void => {
    entries.delete(entry);
    tell();
  },
  reset: (): void => {
    entries.clear();
    current = null;
    onPage = null;
    folder = null;
  },
};
