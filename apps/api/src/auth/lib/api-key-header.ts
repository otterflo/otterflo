import type { IncomingHttpHeaders } from 'node:http';
import { RUN_TOKEN_PREFIX } from './run-token.js';

/** Prefix of Otterflo workspace API keys: `ofk_…`. */
export const API_KEY_PREFIX = 'ofk_';
/** Random characters after the prefix. */
export const API_KEY_LENGTH = 64;
/** Characters kept in clear (prefix included) to tell keys apart in the UI. */
export const API_KEY_START_LENGTH = 10;

type HeaderSource = IncomingHttpHeaders | Headers | undefined | null;

function header(headers: HeaderSource, name: string): string | undefined {
  if (!headers) return undefined;
  if (typeof (headers as Headers).get === 'function') return (headers as Headers).get(name) ?? undefined;
  const value = (headers as IncomingHttpHeaders)[name];
  return Array.isArray(value) ? value[0] : value;
}

/**
 * The API key in `Authorization: Bearer ofk_…` (or `X-API-Key: ofk_…`), if any.
 * Other bearer tokens are not API keys and are ignored here.
 */
export function apiKeyFromHeaders(headers: HeaderSource): string | null {
  const authorization = header(headers, 'authorization');
  if (authorization && /^bearer\s+/i.test(authorization)) {
    const token = authorization.replace(/^bearer\s+/i, '').trim();
    return token.startsWith(API_KEY_PREFIX) ? token : null;
  }
  const direct = header(headers, 'x-api-key')?.trim();
  return direct?.startsWith(API_KEY_PREFIX) ? direct : null;
}

/**
 * The credential the MCP server takes: a workspace API key, or a run token the API minted for
 * an agent run (`Authorization: Bearer ofr_…`). Only the MCP server accepts run tokens.
 */
export function mcpCredentialFromHeaders(headers: HeaderSource): string | null {
  const key = apiKeyFromHeaders(headers);
  if (key) return key;
  const authorization = header(headers, 'authorization');
  if (!authorization || !/^bearer\s+/i.test(authorization)) return null;
  const token = authorization.replace(/^bearer\s+/i, '').trim();
  return token.startsWith(RUN_TOKEN_PREFIX) ? token : null;
}
