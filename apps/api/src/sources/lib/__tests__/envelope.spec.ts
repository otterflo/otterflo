import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { deriveSourceKey, open, replyAad, requestAad, seal } from '../envelope.js';

describe('sealed source requests and replies', () => {
  const key = deriveSourceKey('local-only-agents-service-token');

  it('opens only what it sealed, for that id and direction', () => {
    const sealed = seal(key, requestAad('r1'), Buffer.from('{"password":"x"}'));
    expect(sealed.startsWith('v1.')).toBe(true);
    expect(sealed).not.toContain('password');
    expect(open(key, requestAad('r1'), sealed)?.toString()).toBe('{"password":"x"}');
    expect(open(key, requestAad('r2'), sealed)).toBeNull();
    expect(open(key, replyAad('r1'), sealed)).toBeNull();
    expect(open(deriveSourceKey('another-service-token-entirely'), requestAad('r1'), sealed)).toBeNull();
    // A bit of the ciphertext itself: the text's last character also carries bits nothing reads.
    const [version, nonce, body] = sealed.split('.');
    const bytes = Buffer.from(body!, 'base64url');
    bytes[0] = bytes[0]! ^ 1;
    expect(open(key, requestAad('r1'), [version, nonce, bytes.toString('base64url')].join('.'))).toBeNull();
    expect(open(key, requestAad('r1'), 'v2.a.b')).toBeNull();
    expect(open(key, requestAad('r1'), 'not an envelope')).toBeNull();
  });

  it("opens the runner's replies (apps/runner/src/sources/protocol.rs seals the same way)", () => {
    const fromRunner = readFileSync(new URL('./runner-envelope.txt', import.meta.url), 'utf8').trim();
    const opened = open(deriveSourceKey('e2e-agents-service-token'), replyAad('fixed-id'), fromRunner);
    expect(JSON.parse(opened!.toString())).toEqual({ ok: true, result: { hello: 'api' } });
  });
});
