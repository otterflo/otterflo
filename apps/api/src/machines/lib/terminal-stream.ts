// A sign-in terminal as server-sent events (contracts/agent-runs.md, "Endpoints"): `output`
// `{ data }`, then `ended` `{ reason, signIn }`, after which the stream ends. Between API instances
// the same events go as lines of JSON ("Several API instances"). Framework-free.
import type { Request, Response } from 'express';
import type { TerminalEvent } from '../services/machine-terminals.service.js';

/** A comment line (or an empty one, between instances) every so often keeps a quiet stream open. */
export const PING_MS = 25_000;

export function terminalFrame(event: TerminalEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`;
}

export function terminalLine(event: TerminalEvent): string {
  return `${JSON.stringify(event)}\n`;
}

/** How a stream is written: server-sent events for the person, lines of JSON for another instance. */
export type TerminalWire = 'events' | 'lines';

/**
 * Serves one stream of one terminal until it ends or its reader leaves. Nothing is kept.
 * `subscribe` gets each event's listener, and `close`, which ends the stream with no `ended`
 * event: the web app then connects again, and finds the terminal or hears that it ended.
 */
export function streamTerminal(
  req: Request,
  res: Response,
  subscribe: (listener: (event: TerminalEvent) => void, close: () => void) => () => void,
  pingMs = PING_MS,
  wire: TerminalWire = 'events',
): void {
  res.status(200);
  res.setHeader('Content-Type', wire === 'events' ? 'text/event-stream; charset=utf-8' : 'application/x-ndjson');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Connection', 'keep-alive');
  // nginx: pass events through as they come.
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  let closed = false;
  let unsubscribe: () => void = () => undefined;
  const ping = setInterval(() => {
    if (!closed) res.write(wire === 'events' ? ': ping\n\n' : '\n');
  }, pingMs);
  ping.unref?.();
  const finish = () => {
    if (closed) return;
    closed = true;
    clearInterval(ping);
    unsubscribe();
    res.end();
  };
  req.on('close', finish);
  unsubscribe = subscribe((event) => {
    if (closed) return;
    res.write(wire === 'events' ? terminalFrame(event) : terminalLine(event));
    if (event.type === 'ended') finish();
  }, finish);
}
