import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { newHookId, newWebhookSecret, parseSignatureHeader, signatureHeader, signatureOf, verifySignature } from '../signature.js';

const secret = 'ofwh_test-secret-not-a-real-one';
const body = Buffer.from('{"lead":"Sage Example"}');
const now = new Date('2026-11-23T09:00:00Z');
const t = Math.floor(now.getTime() / 1000);

describe('webhook signatures', () => {
  it('is HMAC-SHA256 over "<t>.<raw body>", in hex', () => {
    const expected = createHmac('sha256', secret).update(`${t}.${body.toString()}`).digest('hex');
    expect(signatureOf(secret, t, body)).toBe(expected);
    expect(signatureHeader(secret, body, now)).toBe(`t=${t},v1=${expected}`);
  });

  it('accepts a right signature within 5 minutes either way, naming the v1 that matched', () => {
    const header = signatureHeader(secret, body, now);
    const v1 = signatureOf(secret, t, body);
    expect(verifySignature(secret, header, body, now)).toEqual({ ok: true, signature: v1 });
    expect(verifySignature(secret, header, body, new Date(now.getTime() + 299_000)).ok).toBe(true);
    expect(verifySignature(secret, header, body, new Date(now.getTime() - 299_000)).ok).toBe(true);
    // Several v1 (a sender rotating secrets): one must match.
    expect(verifySignature(secret, `t=${t},v1=${'0'.repeat(64)},v1=${v1}`, body, now)).toEqual({ ok: true, signature: v1 });
  });

  it('refuses a wrong secret, another body, an old or future timestamp, and headers that are not one', () => {
    const header = signatureHeader(secret, body, now);
    expect(verifySignature('ofwh_another', header, body, now).ok).toBe(false);
    expect(verifySignature(secret, header, Buffer.from('{"lead":"Someone Else"}'), now).ok).toBe(false);
    expect(verifySignature(secret, header, body, new Date(now.getTime() + 301_000)).ok).toBe(false);
    expect(verifySignature(secret, header, body, new Date(now.getTime() - 301_000)).ok).toBe(false);
    for (const bad of [undefined, '', 'v1=abc', `t=${t}`, `t=soon,v1=${signatureOf(secret, t, body)}`, `t=${t},v1=zz`]) {
      expect(verifySignature(secret, bad, body, now).ok).toBe(false);
    }
  });

  it('reads the header loosely: spaces, unknown parts, upper-case hex', () => {
    const v1 = signatureOf(secret, t, body);
    expect(parseSignatureHeader(` t=${t} , v0=old , v1=${v1.toUpperCase()} `)).toEqual({ t, v1: [v1] });
    expect(parseSignatureHeader('x'.repeat(3000))).toBeNull();
  });

  it('makes secrets and hook ids that are random and recognizable', () => {
    expect(newWebhookSecret()).toMatch(/^ofwh_[A-Za-z0-9_-]{43}$/);
    expect(newHookId()).toMatch(/^ofh_[A-Za-z0-9_-]{24}$/);
    expect(newWebhookSecret()).not.toBe(newWebhookSecret());
  });
});
