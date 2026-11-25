// Serves a design's events as server-sent events (contracts/design.md, "Agent activity"), the way
// runs/lib/run-events.stream.ts serves a run's. Framework-free.
import type { Response } from 'express';
import { type DesignEvent, HEARTBEAT_MS, sseFrame } from './design-events.js';

export interface DesignEventStreamOptions {
  res: Response;
  /** Calls `listener` with each live event until the returned function is called. */
  subscribe: (listener: (event: DesignEvent, raw: string) => void) => () => void;
  /** The events to replay, oldest first, with each one's text as published. */
  recent: () => Promise<Array<{ event: DesignEvent; raw: string }>>;
  heartbeatMs?: number;
}

/**
 * Replays the recent events, then streams live ones until the client goes away, with a heartbeat
 * comment every 15 s. Live events that arrive during the replay are held and sent after it, and an
 * event already replayed isn't sent twice.
 */
export async function streamDesignEvents(options: DesignEventStreamOptions): Promise<void> {
  const { res } = options;
  let closed = false;
  let replaying = true;
  const held: Array<{ event: DesignEvent; raw: string }> = [];
  const sent = new Set<string>();

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  // nginx: pass events through as they come.
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  res.write(': connected\n\n');

  const send = ({ event, raw }: { event: DesignEvent; raw: string }) => {
    if (closed) return;
    const eventId = (event as { id?: unknown }).id;
    const key = typeof eventId === 'string' ? `id:${eventId}` : `raw:${raw}`;
    if (sent.has(key)) return;
    sent.add(key);
    // Only the replay can repeat a live event; forget old ones so a long stream holds little.
    if (sent.size > 500) sent.clear();
    res.write(sseFrame(event));
  };

  // Listen first, so nothing published during the replay is missed.
  const unsubscribe = options.subscribe((event, raw) => {
    if (replaying) held.push({ event, raw });
    else send({ event, raw });
  });
  const heartbeat = setInterval(() => {
    if (!closed) res.write(': ping\n\n');
  }, options.heartbeatMs ?? HEARTBEAT_MS);
  const finish = () => {
    if (closed) return;
    closed = true;
    unsubscribe();
    clearInterval(heartbeat);
    res.end();
  };
  res.on('close', finish);

  try {
    for (const item of await options.recent()) send(item);
  } catch {
    // The replay is a convenience: live events still flow without it.
  }
  replaying = false;
  for (const item of held.splice(0)) send(item);
}
