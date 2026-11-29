// Express to the 2.x SDK's fetch-shaped handler and back (`createMcpHandler`): a web Request
// built from Express's request (its body is passed parsed, as `parsedBody`), and the handler's web
// Response written to Express's response, streaming when it is Server-Sent Events.
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';

/** A web Request with Express's method, address and headers, and no body (the handler gets it parsed). */
export function toWebRequest(req: ExpressRequest, signal: AbortSignal): Request {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    // A body isn't sent along: its length would contradict the missing body.
    if (name === 'content-length' || name === 'transfer-encoding') continue;
    headers.set(name, Array.isArray(value) ? value.join(', ') : value);
  }
  const url = new URL(req.originalUrl || req.url || '/', `${req.protocol || 'http'}://${req.get('host') || 'localhost'}`);
  return new Request(url, { method: req.method, headers, signal });
}

/** Writes a web Response to Express: status, headers (keeping any set before), then the body as it streams. */
export async function sendWebResponse(res: ExpressResponse, response: Response): Promise<void> {
  res.status(response.status);
  response.headers.forEach((value, name) => {
    if (name === 'content-length' && !response.body) return;
    res.setHeader(name, value);
  });
  if (!response.body) {
    res.end();
    return;
  }
  res.flushHeaders();
  await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), res).catch((error: unknown) => {
    // The agent hung up mid-stream: nothing to answer.
    if (!res.destroyed && !res.writableEnded) throw error;
  });
}
