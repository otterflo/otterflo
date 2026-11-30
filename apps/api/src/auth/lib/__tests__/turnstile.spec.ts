import { describe, expect, it, vi } from 'vitest';
import { TurnstileVerifier } from '../turnstile.js';

const SITEVERIFY = 'https://siteverify.test/turnstile/v0/siteverify';

function verifier(answer: (body: Record<string, unknown>) => Response | Promise<Response>) {
  const seen: Array<Record<string, unknown>> = [];
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    expect(String(url)).toBe(SITEVERIFY);
    const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
    seen.push(body);
    const signal = init?.signal;
    return Promise.race([
      answer(body),
      new Promise<Response>((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason as Error))),
    ]);
  });
  const check = new TurnstileVerifier({ secret: 'secret-key', verifyUrl: SITEVERIFY, hostnames: ['App.Otterflo.example'], fetch: fetch as unknown as typeof globalThis.fetch, timeoutMs: 50 });
  return { check, seen, fetch };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('TurnstileVerifier', () => {
  it("passes a token Cloudflare accepts, made on the web app's host, sending the secret and the client address", async () => {
    const { check, seen } = verifier(() => json({ success: true, hostname: 'app.otterflo.example', 'error-codes': [] }));
    expect(await check.verify(' token-1 ', '203.0.113.9')).toEqual({ ok: true });
    expect(seen).toEqual([{ secret: 'secret-key', response: 'token-1', remoteip: '203.0.113.9' }]);
  });

  it('refuses a missing token without asking Cloudflare', async () => {
    const { check, fetch } = verifier(() => json({ success: true, hostname: 'app.otterflo.example' }));
    expect(await check.verify(null, '203.0.113.9')).toEqual({ ok: false, reason: 'missing' });
    expect(await check.verify('   ', null)).toEqual({ ok: false, reason: 'missing' });
    expect(await check.verify('x'.repeat(2049), null)).toMatchObject({ ok: false, reason: 'failed' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses a token Cloudflare refuses, and one made on another site's host", async () => {
    expect(await verifier(() => json({ success: false, 'error-codes': ['timeout-or-duplicate'] })).check.verify('used', null)).toEqual({
      ok: false,
      reason: 'failed',
      detail: 'timeout-or-duplicate',
    });
    expect(await verifier(() => json({ success: true, hostname: 'evil.example' })).check.verify('elsewhere', null)).toEqual({
      ok: false,
      reason: 'failed',
      detail: 'made on evil.example',
    });
    const { check, seen } = verifier(() => json({ success: true, hostname: 'app.otterflo.example' }));
    await check.verify('no-address', null);
    expect(seen[0]).not.toHaveProperty('remoteip');
  });

  it('counts Cloudflare unreachable, slow or failing as unavailable, never as a pass', async () => {
    expect(await verifier(() => Promise.reject(new TypeError('fetch failed'))).check.verify('t', null)).toMatchObject({ ok: false, reason: 'unavailable' });
    expect(await verifier(() => json({ error: 'busy' }, 502)).check.verify('t', null)).toMatchObject({ ok: false, reason: 'unavailable', detail: 'siteverify answered 502' });
    expect(await verifier(() => new Response('not json')).check.verify('t', null)).toMatchObject({ ok: false, reason: 'unavailable' });
    // Past its time a check is given up (the real fetch rejects when its signal aborts).
    const slow = verifier(() => new Promise<Response>(() => undefined));
    expect(await slow.check.verify('t', null)).toMatchObject({ ok: false, reason: 'unavailable' });
  });
});
