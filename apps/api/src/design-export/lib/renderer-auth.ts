// The renderer's call tokens (apps/renderer/src/auth.ts): HS256, signed with a key
// derived from the service token the way the storage service derives its download link key
// (BLAKE3 derive_key, contracts/access-token.md). The service token itself never reaches the
// renderer. Framework-free.
import { createHmac, randomUUID } from 'node:crypto';
import { blake3 } from '@noble/hashes/blake3.js';

/** Must match the renderer's KEY_CONTEXT (and AUDIENCE its AUDIENCE): both keep its first name, design-renderer. */
export const RENDERER_KEY_CONTEXT = 'otterflo-design-renderer 2026-11-25 render calls';
const ISSUER = 'otterflo-api';
const AUDIENCE = 'otterflo-design-renderer';
const TTL_SECONDS = 60;

export function deriveRendererKey(serviceToken: string): Buffer {
  const encode = (text: string) => new TextEncoder().encode(text);
  return Buffer.from(blake3(encode(serviceToken), { context: encode(RENDERER_KEY_CONTEXT) }));
}

const base64url = (value: string) => Buffer.from(value).toString('base64url');

/** A token for one call, good for a minute. */
export function mintRenderToken(key: Buffer, now = Math.floor(Date.now() / 1000)): string {
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const claims = base64url(JSON.stringify({ iss: ISSUER, aud: AUDIENCE, iat: now, exp: now + TTL_SECONDS, jti: randomUUID() }));
  return `${header}.${claims}.${createHmac('sha256', key).update(`${header}.${claims}`).digest('base64url')}`;
}
