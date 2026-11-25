import { describe, expect, it } from 'vitest';
import { DESKTOP_TOKEN_PREFIX, desktopBearerFrom, desktopToken, readDesktopToken } from '../desktop-bearer.js';

const SECRET = 's'.repeat(32);
const SESSION = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345';

describe('desktop bearer tokens', () => {
  it('carry the session token with a MAC only this server can make', () => {
    const token = desktopToken(SESSION, SECRET);
    expect(token.startsWith(DESKTOP_TOKEN_PREFIX)).toBe(true);
    expect(readDesktopToken(token, SECRET)).toBe(SESSION);
    // Another secret, a changed MAC or a changed session: not ours.
    expect(readDesktopToken(token, 't'.repeat(32))).toBeNull();
    const [body, mac] = token.slice(DESKTOP_TOKEN_PREFIX.length).split('.') as [string, string];
    expect(readDesktopToken(`${DESKTOP_TOKEN_PREFIX}${body}.${mac.slice(0, -2)}AA`, SECRET)).toBeNull();
    expect(readDesktopToken(`${DESKTOP_TOKEN_PREFIX}${body.replace('A', 'B')}.${mac}`, SECRET)).toBeNull();
    expect(readDesktopToken(`${DESKTOP_TOKEN_PREFIX}${body}.`, SECRET)).toBeNull();
  });

  it("isn't the session cookie's signature, so a cookie value never works as one", async () => {
    const { makeSignature } = await import('better-auth/crypto');
    const cookieValue = `${SESSION}.${await makeSignature(SESSION, SECRET)}`;
    expect(readDesktopToken(`${DESKTOP_TOKEN_PREFIX}${cookieValue}`, SECRET)).toBeNull();
    expect(readDesktopToken(cookieValue, SECRET)).toBeNull();
    expect(readDesktopToken(SESSION, SECRET)).toBeNull();
  });

  it('refuses session tokens that are not Better Auth’s shape', () => {
    for (const session of ['', 'short', `${SESSION};x=1`, `${SESSION}.extra`]) {
      expect(readDesktopToken(desktopToken(session, SECRET), SECRET)).toBeNull();
    }
  });

  it('are found only as `Authorization: Bearer ofd_…`', () => {
    const token = desktopToken(SESSION, SECRET);
    expect(desktopBearerFrom(`Bearer ${token}`)).toBe(token);
    expect(desktopBearerFrom(`bearer   ${token} `)).toBe(token);
    expect(desktopBearerFrom('Bearer ofk_abc')).toBeNull();
    expect(desktopBearerFrom('Bearer ofr_abc')).toBeNull();
    expect(desktopBearerFrom(`Basic ${token}`)).toBeNull();
    expect(desktopBearerFrom(undefined)).toBeNull();
  });
});
