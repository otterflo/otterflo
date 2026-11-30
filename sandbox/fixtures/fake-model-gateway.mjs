// A stand-in for Otterflo Cloud's model gateway, for the smoke test (scripts/smoke.sh,
// SMOKE_CLOUD_MODELS=1): no real model and no Otterflo Cloud is called. It needs only Node.
// - It serves the gateway's two bases, `/anthropic` (the agent adds /v1/messages) and
//   `/openai/v1`, and takes only a run's token (`ofcm_` and 40 letters and digits) as the key:
//   `x-api-key` for Anthropic, `Authorization: Bearer` for OpenAI-style calls. Anything else gets
//   401 in the provider's own error shape.
// - It passes each call to the scripted model (sandbox/fixtures/scripted-model.mjs) and streams
//   its answer back, as the gateway streams the provider's.
// - While the file GATEWAY_REFUSE exists, it refuses every model call as the gateway refuses a
//   used-up plan allowance: 403, `plan_limit`, in the provider's own error shape.
// - Each call is a JSON line in GATEWAY_LOG: the provider, the path and whether the key was a run
//   token. Never the token itself.
//
// - GATEWAY_HOST, GATEWAY_PORT: where it listens (default 127.0.0.1:9996).
// - GATEWAY_UPSTREAM: the scripted model (default http://127.0.0.1:9999).
import { appendFileSync, existsSync } from 'node:fs';
import http from 'node:http';

const HOST = process.env.GATEWAY_HOST ?? '127.0.0.1';
const PORT = Number(process.env.GATEWAY_PORT ?? 9996);
const UPSTREAM = process.env.GATEWAY_UPSTREAM ?? 'http://127.0.0.1:9999';
const LOG = process.env.GATEWAY_LOG ?? '/tmp/otterflo-fake-gateway.log';
const REFUSE = process.env.GATEWAY_REFUSE ?? '/tmp/otterflo-fake-gateway.refuse';
const RUN_TOKEN = /^ofcm_[A-Za-z0-9]{40}$/;
const ALLOWANCE_USED_UP =
  "This month's Otterflo Cloud model allowance is used up. A server admin can change the plan on app.otterflo.com, or add a model provider of the workspace's own.";

const read = (req) =>
  new Promise((resolve) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });

/** The provider's own error shape: Anthropic's, or OpenAI's. */
function refuse(res, provider, status, type, code, message) {
  const body = provider === 'anthropic' ? { type: 'error', error: { type, code, message } } : { error: { type, code, message } };
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

http
  .createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://gateway');
    const provider = url.pathname.startsWith('/anthropic/') ? 'anthropic' : url.pathname.startsWith('/openai/v1/') ? 'openai' : null;
    if (!provider) return refuse(res, 'openai', 404, 'not_found_error', 'not_found', 'Nothing here.');
    const key = provider === 'anthropic' ? req.headers['x-api-key'] : String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    const token = typeof key === 'string' && RUN_TOKEN.test(key);
    appendFileSync(LOG, `${JSON.stringify({ provider, path: url.pathname, runToken: token })}\n`);
    if (!token) return refuse(res, provider, 401, 'authentication_error', 'token_unknown', 'This run token is not valid.');
    const body = await read(req);
    if (req.method === 'POST' && existsSync(REFUSE)) return refuse(res, provider, 403, 'permission_error', 'plan_limit', ALLOWANCE_USED_UP);
    // The scripted model answers OpenAI-style at any path: /v1/chat/completions here.
    const path = provider === 'anthropic' ? url.pathname.slice('/anthropic'.length) : url.pathname.slice('/openai'.length);
    const upstream = await fetch(`${UPSTREAM}${path}${url.search}`, {
      method: req.method,
      headers: { 'content-type': req.headers['content-type'] ?? 'application/json' },
      body: req.method === 'GET' ? undefined : body,
    }).catch(() => null);
    if (!upstream) return refuse(res, provider, 502, 'api_error', 'upstream', 'The scripted model is not running.');
    res.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/json' });
    for await (const chunk of upstream.body ?? []) res.write(chunk);
    res.end();
  })
  .listen(PORT, HOST);
