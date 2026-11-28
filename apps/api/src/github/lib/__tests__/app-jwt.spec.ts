import { generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { appJwt, loadPrivateKey } from '../app-jwt.js';

describe("the GitHub App's JWT", () => {
  it('is RS256, issued by the App a minute back, for at most 10 minutes', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const key = loadPrivateKey(privateKey.export({ type: 'pkcs1', format: 'pem' }).toString());
    const now = Date.UTC(2026, 10, 27, 10);
    const [header, payload, signature] = appJwt('123456', key, now).split('.');
    expect(JSON.parse(Buffer.from(header!, 'base64url').toString())).toEqual({ alg: 'RS256', typ: 'JWT' });
    const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString());
    expect(claims).toEqual({ iat: now / 1000 - 60, exp: now / 1000 + 540, iss: '123456' });
    expect(verify('sha256', Buffer.from(`${header}.${payload}`), publicKey, Buffer.from(signature!, 'base64url'))).toBe(true);
  });

  it("says so when the file doesn't hold an RSA key", () => {
    expect(() => loadPrivateKey('not a key')).toThrow(/GITHUB_APP_PRIVATE_KEY_PATH/);
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    expect(() => loadPrivateKey(privateKey.export({ type: 'pkcs8', format: 'pem' }).toString())).toThrow(/RSA/);
  });
});
