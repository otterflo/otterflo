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
    const altered = sealed.slice(0, -2) + (sealed.endsWith('AA') ? 'BB' : 'AA');
    expect(open(key, requestAad('r1'), altered)).toBeNull();
    expect(open(key, requestAad('r1'), 'v2.a.b')).toBeNull();
    expect(open(key, requestAad('r1'), 'not an envelope')).toBeNull();
  });

  it("opens the runner's replies (apps/runner/src/sources/protocol.rs seals the same way)", () => {
    const fromRunner = readFileSync(new URL('./runner-envelope.txt', import.meta.url), 'utf8').trim();
    const opened = open(deriveSourceKey('e2e-agents-service-token'), replyAad('fixed-id'), fromRunner);
    expect(JSON.parse(opened!.toString())).toEqual({ ok: true, result: { hello: 'api' } });
  });
});
