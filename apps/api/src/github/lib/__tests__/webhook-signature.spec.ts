import { describe, expect, it } from 'vitest';
import { githubSignature, verifyGithubSignature } from '../webhook-signature.js';

describe("GitHub's webhook signature", () => {
  const secret = 'a-webhook-secret-for-tests';
  const body = Buffer.from('{"action":"closed"}');

  it('takes exactly the bytes GitHub signed, with the secret', () => {
    const header = githubSignature(secret, body);
    expect(header).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(verifyGithubSignature(secret, body, header)).toBe(true);
    expect(verifyGithubSignature(secret, body, header.toUpperCase().replace('SHA256=', 'sha256='))).toBe(true);
    expect(verifyGithubSignature(secret, body, [header])).toBe(true);
  });

  it('refuses another body, another secret, a missing or malformed header, and no secret', () => {
    const header = githubSignature(secret, body);
    expect(verifyGithubSignature(secret, Buffer.from('{"action":"closed" }'), header)).toBe(false);
    expect(verifyGithubSignature('another-secret-entirely', body, header)).toBe(false);
    expect(verifyGithubSignature(secret, body, undefined)).toBe(false);
    expect(verifyGithubSignature(secret, body, 'sha1=abc')).toBe(false);
    expect(verifyGithubSignature(secret, body, `sha256=${'0'.repeat(63)}`)).toBe(false);
    expect(verifyGithubSignature('', body, header)).toBe(false);
  });
});
