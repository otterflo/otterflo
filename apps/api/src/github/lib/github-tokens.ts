// Tokens the API makes for GitHub (contracts/github.md): the run's token for the runner's git
// proxy, and the install link's signed state. Framework-free.
import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';

const derive = (secret: string, info: string): Buffer => Buffer.from(hkdfSync('sha256', secret, 'otterflo-github', info, 32));

/**
 * The run's token for one repo on the git proxy: `ofg_` and an HMAC of the run and mount ids,
 * with a key derived from AGENTS_SERVICE_TOKEN. The same run and mount give the same token, so a
 * context read twice agrees with itself. Never a GitHub token.
 */
export function gitProxyToken(serviceToken: string, runId: string, mountId: string): string {
  const key = derive(serviceToken, 'otterflo/git-proxy-token/v1');
  return `ofg_${createHmac('sha256', key).update(`${runId}:${mountId}`).digest('base64url')}`;
}

export interface SetupState {
  workspaceId: string;
  userId: string;
  /** Seconds since the epoch. */
  exp: number;
}

/** The setup state's key the way it was derived from BETTER_AUTH_SECRET before the keyring (encryption/lib/purposes.ts). */
export function deriveSetupStateKey(secret: string): Buffer {
  return derive(secret, 'otterflo/github-setup-state/v1');
}

/** The install link's `state`: who asked for which workspace, until when, signed with the keyring's newest key. */
export function signSetupState(key: Buffer, state: SetupState): string {
  const body = Buffer.from(JSON.stringify(state)).toString('base64url');
  const mac = createHmac('sha256', key).update(body).digest('base64url');
  return `${body}.${mac}`;
}

/** The state when it is signed (with any of `keys`) and unexpired, else null. */
export function readSetupState(keys: Buffer | readonly Buffer[], value: string | undefined, nowMs = Date.now()): SetupState | null {
  if (!value || value.length > 1024) return null;
  const [body, mac, extra] = value.split('.');
  if (!body || !mac || extra !== undefined) return null;
  const given = Buffer.from(mac, 'base64url');
  const signed = (Array.isArray(keys) ? keys : [keys as Buffer]).some((key) => {
    const expected = createHmac('sha256', key).update(body).digest();
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!signed) return null;
  try {
    const state = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as SetupState;
    if (typeof state.workspaceId !== 'string' || typeof state.userId !== 'string' || typeof state.exp !== 'number') return null;
    return state.exp * 1000 > nowMs ? state : null;
  } catch {
    return null;
  }
}
