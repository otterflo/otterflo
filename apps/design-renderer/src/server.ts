// The renderer's HTTP server: `POST /render` for the API, and `GET /health`. It never logs a
// call's HTML, assets or fonts: only its size, format, artboard count and how it went.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { bearer, checkCallToken } from './auth.js';
import { Busy, Limiter } from './limiter.js';
import { DrawError, type Drawer, TooManyPages } from './drawer.js';
import { BadRequest, parseRenderRequest } from './request.js';

export const DEFAULTS = {
  /** contracts/design.md: 4 at once, 32 waiting, 30 s a call, a body of at most 64 MiB. */
  running: 4,
  waiting: 32,
  timeoutMs: 30_000,
  maxBodyBytes: 64 * 1024 * 1024,
} as const;

export interface ServerOptions {
  key: Buffer;
  drawer: Drawer;
  running?: number;
  waiting?: number;
  timeoutMs?: number;
  maxBodyBytes?: number;
  log?: (line: string) => void;
}

class TooLarge extends Error {}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  if (res.headersSent) return;
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(text);
}

const fail = (res: ServerResponse, status: number, code: string, message: string, headers?: Record<string, string>) =>
  send(res, status, { error: { code, message } }, headers);

async function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > max) throw new TooLarge();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > max) throw new TooLarge();
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

export function createRenderServer(options: ServerOptions): Server {
  const limiter = new Limiter(options.running ?? DEFAULTS.running, options.waiting ?? DEFAULTS.waiting);
  const timeoutMs = options.timeoutMs ?? DEFAULTS.timeoutMs;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULTS.maxBodyBytes;
  const log = options.log ?? ((line: string) => console.log(line));

  const render = async (req: IncomingMessage, res: ServerResponse) => {
    const token = bearer(req.headers.authorization);
    const refused = token ? checkCallToken(token, options.key) : 'no token';
    if (refused) {
      log(`render refused: ${refused}`);
      return fail(res, 401, 'unauthorized', 'Send a render token: Authorization: Bearer <token>.', { 'www-authenticate': 'Bearer' });
    }
    if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return fail(res, 415, 'unsupported_media_type', 'Send JSON.');

    // The deadline covers the whole call: the wait for a turn and the drawing.
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(new Error('timeout')), timeoutMs);
    const hangUp = () => {
      if (!res.writableFinished) deadline.abort(new Error('client closed'));
    };
    res.on('close', hangUp);
    const started = Date.now();
    try {
      let body: Buffer;
      try {
        body = await readBody(req, maxBodyBytes);
      } catch (error) {
        if (error instanceof TooLarge) {
          res.setHeader('connection', 'close');
          return fail(res, 413, 'too_large', `A render call takes at most ${Math.round(maxBodyBytes / 1024 / 1024)} MiB.`);
        }
        throw error;
      }
      let parsed;
      try {
        parsed = parseRenderRequest(JSON.parse(body.toString('utf8')));
      } catch (error) {
        if (error instanceof BadRequest) return fail(res, 400, 'invalid', error.message);
        if (error instanceof SyntaxError) return fail(res, 400, 'invalid', 'The body is not JSON.');
        throw error;
      }
      const result = await limiter.run(() => options.drawer.render(parsed, deadline.signal), deadline.signal);
      log(`render ${parsed.format} ${parsed.artboards.length} artboard(s), ${body.length} bytes in, ${Date.now() - started} ms`);
      if (result.kind === 'pdf') {
        res.writeHead(200, {
          'content-type': 'application/pdf',
          'content-length': String(result.bytes.length),
          'cache-control': 'no-store',
          'x-otterflo-pages': String(result.pages),
        });
        res.end(result.bytes);
        return;
      }
      send(res, 200, {
        images: result.images.map((image) => ({ id: image.id, width: image.width, height: image.height, base64: image.bytes.toString('base64') })),
      });
    } catch (error) {
      if (error instanceof Busy) return fail(res, 503, 'unavailable', error.message, { 'retry-after': '5' });
      if (error instanceof DrawError) return fail(res, 400, 'invalid', error.message);
      if (error instanceof TooManyPages) return fail(res, 413, 'too_large', error.message);
      if (deadline.signal.aborted) {
        log(`render stopped after ${Date.now() - started} ms: ${(deadline.signal.reason as Error | undefined)?.message ?? 'aborted'}`);
        return fail(res, 504, 'timeout', `The render took longer than ${Math.round(timeoutMs / 1000)} s.`);
      }
      // The message only: a browser error can quote the page.
      log(`render failed: ${error instanceof Error ? error.name : 'error'}`);
      return fail(res, 500, 'internal', 'The render failed.');
    } finally {
      clearTimeout(timer);
      res.off('close', hangUp);
    }
  };

  return createServer((req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    if (path === '/health' && (req.method === 'GET' || req.method === 'HEAD')) {
      return send(res, 200, { ok: true, ...limiter.load });
    }
    if (path === '/render') {
      if (req.method !== 'POST') return fail(res, 405, 'method_not_allowed', 'POST a render call.', { allow: 'POST' });
      render(req, res).catch(() => fail(res, 500, 'internal', 'The render failed.'));
      return;
    }
    fail(res, 404, 'not_found', 'Not found.');
  });
}
