// Bearer tokens for sessions made by desktop sign-in (contracts/desktop.md, "Signing in";
// contracts/product-api.md, "Auth"). Framework-free: auth.options.ts adds the plugin.
//
// Scoped on purpose, instead of Better Auth's `bearer` plugin:
// - Only desktop sessions work as bearer tokens. A desktop token is `ofd_<session token>.<mac>`,
//   where the MAC is keyed by the auth secret under a label of its own. Only POST
//   /v1/desktop/token makes one, for the session it has just made, so a browser session's token
//   (a cookie) never works as a bearer token.
// - Nothing hands a session token to page scripts: no `set-auth-token` response header.
// - An `ofd_` bearer token always decides the request's session. A bad or ended one leaves the
//   request signed out, even when a cookie came along too.
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { BetterAuthPlugin } from 'better-auth';
import { createAuthMiddleware } from 'better-auth/api';
import { parseCookies } from 'better-auth/cookies';
import { makeSignature } from 'better-auth/crypto';

/** Prefix of desktop bearer tokens, next to `ofk_` (API keys) and `ofr_` (run tokens). */
export const DESKTOP_TOKEN_PREFIX = 'ofd_';

const MAC_LABEL = 'otterflo-desktop-bearer 2026-11-25:';
/** Better Auth's session tokens: 32 letters and digits. */
const SESSION_TOKEN = /^[A-Za-z0-9]{16,128}$/;

function mac(sessionToken: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(`${MAC_LABEL}${sessionToken}`, 'utf8').digest();
}

/** The bearer token for a desktop session. */
export function desktopToken(sessionToken: string, secret: string): string {
  return `${DESKTOP_TOKEN_PREFIX}${sessionToken}.${mac(sessionToken, secret).toString('base64url')}`;
}

/** The session token in a desktop bearer token, or null when it isn't one this server made. */
export function readDesktopToken(token: string, secret: string): string | null {
  if (!token.startsWith(DESKTOP_TOKEN_PREFIX)) return null;
  const body = token.slice(DESKTOP_TOKEN_PREFIX.length);
  const dot = body.lastIndexOf('.');
  if (dot < 1) return null;
  const sessionToken = body.slice(0, dot);
  if (!SESSION_TOKEN.test(sessionToken)) return null;
  const given = Buffer.from(body.slice(dot + 1), 'base64url');
  const expected = mac(sessionToken, secret);
  return given.length === expected.length && timingSafeEqual(given, expected) ? sessionToken : null;
}

/** The `ofd_…` token in `Authorization: Bearer`, if there is one. */
export function desktopBearerFrom(authorization: string | null | undefined): string | null {
  if (!authorization || !/^bearer\s+/i.test(authorization)) return null;
  const token = authorization.replace(/^bearer\s+/i, '').trim();
  return token.startsWith(DESKTOP_TOKEN_PREFIX) ? token : null;
}

/**
 * Turns `Authorization: Bearer ofd_…` into the session cookie Better Auth reads, for its own
 * routes (`/sign-out`, `/get-session`) and for the product API's `auth.api.getSession` alike.
 */
export function desktopBearer() {
  return {
    id: 'otterflo-desktop-bearer' as const,
    hooks: {
      before: [
        {
          matcher: (context) =>
            Boolean(desktopBearerFrom(context.request?.headers.get('authorization') ?? context.headers?.get('authorization'))),
          handler: createAuthMiddleware(async (ctx) => {
            const source = ctx.request?.headers ?? ctx.headers;
            const bearer = desktopBearerFrom(source?.get('authorization'));
            if (!bearer || !source) return;
            const cookieName = ctx.context.authCookies.sessionToken.name;
            const cookies = parseCookies(source.get('cookie') ?? '');
            cookies.delete(cookieName);
            const sessionToken = readDesktopToken(bearer, ctx.context.secret);
            if (sessionToken) cookies.set(cookieName, `${sessionToken}.${await makeSignature(sessionToken, ctx.context.secret)}`);
            const headers = new Headers(source);
            const cookie = [...cookies].map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join('; ');
            if (cookie) headers.set('cookie', cookie);
            else headers.delete('cookie');
            return { context: { headers } };
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
}
