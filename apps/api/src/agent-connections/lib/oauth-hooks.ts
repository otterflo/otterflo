// Otterflo's own hooks around Better Auth's OAuth routes (contracts/agents-anywhere.md,
// "Authorizing" and "Connected agents"), as a plugin so auth.options.ts only lists it.
import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import type { Pool } from 'pg';
import { endConnectionsOfPerson, pendingConnection } from './connection-sql.js';
import { readOAuthQuery, withOfflineAccess } from './oauth-query.js';

/** Routes after which a person's agent connections end, in every workspace. */
const ENDS_CONNECTIONS = new Set(['/revoke-other-sessions', '/change-password']);

const isAuthorize = (path: string | undefined) => path === '/oauth2/authorize';
const isConsentStep = (path: string | undefined) => path === '/oauth2/continue' || path === '/oauth2/consent';
/** Cancel on the consent page: `/oauth2/consent` with `accept: false`. */
export const isDenial = (path: string | undefined, body: unknown) =>
  path === '/oauth2/consent' && (body as { accept?: unknown } | null | undefined)?.accept === false;

export function oauthHooks(pool: Pool): BetterAuthPlugin {
  return {
    id: 'otterflo-oauth-hooks',
    hooks: {
      before: [
        {
          // MCP clients ask for the challenge's `workspace` alone; Better Auth gives a refresh
          // token only with `offline_access`, so it is added (spike 3).
          matcher: (ctx) => isAuthorize(ctx.path),
          handler: createAuthMiddleware(async (ctx) => {
            const scope = withOfflineAccess(ctx.query?.scope);
            if (scope) return { context: { query: { ...ctx.query, scope } } };
          }),
        },
        {
          // The consent page's two calls must be for the sign-in it prepared, the newest of this
          // browser session's: a second sign-in started in another tab replaces the first. A
          // denial (Cancel) grants nothing, so it goes through for any sign-in: the agent hears
          // `access_denied`, and the pending mark stays with the sign-in it belongs to.
          matcher: (ctx) => isConsentStep(ctx.path) && !isDenial(ctx.path, ctx.body),
          handler: createAuthMiddleware(async (ctx) => {
            const query = readOAuthQuery((ctx.body as { oauth_query?: unknown } | undefined)?.oauth_query);
            const session = await getSessionFromCtx(ctx);
            if (!query || !session) return;
            const pending = await pendingConnection(pool, session.session.id, session.user.id);
            if (pending && pending.clientId !== query.clientId) {
              throw new APIError('BAD_REQUEST', {
                error: 'invalid_request',
                error_description: 'Another sign-in started in this browser since. Start again from your agent.',
              });
            }
          }),
        },
      ],
      after: [
        {
          // Signing out the other devices and changing the password end agent connections too.
          // (A reset password is emailAndPassword.onPasswordReset, in auth.options.ts.)
          matcher: (ctx) => ENDS_CONNECTIONS.has(ctx.path ?? ''),
          handler: createAuthMiddleware(async (ctx) => {
            if (ctx.context.returned instanceof APIError) return;
            const userId = ctx.context.session?.user.id ?? ctx.context.newSession?.user.id;
            if (userId) await endConnectionsOfPerson(pool, userId);
          }),
        },
      ],
    },
  };
}
