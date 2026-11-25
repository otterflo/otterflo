import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { deriveRendererKey, mintRenderToken } from '../renderer-auth.js';

describe('the renderer key', () => {
  it('is the one the renderer derives (apps/design-renderer/src/auth.ts) and the dev stack sets', () => {
    // .docker/docker-compose.dev.yml gives the renderer this key, derived from local-only-service-token.
    expect(deriveRendererKey('local-only-service-token').toString('hex')).toBe('6c11c576d1b76e7a9fdef192829a3438d694f65f8ca58d20d48b85f3f6d46446');
  });

  it('signs short-lived HS256 tokens for the renderer only', () => {
    const key = deriveRendererKey('local-only-service-token');
    const token = mintRenderToken(key, 1_800_000_000);
    const [header, claims, signature] = token.split('.');
    expect(JSON.parse(Buffer.from(header!, 'base64url').toString())).toEqual({ alg: 'HS256', typ: 'JWT' });
    expect(JSON.parse(Buffer.from(claims!, 'base64url').toString())).toMatchObject({ iss: 'otterflo-api', aud: 'otterflo-design-renderer', iat: 1_800_000_000, exp: 1_800_000_060 });
    expect(signature).toBe(createHmac('sha256', key).update(`${header}.${claims}`).digest('base64url'));
    expect(token).not.toContain('local-only-service-token');
  });
});
