// Small pure pieces of the PrimaryAPI link (contracts/plugins.md): the customId each account has
// at PrimaryAPI, PrimaryAPI's webhook signature, and the connect flows' state. Framework-free.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export type OwnerKind = 'workspace' | 'person';

/**
 * An account's customId at PrimaryAPI ("Mapping to PrimaryAPI"): `of:<workspace id>:w:<account id>`
 * for the workspace's, `of:<workspace id>:u:<account id>` for someone's own. 78 characters.
 */
export function customIdFor(workspaceId: string, owner: OwnerKind, accountId: string): string {
  return `of:${workspaceId.toLowerCase()}:${owner === 'workspace' ? 'w' : 'u'}:${accountId.toLowerCase()}`;
}

const CUSTOM_ID = /^of:([0-9a-f-]{36}):([wu]):([0-9a-f-]{36})$/;

export function parseCustomId(value: string | null | undefined): { workspaceId: string; owner: OwnerKind; accountId: string } | null {
  const match = value ? CUSTOM_ID.exec(value) : null;
  return match ? { workspaceId: match[1]!, owner: match[2] === 'w' ? 'workspace' : 'person', accountId: match[3]! } : null;
}

// --- PrimaryAPI's webhook signature -------------------------------------------------------------

export const PRIMARYAPI_SIGNATURE_HEADER = 'primaryapi-signature';
export const PRIMARYAPI_EVENT_ID_HEADER = 'primaryapi-event-id';
/** A signature whose time is further than this from now is refused (replays). */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

/** `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">`, as PrimaryAPI signs. */
export function signPrimaryApi(body: Buffer | string, secret: string, at = Math.floor(Date.now() / 1000)): string {
  const mac = createHmac('sha256', secret).update(`${at}.`).update(body).digest('hex');
  return `t=${at},v1=${mac}`;
}

/** Whether a signature header is PrimaryAPI's for these exact bytes, within the tolerance. */
export function verifyPrimaryApi(header: string | undefined, body: Buffer, secret: string, now = Math.floor(Date.now() / 1000)): boolean {
  if (!header || header.length > 1024) return false;
  let at: number | null = null;
  const macs: string[] = [];
  for (const part of header.split(',')) {
    const [name, value] = part.trim().split('=', 2);
    if (name === 't' && value && /^\d{1,12}$/.test(value)) at = Number(value);
    if (name === 'v1' && value && /^[0-9a-f]{64}$/i.test(value)) macs.push(value.toLowerCase());
  }
  if (at === null || !macs.length || Math.abs(now - at) > SIGNATURE_TOLERANCE_SECONDS) return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(`${at}.`).update(body).digest('hex'));
  return macs.some((mac) => {
    const given = Buffer.from(mac);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

// --- connect flows ------------------------------------------------------------------------------

/** A flow's return state: 32 random bytes, base64url. Only its SHA-256 is stored. */
export const newState = (): string => randomBytes(32).toString('base64url');
export const hashState = (state: string): string => createHash('sha256').update(state).digest('hex');
export const STATE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** A webhook endpoint's path part: random, never the workspace's id. */
export const newHookId = (): string => randomBytes(18).toString('base64url');
export const HOOK_ID_PATTERN = /^[A-Za-z0-9_-]{24}$/;

/** The last 4 characters of a key, for people to tell keys apart. */
export const last4 = (key: string): string => key.slice(-4);
