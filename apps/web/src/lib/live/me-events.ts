import { useEffect, useRef, useSyncExternalStore } from "react";
import { env } from "@/env";
import { isDesktop } from "@/features/desktop/bridge";
import { FetchEvents } from "./fetch-events";

/*
 * The person's event stream (`GET /v1/me/events?only=github,chats`, contracts/git-changes.md,
 * "Events"): one stream per tab, for whoever listens. A changes panel, a Code tab or a pull request
 * page hears GitHub's events while it is open, and polls while the stream is down
 * (`useMeEventsConnected`); the chats hear that someone wrote in one shared with other people
 * (features/chats/others-messages.ts).
 *
 * The stream opens with the first subscriber and closes a few seconds after the last one goes, so
 * moving between two screens that both listen keeps it. A dropped connection is opened again by
 * itself. A refused one asks at once for GitHub's events alone (an API from before the chats had
 * events refuses both together), and when that is refused too, is tried again a minute later.
 * Events that came while it was down aren't replayed: a screen reads again when the stream is back
 * (`connected` turns true).
 */

/** The events of a page's stream. */
export type MeEventType = "github.branch.updated" | "github.changes.updated" | "github.pull.updated" | "github.account.updated" | "chat.messages.updated";

const TYPES: readonly MeEventType[] = ["github.branch.updated", "github.changes.updated", "github.pull.updated", "github.account.updated", "chat.messages.updated"];

/** What a stream asks for, in the order it is tried. */
const ASKS = ["github,chats", "github"] as const;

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

const listeners = new Map<MeEventType, Set<Listener>>();
const statusListeners = new Set<() => void>();
let source: EventSourceLike | null = null;
let connected = false;
let subscribers = 0;
let lingerTimer: ReturnType<typeof setTimeout> | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let factory: EventSourceFactory | null = null;

function defaultFactory(): EventSourceFactory | null {
  if (isDesktop()) return (url) => new FetchEvents(url);
  if (typeof EventSource === "undefined") return null;
  return (url) => new EventSource(url, { withCredentials: true });
}

export function meEventsUrl(apiUrl: string = env.apiUrl, only: (typeof ASKS)[number] = ASKS[0]): string {
  return `${apiUrl}/v1/me/events?only=${only}`;
}

function setConnected(value: boolean) {
  if (connected === value) return;
  connected = value;
  for (const listener of statusListeners) listener();
}

function dispatch(type: MeEventType, raw: string) {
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

function open(only: (typeof ASKS)[number] = ASKS[0]) {
  if (source || retryTimer) return;
  const make = factory ?? defaultFactory();
  if (!make) return;
  const next = make(meEventsUrl(env.apiUrl, only));
  let opened = false;
  source = next;
  next.onopen = () => {
    opened = true;
    setConnected(true);
  };
  next.onerror = () => {
    setConnected(false);
    // Refused (a non-200 answer): it gives up, so ask for less, or try again later ourselves.
    if (next.readyState === CLOSED && source === next) {
      next.close();
      source = null;
      if (!opened && only === ASKS[0]) return open(ASKS[1]);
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
export function subscribeMeEvent(type: MeEventType, listener: Listener): () => void {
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
export function useMeEvent<T = Record<string, unknown>>(type: MeEventType, handler: (data: T) => void): void {
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => subscribeMeEvent(type, (data) => latest.current(data as T)), [type]);
}

/** Whether the stream is up now. */
export function meEventsConnected(): boolean {
  return connected;
}

/** Calls `listener` each time the stream comes up, outside React; returns how to stop. */
export function onMeEventsConnected(listener: () => void): () => void {
  return onStatus(() => connected && listener());
}

function onStatus(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => void statusListeners.delete(listener);
}

/** Whether the stream is up: a screen polls while it isn't. */
export function useMeEventsConnected(): boolean {
  return useSyncExternalStore(
    onStatus,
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
