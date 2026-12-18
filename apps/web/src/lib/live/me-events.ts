import { useEffect, useRef, useSyncExternalStore } from "react";
import { env } from "@/env";

/*
 * The person's event stream in a browser (`GET /v1/me/events?only=github`, contracts/git-changes.md,
 * "Events"): one stream per tab while a changes panel, a Code tab or a pull request page is open,
 * so they update live, and their own polling while it is down (`useMeEventsConnected`).
 *
 * The stream opens with the first subscriber and closes a few seconds after the last one goes, so
 * moving between two screens that both listen keeps it. EventSource reconnects by itself after a
 * dropped connection; a refused one (an API from before browsers could open it) is tried again a
 * minute later. Events that came while it was down aren't replayed: a screen reads again when the
 * stream is back (`connected` turns true).
 */

/** The events a browser gets: GitHub's only. */
export type GithubMeEventType = "github.branch.updated" | "github.changes.updated" | "github.pull.updated" | "github.account.updated";

const TYPES: readonly GithubMeEventType[] = ["github.branch.updated", "github.changes.updated", "github.pull.updated", "github.account.updated"];

/** After the last subscriber goes, the stream stays this long for the next screen. */
const LINGER_MS = 5_000;
/** A stream the server refused is tried again after this long. */
const RETRY_REFUSED_MS = 60_000;

type Listener = (data: unknown) => void;

interface EventSourceLike {
  readonly readyState: number;
  onopen: ((event: Event) => void) | null;
  onerror: ((event: Event) => void) | null;
  addEventListener(type: string, listener: (event: MessageEvent) => void): void;
  close(): void;
}

type EventSourceFactory = (url: string) => EventSourceLike;

const CLOSED = 2;

const listeners = new Map<GithubMeEventType, Set<Listener>>();
const statusListeners = new Set<() => void>();
let source: EventSourceLike | null = null;
let connected = false;
let subscribers = 0;
let lingerTimer: ReturnType<typeof setTimeout> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let factory: EventSourceFactory | null = null;

function defaultFactory(): EventSourceFactory | null {
  if (typeof EventSource === "undefined") return null;
  return (url) => new EventSource(url, { withCredentials: true });
}

export function meEventsUrl(apiUrl: string = env.apiUrl): string {
  return `${apiUrl}/v1/me/events?only=github`;
}

function setConnected(value: boolean) {
  if (connected === value) return;
  connected = value;
  for (const listener of statusListeners) listener();
}

function dispatch(type: GithubMeEventType, raw: string) {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return;
  }
  for (const listener of [...(listeners.get(type) ?? [])]) {
    try {
      listener(data);
    } catch {
      // One screen's handler never stops another's.
    }
  }
}

function open() {
  if (source || retryTimer) return;
  const make = factory ?? defaultFactory();
  if (!make) return;
  const next = make(meEventsUrl());
  source = next;
  next.onopen = () => setConnected(true);
  next.onerror = () => {
    setConnected(false);
    // Refused (a non-200 answer): EventSource gives up, so try again later ourselves.
    if (next.readyState === CLOSED && source === next) {
      next.close();
      source = null;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        if (subscribers > 0) open();
      }, RETRY_REFUSED_MS);
    }
  };
  for (const type of TYPES) next.addEventListener(type, (event) => dispatch(type, String(event.data ?? "")));
}

function close() {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  source?.close();
  source = null;
  setConnected(false);
}

/** Listens for one type of event outside React; returns how to stop. `useMeEvent` is this in a hook. */
export function subscribeMeEvent(type: GithubMeEventType, listener: Listener): () => void {
  let set = listeners.get(type);
  if (!set) listeners.set(type, (set = new Set()));
  set.add(listener);
  subscribers++;
  if (lingerTimer) {
    clearTimeout(lingerTimer);
    lingerTimer = null;
  }
  open();
  return () => {
    set.delete(listener);
    subscribers--;
    if (subscribers > 0) return;
    lingerTimer = setTimeout(() => {
      lingerTimer = null;
      if (subscribers === 0) close();
    }, LINGER_MS);
  };
}

/** Calls `handler` with each event of `type` for the signed-in person while the component is mounted. */
export function useMeEvent<T = Record<string, unknown>>(type: GithubMeEventType, handler: (data: T) => void): void {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => subscribeMeEvent(type, (data) => latest.current(data as T)), [type]);
}

/** Whether the stream is up now. */
export function meEventsConnected(): boolean {
  return connected;
}

/** Whether the stream is up: a screen polls while it isn't. */
export function useMeEventsConnected(): boolean {
  return useSyncExternalStore(
    (listener) => {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    () => connected,
    () => false,
  );
}

/** Tests: a fake EventSource, and everything forgotten. */
export function setMeEventSourceForTests(make: EventSourceFactory | null): void {
  close();
  if (lingerTimer) clearTimeout(lingerTimer);
  lingerTimer = null;
  listeners.clear();
  subscribers = 0;
  factory = make;
}
