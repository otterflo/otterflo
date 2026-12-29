// The wire every Otterflo Cloud service shares (contracts/cloud-services.md, "The wire"): headers,
// services, keys, errors, and the small pure pieces of linking (state, PKCE, the link page's
// address, the owner tag). Framework-free.
import { createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto';

/** This server's release, sent as `Otterflo-Version` and at link. */
export const OTTERFLO_RELEASE = '2026.12.0';

export const SERVICES = ['plugins', 'models', 'github', 'storage'] as const;
export type CloudServiceName = (typeof SERVICES)[number];
export const isService = (value: unknown): value is CloudServiceName => typeof value === 'string' && (SERVICES as readonly string[]).includes(value);

/** Headers of the wire, in lower case as Node reads them. */
export const CLOUD_HEADERS = {
  server: 'otterflo-server',
  workspace: 'otterflo-workspace',
  version: 'otterflo-version',
  idempotencyKey: 'idempotency-key',
  requestId: 'otterflo-request-id',
  prefer: 'prefer',
} as const;

/** Instance keys: `ofck_live_` plus 40 base62 characters; the fake's are `ofck_test_<name>_<letters and digits>`. */
export const KEY_PATTERN = /^ofck_(live|test)_[A-Za-z0-9_]{4,120}$/;
export const keyLast4 = (key: string): string => key.slice(-4);

/** The hosted instance's id (`OTTERFLO_CLOUD_SERVICE_TOKEN`). */
export const HOSTED_INSTANCE_ID = 'hosted';

/** A refusal or failure from Otterflo Cloud. Never carries a key or a token. */
export class CloudError extends Error {
  constructor(
    /** The HTTP status; 0 when the cloud couldn't be reached; 409 `not_linked` when there is no link. */
    readonly status: number,
    /** The cloud's code (`invalid`, `unauthorized`, `instance_revoked`, `service_off`, `plan_limit`, …); `unreachable` for status 0. */
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> | null = null,
    readonly retryAfterSeconds: number | null = null,
    /** The cloud's `Otterflo-Request-Id`, for support. */
    readonly requestId: string | null = null,
    /** The request itself never left: no connection was made, or something before it failed. Nothing it asks for can have been done. */
    readonly notSent = false,
  ) {
    super(message);
    this.name = 'CloudError';
  }
}

export const notLinked = (message = "This server isn't linked to Otterflo Cloud.") => new CloudError(409, 'not_linked', message);

// --- linking ------------------------------------------------------------------------------------

/** A link request's return state: 32 random bytes, base64url. Only its SHA-256 is stored. */
export const newLinkState = (): string => randomBytes(32).toString('base64url');
export const hashLinkState = (state: string): string => createHash('sha256').update(state).digest('hex');
export const LINK_STATE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** RFC 7636: a verifier of 43 unreserved characters and its S256 challenge. */
export const newVerifier = (): string => randomBytes(32).toString('base64url');
export const challengeOf = (verifier: string): string => createHash('sha256').update(verifier).digest('base64url');

/** The link page at app.otterflo.com (or the fake's), as "Sign-in and return" step 1 builds it. */
export function linkPageUrl(
  base: string,
  input: { serverId: string; name: string; host: string; returnUrl: string; state: string; challenge: string; services: readonly CloudServiceName[]; version: string },
): string {
  const url = new URL(base);
  url.searchParams.set('server', input.serverId);
  url.searchParams.set('name', input.name);
  url.searchParams.set('host', input.host);
  url.searchParams.set('return', input.returnUrl);
  url.searchParams.set('state', input.state);
  url.searchParams.set('challenge', input.challenge);
  url.searchParams.set('services', input.services.join(','));
  url.searchParams.set('version', input.version);
  return url.toString();
}

/**
 * The `owner` tag a plugin account's session carried before tags were kept in the database
 * (contracts/plugins.md, "Mapping to the connect service"): `workspace`, or `person:<opaque>`, an
 * HMAC of the person's id in the workspace with a key derived from BETTER_AUTH_SECRET. No names, no
 * emails; the same person in another workspace gets another tag.
 */
export function ownerTag(secret: string, workspaceId: string, owner: { kind: 'workspace' } | { kind: 'person'; userId: string }): string {
  if (owner.kind === 'workspace') return 'workspace';
  const key = Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.from('otterflo-api'), Buffer.from('otterflo/cloud-owner-tag/v1'), 32));
  return legacyOwnerTag(key, workspaceId, owner.userId);
}

/**
 * A person's tag the way it was made before tags were kept in the database (plugins/services/
 * owner-tags.service.ts stores these as they are): an HMAC of the workspace and person under `key`,
 * the keyring's legacy `cloud-owner-tag` key.
 */
export function legacyOwnerTag(key: Buffer, workspaceId: string, userId: string): string {
  const mac = createHmac('sha256', key).update(`${workspaceId.toLowerCase()}:${userId.toLowerCase()}`).digest('base64url');
  return `person:${mac.slice(0, 32)}`;
}

/** A new person's tag: `person:` and 32 random base64url characters, kept in the database. */
export function newOwnerTag(): string {
  return `person:${randomBytes(24).toString('base64url')}`;
}
