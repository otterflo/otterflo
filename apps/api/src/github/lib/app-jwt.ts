// The GitHub App's JWT (RS256), from which installation tokens are minted (contracts/github.md,
// "Tokens"). Framework-free: node:crypto only.
import { createPrivateKey, type KeyObject, sign } from 'node:crypto';

const base64url = (value: Buffer | string) => Buffer.from(value).toString('base64url');

/** The App's private key, from PEM. Throws a plain error when it isn't one. */
export function loadPrivateKey(pem: string): KeyObject {
  try {
    const key = createPrivateKey({ key: pem, format: 'pem' });
    if (key.asymmetricKeyType !== 'rsa') throw new Error('not an RSA key');
    return key;
  } catch (error) {
    throw new Error(`GITHUB_APP_PRIVATE_KEY_PATH doesn't hold the App's RSA private key in PEM (${error instanceof Error ? error.message : String(error)}).`);
  }
}

/**
 * A JWT for the App: issued a minute in the past (GitHub's clocks may run behind), valid for 9
 * minutes, at most 10 as GitHub allows.
 */
export function appJwt(appId: string, key: KeyObject, nowMs = Date.now()): string {
  const iat = Math.floor(nowMs / 1000) - 60;
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64url(JSON.stringify({ iat, exp: iat + 10 * 60, iss: appId }));
  const signature = sign('sha256', Buffer.from(`${header}.${payload}`), key);
  return `${header}.${payload}.${base64url(signature)}`;
}
