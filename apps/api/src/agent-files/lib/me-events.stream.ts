// `GET /v1/me/events` as server-sent events (contracts/agents-anywhere.md, "Keeping them
// current"). Framework-free: the controller passes in the hub's calls.
import type { Request, Response } from 'express';
import { parseLastEventId, sseFrame } from './notify.js';

/** A comment line every so often keeps proxies from closing an idle stream. */
export const PING_MS = 25_000;
/** How long the client waits before it reconnects. */
export const RETRY_MS = 5_000;

export interface MeStreamEvent {
  /** Null for an event that has no number (`MeEventsHub.tell`). */
  id: number | null;
  type: string;
  data: Record<string, unknown>;
}

export interface MeStreamOptions {
  req: Request;
  res: Response;
  /** Calls `listener` with each live event for the person, and `close` when the server stops; returns how to stop. */
  subscribe: (listener: (event: MeStreamEvent) => void, close: () => void) => () => void;
  /** The person's last event number now. */
  lastId: () => Promise<number>;
  /** The events that say "rebuild", for a reconnect that missed some: one `agent-files` per workspace. */
  missed: () => Promise<Array<Omit<MeStreamEvent, 'id'>>>;
  /** The events this stream carries (stream-kinds.ts); every one without it. */
  only?: (type: string) => boolean;
  pingMs?: number;
}

/**
 * Serves a person's events. It starts with the person's last event number (`id:`, no event), so a
 * client always has a Last-Event-ID; a reconnect whose Last-Event-ID isn't that number missed
 * events, and gets `missed()` first. Live events follow, in the order they arrive.
 */
export async function streamMeEvents(options: MeStreamOptions): Promise<void> {
  const { req, res } = options;
  let closed = false;
  let ready = false;
  const queue: MeStreamEvent[] = [];

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  // nginx: pass events through as they come.
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const write = (event: MeStreamEvent) => {
    if (!closed && (!options.only || options.only(event.type))) res.write(sseFrame(event.id, event.type, event.data));
  };
  let unsubscribe = () => undefined as void;
  const ping = setInterval(() => {
    if (!closed) res.write(': ping\n\n');
  }, options.pingMs ?? PING_MS);
  ping.unref?.();
  const finish = () => {
    if (closed) return;
    closed = true;
    unsubscribe();
    clearInterval(ping);
    res.end();
  };
  // Listen first, so nothing published while the stream starts is missed.
  unsubscribe = options.subscribe((event) => (ready ? write(event) : queue.push(event)), finish);
  res.on('close', finish);

  try {
    const last = await options.lastId();
    const given = parseLastEventId(req.header('last-event-id'));
    res.write(`: connected\nretry: ${RETRY_MS}\nid: ${last}\n\n`);
    if (given !== null && given !== last) for (const event of await options.missed()) write({ ...event, id: last });
    ready = true;
    for (const event of queue.splice(0)) write(event);
  } catch {
    finish();
  }
}
