// A sign-in terminal as server-sent events (contracts/agent-runs.md, "Endpoints"): `output`
// `{ data }`, then `ended` `{ reason, signIn }`, after which the stream ends. Framework-free.
import type { Request, Response } from 'express';
import type { TerminalEvent } from '../services/machine-terminals.service.js';

/** A comment line every so often keeps proxies from closing a quiet stream. */
export const PING_MS = 25_000;

export function terminalFrame(event: TerminalEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event.data)}\n\n`;
}

/** Serves one person's stream of one terminal until it ends or they leave. Nothing is kept. */
export function streamTerminal(
  req: Request,
  res: Response,
  subscribe: (listener: (event: TerminalEvent) => void) => () => void,
  pingMs = PING_MS,
): void {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Connection', 'keep-alive');
  // nginx: pass events through as they come.
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  let closed = false;
  let unsubscribe: () => void = () => undefined;
  const ping = setInterval(() => {
    if (!closed) res.write(': ping\n\n');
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
    res.write(terminalFrame(event));
    if (event.type === 'ended') finish();
  });
}
