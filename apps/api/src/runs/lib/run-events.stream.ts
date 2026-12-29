import type { Request, Response } from 'express';
import { FINAL_EVENT_TYPES, INTERNAL_EVENT_TYPES, sseFrame, type StoredRunEvent } from './run-events.js';
import type { RunEventsHub } from '../services/run-events.hub.js';

/** Events read from the table per query. */
export const REPLAY_PAGE = 500;
/** A comment line every so often keeps proxies from closing an idle stream. */
const PING_MS = 25_000;

export interface RunEventStreamOptions {
  req: Request;
  res: Response;
  runId: string;
  /** The last `seq` the client has; 0 replays everything. */
  since: number;
  /** Stored events after `seq`, oldest first, at most REPLAY_PAGE. */
  load: (afterSeq: number) => Promise<StoredRunEvent[]>;
  /** Whether the run's last event is stored. */
  isEnded: () => Promise<boolean>;
  hub: RunEventsHub;
  /**
   * What this reader sees of each event, called once per event in order (a shared chat's hidden
   * parts). It keeps the event's `seq`. Without it, events go out as stored.
   */
  transform?: (event: StoredRunEvent) => Promise<StoredRunEvent>;
  /**
   * Asked with each ping: whether the reader may still see the run. When they may not (its task went
   * into someone's Private with its folder, or they left the chat), the stream ends.
   */
  allowed?: () => Promise<boolean>;
  pingMs?: number;
}

/**
 * Serves a run's events as server-sent events: first every stored event after `since`, then new
 * ones as they are stored, in order and without gaps. The stream ends after the run's last event
 * (`run.finished` or `run.failed`); clients reconnect with `?since=<last seq>` or Last-Event-ID.
 */
export async function streamRunEvents(options: RunEventStreamOptions): Promise<void> {
  const { res, runId, load, isEnded, hub, allowed = async () => true } = options;
  let lastSeq = options.since;
  let closed = false;
  let busy = false;
  const queue: StoredRunEvent[] = [];

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  // nginx: pass events through as they come.
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  res.write(': connected\n\n');

  const finish = () => {
    if (closed) return;
    closed = true;
    unsubscribe();
    clearInterval(ping);
    res.end();
  };

  const send = async (event: StoredRunEvent) => {
    if (closed || event.seq <= lastSeq) return;
    // The API's own events (`view.roots`) never reach a client: their numbers are skipped.
    if (INTERNAL_EVENT_TYPES.includes(event.type)) {
      if (options.transform) await options.transform(event);
      if (!closed && event.seq > lastSeq) lastSeq = event.seq;
      return;
    }
    const shown = options.transform ? await options.transform(event) : event;
    // The stream may have closed, or caught up past this event, while it was worked out.
    if (closed || event.seq <= lastSeq) return;
    res.write(sseFrame({ ...shown, seq: event.seq }));
    lastSeq = event.seq;
    if ((FINAL_EVENT_TYPES as readonly string[]).includes(event.type)) finish();
  };

  const catchUp = async () => {
    for (;;) {
      const page = await load(lastSeq);
      for (const event of page) await send(event);
      if (closed || page.length < REPLAY_PAGE) return;
    }
  };

  /** Live events go out in order; a gap (a dropped live message) is filled from the table first. */
  const drain = async () => {
    if (busy || closed) return;
    busy = true;
    try {
      while (queue.length && !closed) {
        const event = queue.shift()!;
        if (event.seq <= lastSeq) continue;
        // A gap, or an event that came without part of it (`reload`): the table has it whole.
        if (event.seq > lastSeq + 1 || event.reload) await catchUp();
        await send(event);
      }
    } catch {
      finish();
    } finally {
      busy = false;
    }
  };

  // Listen first, so nothing stored during the replay is missed.
  const unsubscribe = hub.subscribe(runId, (event) => {
    queue.push(event);
    void drain();
  });
  const ping = setInterval(() => {
    if (closed || busy) return;
    res.write(': ping\n\n');
    // Also a safety net for live messages pub/sub dropped.
    busy = true;
    allowed()
      .then(async (still) => {
        if (!still) return finish();
        await catchUp();
        if (!closed && (await isEnded())) {
          await catchUp();
          finish();
        }
      })
      .catch(() => finish())
      .finally(() => {
        busy = false;
        void drain();
      });
  }, options.pingMs ?? PING_MS);
  // The response closes when the client goes away (or when the stream ends).
  res.on('close', finish);

  busy = true;
  try {
    await catchUp();
    // A run that already ended, with nothing newer than `since`: say nothing more.
    if (!closed && (await isEnded())) {
      await catchUp();
      finish();
    }
  } catch {
    finish();
  } finally {
    busy = false;
  }
  void drain();
}
