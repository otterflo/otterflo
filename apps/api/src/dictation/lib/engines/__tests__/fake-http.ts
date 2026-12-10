// A fake provider for the engines' tests: it answers each request with the next answer, and keeps
// what it was sent. No provider is ever called.
import type { EngineHttp, EngineRequest } from '../engine.js';

export type FakeAnswer = { status: number; body: unknown; headers?: Record<string, string> } | Error;

export function fakeHttp(answers: FakeAnswer[]) {
  const requests: EngineRequest[] = [];
  const waits: number[] = [];
  const http: EngineHttp = {
    send: async (request) => {
      requests.push(request);
      const next = answers.shift();
      if (!next) throw new Error('The fake provider has no more answers.');
      if (next instanceof Error) throw next;
      const text = typeof next.body === 'string' ? next.body : JSON.stringify(next.body);
      return { status: next.status, headers: next.headers ?? {}, read: async () => text };
    },
    wait: async (ms) => void waits.push(ms),
  };
  return { http, requests, waits, left: () => answers.length };
}

/** A body as text, multipart forms included. */
export const bodyText = (request: EngineRequest) => (request.body === null ? '' : Buffer.isBuffer(request.body) ? request.body.toString('latin1') : request.body);

export const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(32, 1)]);
