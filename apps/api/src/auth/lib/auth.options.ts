// Better Auth configuration. Framework-free (relative imports only), so tests can build it
// without Nest.
import { apiKey } from '@better-auth/api-key';
import { type BetterAuthOptions, type BetterAuthRateLimitStorage, betterAuth, getCurrentAdapter } from 'better-auth';
import type { DBTransactionAdapter } from 'better-auth/types';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { emailOTP, organization } from 'better-auth/plugins';
import type { Pool } from 'pg';
import { addWorkspaceResource, endConnectionsOfPerson } from '../../agent-connections/lib/connection-sql.js';
import { OAUTH_BROWSER_ROUTES } from '../../agent-connections/lib/connection-types.js';
import { oauthHooks } from '../../agent-connections/lib/oauth-hooks.js';
import { OAUTH_TABLES, oauthServerPlugins } from '../../agent-connections/lib/oauth-options.js';
import { inviteUrl } from '../../common/lib/app-links.js';
import { LOG_METRICS } from '../../common/lib/log-metrics.js';
import { type Env, trustedOrigins } from '../../config/lib/env.js';
import { desktopBearer } from '../../desktop/lib/desktop-bearer.js';
import { GENERAL_TEAM_COLOR, GENERAL_TEAM_NAME, TEAM_COLORS } from '../../teams/lib/team-colors.js';
import { GENERAL_TEAM_ICON } from '../../teams/lib/team-icons.js';
import { GENERAL_TEAM_KEY } from '../../teams/lib/team-key.js';
import { API_KEY_LENGTH, API_KEY_PREFIX, API_KEY_START_LENGTH } from './api-key-header.js';
import { CLIENT_IP_HEADER } from './client-ip.js';
import { hasUnprovenMicrosoft, microsoftAccountKeys, microsoftProvider } from './microsoft-sign-in.js';
import { sealIdToken } from './oauth-tokens.js';
import { currentWorkspaceProvisioning } from './provisioning.js';
import { INVITE_ONLY_CODE, poolLookups, type SignupGate, type SignupLookups } from './signup-gate.js';
import { checkUserFields, fitProfile, USER_FIELD_ROUTES, UserFieldError } from './user-fields.js';
import { TURNSTILE_FAILED, TURNSTILE_HEADER, TURNSTILE_MESSAGES, TURNSTILE_UNAVAILABLE, type TurnstileCheck } from './turnstile.js';

/** Emails Better Auth sends. Implemented by MailService. */
export interface AuthMailer {
  sendVerifyEmail(to: string, props: { name: string; url: string }): Promise<void>;
  sendResetPassword(to: string, props: { name: string; url: string }): Promise<void>;
  sendInvitation(
    to: string,
    props: { inviterName: string; workspaceName: string; role: string; url: string },
  ): Promise<void>;
  /** The 6-digit code that signs someone up or in (contracts/onboarding.md, "Sign up"). */
  sendSignInCode(to: string, props: { code: string; minutes: number }): Promise<void>;
}

export interface AuthDeps {
  env: Env;
  pool: Pool;
  mailer: AuthMailer;
  /** Errors from work Better Auth runs after responding (invitation emails, key bookkeeping). */
  onBackgroundError?: (error: unknown) => void;
  /** A line for the log, such as the one each sign-up writes (common/lib/log-metrics.ts). */
  log?: (message: string) => void;
  /** Who may sign up (signup-gate.ts). Unset: anyone. */
  gate?: SignupGate | null;
  /** Where Better Auth counts its rate limits (auth-rate-limit.ts: Redis). Unset: its own memory, per process. */
  rateLimitStorage?: BetterAuthRateLimitStorage;
  /** Caps on sign-in codes per address and per client address (mail/lib/mail-caps.ts). Unset: none. */
  codeCaps?: CodeCaps | null;
  /** Cloudflare Turnstile on sign-up (turnstile.ts). Unset: off. */
  turnstile?: TurnstileCheck | null;
}

/** What the sign-in code route asks of the email caps (MailCapCounter). */
export interface CodeCaps {
  code(email: string, ip: string | null): Promise<{ allowed: true } | { allowed: false; retryAfterSeconds: number; message: string }>;
}

/** Table names. Better Auth keeps its own model names in its API. */
export const AUTH_TABLES = {
  user: 'users',
  session: 'sessions',
  account: 'accounts',
  verification: 'verifications',
  organization: 'workspaces',
  member: 'workspace_members',
  invitation: 'workspace_invitations',
  team: 'teams',
  teamMember: 'team_members',
  apikey: 'api_keys',
  // The OAuth server for agents (contracts/agents-anywhere.md); their columns are in oauth-options.ts.
  ...OAUTH_TABLES,
} as const;

/**
 * Columns are snake_case (SnakeNamingStrategy), while Better Auth names its fields in
 * camelCase, so every camelCase field it writes is mapped here. The TypeORM entities define
 * the same columns; a unit test checks that nothing is left unmapped, and Better Auth itself
 * refuses requests when a column is missing.
 */
const columns = {
  user: { emailVerified: 'email_verified', createdAt: 'created_at', updatedAt: 'updated_at' },
  session: {
    expiresAt: 'expires_at',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    ipAddress: 'ip_address',
    userAgent: 'user_agent',
    userId: 'user_id',
  },
  sessionOrganization: { activeOrganizationId: 'active_workspace_id', activeTeamId: 'active_team_id' },
  account: {
    accountId: 'account_id',
    providerId: 'provider_id',
    userId: 'user_id',
    accessToken: 'access_token',
    refreshToken: 'refresh_token',
    idToken: 'id_token',
    accessTokenExpiresAt: 'access_token_expires_at',
    refreshTokenExpiresAt: 'refresh_token_expires_at',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
  verification: { expiresAt: 'expires_at', createdAt: 'created_at', updatedAt: 'updated_at' },
  organization: { createdAt: 'created_at' },
  member: { organizationId: 'workspace_id', userId: 'user_id', createdAt: 'created_at' },
  invitation: {
    organizationId: 'workspace_id',
    teamId: 'team_id',
    expiresAt: 'expires_at',
    createdAt: 'created_at',
    inviterId: 'inviter_id',
  },
  team: {
    organizationId: 'workspace_id',
    memberCount: 'member_count',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
  teamMember: { teamId: 'team_id', userId: 'user_id', membershipKey: 'membership_key', createdAt: 'created_at' },
  apikey: {
    configId: 'config_id',
    referenceId: 'reference_id',
    refillInterval: 'refill_interval',
    refillAmount: 'refill_amount',
    lastRefillAt: 'last_refill_at',
    rateLimitEnabled: 'rate_limit_enabled',
    rateLimitTimeWindow: 'rate_limit_time_window',
    rateLimitMax: 'rate_limit_max',
    requestCount: 'request_count',
    lastRequest: 'last_request',
    expiresAt: 'expires_at',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  },
} as const;

/** MCP clients send a request per message, so keys get a per-minute budget, not Better Auth's 10 a day. */
export const API_KEY_RATE_LIMIT = { timeWindow: 60_000, maxRequests: 600 };

/**
 * The Better Auth routes browsers may call: the ones the web app uses. Every other route answers
 * 404 to a browser. Workspaces, members, teams, invitations and API keys go through the product
 * API, which also updates the storage service and Otterflo's own state (team rows, runs) and
 * checks roles itself. Server-side `auth.api.*` calls are unaffected.
 */
export const BROWSER_ROUTES: ReadonlySet<string> = new Set([
  // Signing up, in and out.
  '/sign-up/email',
  '/sign-in/email',
  '/sign-in/social',
  '/callback/:id',
  '/sign-out',
  '/error',
  // Email codes (contracts/onboarding.md, "Sign up"): a code to the inbox, then signing in with it,
  // which makes the account when the address is new. Only `type: "sign-in"` codes are sent.
  '/email-otp/send-verification-otp',
  '/sign-in/email-otp',
  // Links in emails: verifying an address and resetting a password. A signed-in person whose
  // address isn't verified yet can have its link sent again (only to their own address).
  '/verify-email',
  '/send-verification-email',
  '/request-password-reset',
  '/reset-password',
  '/reset-password/:token',
  // The session and the account settings page. Devices are GET /v1/me/devices: Better Auth's
  // /list-sessions hands every session's token to the page.
  '/get-session',
  '/revoke-other-sessions',
  '/update-user',
  '/change-password',
  '/list-accounts',
  '/link-social',
  '/unlink-account',
  // The active workspace, and the invitation page.
  '/organization/set-active',
  '/organization/get-invitation',
  '/organization/accept-invitation',
  '/organization/reject-invitation',
  // Agents signing in to the MCP server, and the consent page (contracts/agents-anywhere.md,
  // "Better Auth: what fits"; the founder's yes, 2026-11-28).
  ...OAUTH_BROWSER_ROUTES,
]);

/** Where to go instead, for closed routes the product API replaces. */
const CLOSED_ROUTE_HINTS: Record<string, string> = {
  '/organization/create': 'Create workspaces with POST /v1/workspaces.',
  '/organization/update': 'Change a workspace with PATCH /v1/workspaces/{id}.',
  '/organization/delete': 'Deleting a workspace is not available yet.',
  '/organization/list': 'Your workspaces are in GET /v1/me.',
  '/organization/get-full-organization': 'Read a workspace with GET /v1/workspaces/{id} and its members with GET /v1/workspaces/{id}/members.',
  '/organization/list-members': 'List members with GET /v1/workspaces/{id}/members.',
  '/organization/create-team': 'Create teams with POST /v1/workspaces/{id}/teams.',
  '/organization/update-team': 'Update teams with PATCH /v1/workspaces/{id}/teams/{teamId}.',
  '/organization/remove-team': 'Removing a team is not available yet.',
  '/organization/list-teams': 'List teams with GET /v1/workspaces/{id}/teams.',
  '/organization/add-team-member': 'Add team members with POST /v1/workspaces/{id}/teams/{teamId}/members.',
  '/organization/remove-team-member':
    'Remove team members with DELETE /v1/workspaces/{id}/teams/{teamId}/members/{userId}.',
  // Removing someone also removes their team rows and API keys, and stops their runs.
  '/organization/remove-member': 'Remove people with DELETE /v1/workspaces/{id}/members/{userId}.',
  '/organization/update-member-role': 'Change roles with PATCH /v1/workspaces/{id}/members/{userId}.',
  '/organization/leave': 'Leave a workspace with DELETE /v1/workspaces/{id}/members/{your userId}.',
  '/organization/invite-member': 'Invite people with POST /v1/workspaces/{id}/invitations.',
  '/organization/list-invitations': 'Owners and admins see invitations with GET /v1/workspaces/{id}/invitations.',
  '/organization/cancel-invitation': 'Cancel invitations with DELETE /v1/workspaces/{id}/invitations/{invitationId}.',
  '/api-key/create': 'Create API keys with POST /v1/workspaces/{id}/api-keys.',
  '/api-key/list': 'List API keys with GET /v1/workspaces/{id}/api-keys.',
  '/api-key/delete': 'Delete API keys with DELETE /v1/workspaces/{id}/api-keys/{keyId}.',
  '/list-sessions': 'Your devices are listed by GET /v1/me/devices.',
};

/** Sends a signed-in person's verification link again. */
const RESEND_VERIFICATION = '/send-verification-email';

/** The routes that start an account from a typed address: a code to an inbox, or a password sign-up. */
const SIGN_UP_STARTS: ReadonlySet<string> = new Set(['/email-otp/send-verification-otp', '/sign-up/email']);

/** An account made with Microsoft whose email Microsoft didn't prove: only an email code verifies it. */
export const EMAIL_CODE_REQUIRED = 'EMAIL_CODE_REQUIRED';

function emailCodeRequired(): APIError {
  return new APIError('FORBIDDEN', {
    code: EMAIL_CODE_REQUIRED,
    message: "Microsoft didn't confirm this email address. Sign in with an email code to confirm it.",
  });
}

function inviteOnly(gate: SignupGate): APIError {
  return new APIError('FORBIDDEN', { code: INVITE_ONLY_CODE, message: gate.message });
}

const guardrails = (gate: SignupGate | null, pool: Pool, codeCaps: CodeCaps | null, turnstile: TurnstileCheck | null, log?: (message: string) => void) =>
  createAuthMiddleware(async (ctx) => {
    if (!ctx.request) return;
    if (!BROWSER_ROUTES.has(ctx.path)) {
      const message = CLOSED_ROUTE_HINTS[ctx.path] ?? 'This route is not available.';
      throw new APIError('NOT_FOUND', { code: 'NOT_FOUND', message });
    }
    // Codes are for signing in only: verifying an address or resetting a password by code stays closed.
    if (ctx.path === '/email-otp/send-verification-otp' && (ctx.body as { type?: unknown } | undefined)?.type !== 'sign-in') {
      throw new APIError('BAD_REQUEST', { code: 'INVALID_FIELD', message: 'Send codes with type "sign-in".' });
    }
    // Turnstile (contracts/product-api.md, "Turnstile"): a person, not a script, asks for the code or
    // the account, checked with Cloudflare before anything else here; unreachable, nothing goes out.
    if (turnstile && SIGN_UP_STARTS.has(ctx.path)) {
      const ip = ctx.request.headers.get(CLIENT_IP_HEADER);
      const outcome = await turnstile.verify(ctx.request.headers.get(TURNSTILE_HEADER), ip);
      if (!outcome.ok) {
        if (outcome.reason === 'unavailable') {
          log?.(`Turnstile: siteverify unreachable, ${ctx.path} refused: ${outcome.detail ?? 'no detail'}`);
          throw new APIError('SERVICE_UNAVAILABLE', { code: TURNSTILE_UNAVAILABLE, message: TURNSTILE_MESSAGES.unavailable });
        }
        if (outcome.detail?.includes('invalid-input-secret')) log?.('Turnstile: siteverify says TURNSTILE_SECRET_KEY is wrong');
        throw new APIError('BAD_REQUEST', { code: TURNSTILE_FAILED, message: TURNSTILE_MESSAGES[outcome.reason] });
      }
    }
    // Sending the verification link again (contracts/product-api.md, "Verifying an address"): for a
    // person signed in, to their own address. Signed out, nobody can make the API mail an address.
    if (ctx.path === RESEND_VERIFICATION) {
      const session = await getSessionFromCtx(ctx);
      if (!session) throw new APIError('UNAUTHORIZED', { code: 'UNAUTHORIZED', message: 'Sign in to have the verification email sent again.' });
      // An account made with Microsoft and an unproven email proves it with an email code only
      // (microsoft-sign-in.ts): a link would keep that Microsoft sign-in on the account.
      if (await hasUnprovenMicrosoft(pool, session.user.id)) throw emailCodeRequired();
    }
    // Sign-ups (contracts/product-api.md, "Sign-ups"): an address that may not make an account gets
    // no code, no email and no account. One with an account always signs in. Google's are checked as
    // the account is made (databaseHooks.user.create).
    const email = (ctx.body as { email?: unknown } | undefined)?.email;
    if (gate && gate.mode === 'invite' && SIGN_UP_STARTS.has(ctx.path) && typeof email === 'string' && !(await gate.mayStart(email, poolLookups(pool)))) {
      throw inviteOnly(gate);
    }
    // Email caps (contracts/product-api.md, "Email caps"): codes to one address, and asked for from
    // one client address, an hour; none at all past the deployment's daily ceiling. A password
    // sign-up mails its verification link, and so does sending it again, so they count the same.
    if (codeCaps && (ctx.path === '/email-otp/send-verification-otp' || ctx.path === '/sign-up/email' || ctx.path === RESEND_VERIFICATION) && typeof email === 'string') {
      const decision = await codeCaps.code(email, ctx.request.headers.get(CLIENT_IP_HEADER));
      if (!decision.allowed) {
        throw new APIError('TOO_MANY_REQUESTS', { code: 'RATE_LIMITED', message: decision.message }, { 'Retry-After': String(decision.retryAfterSeconds) });
      }
    }
    // The fields people set themselves (user-fields.ts): only the route's own, a trimmed name of
    // 1 to 100 characters, an email and a picture that fit.
    if (USER_FIELD_ROUTES[ctx.path]) {
      try {
        return { context: { body: checkUserFields(ctx.path, ctx.body) } };
      } catch (error) {
        if (error instanceof UserFieldError) throw new APIError('BAD_REQUEST', { code: 'INVALID_FIELD', message: error.message });
        throw error;
      }
    }
  });

/**
 * The sign-up gate's lookups inside Better Auth's transaction (as latestWorkspaceId does): an
 * invitation and the user count through its current adapter, never a second pooled connection.
 */
async function adapterLookups(pool: Pool, ctx: { context?: { adapter?: DBTransactionAdapter } } | null | undefined): Promise<SignupLookups> {
  const adapter = await getCurrentAdapter(ctx?.context?.adapter as DBTransactionAdapter);
  if (!adapter) return poolLookups(pool);
  return {
    invited: async (email) =>
      (
        await adapter.findMany<{ id: string }>({
          model: 'invitation',
          where: [
            { field: 'email', value: email },
            { field: 'status', value: 'pending' },
            { field: 'expiresAt', operator: 'gt', value: new Date() },
          ],
          limit: 1,
        })
      ).length > 0,
    anyUser: async () => (await adapter.count({ model: 'user' })) > 0,
  };
}

/** Better Auth's rate limits: AUTH_RATE_LIMIT, else on in production only (Better Auth's default). */
export function authRateLimitOn(env: Pick<Env, 'AUTH_RATE_LIMIT' | 'NODE_ENV'>): boolean {
  return env.AUTH_RATE_LIMIT ? env.AUTH_RATE_LIMIT === 'on' : env.NODE_ENV === 'production';
}

/**
 * The workspace a person joined most recently, for a new session. Sign-up and sign-in make the
 * session inside Better Auth's transaction, which holds a connection from the pool: the query
 * runs on that same transaction (Better Auth's current adapter), never on a second connection,
 * so a burst of sign-ups can't take every connection and wait on each other for good. Outside a
 * transaction (desktop sign-in's session) it borrows one connection for the one query.
 */
export async function latestWorkspaceId(
  pool: Pool,
  userId: string,
  ctx: { context?: { adapter?: DBTransactionAdapter } } | null | undefined,
): Promise<string | null> {
  const adapter = await getCurrentAdapter(ctx?.context?.adapter as DBTransactionAdapter);
  if (adapter) {
    const members = await adapter.findMany<{ organizationId: string }>({
      model: 'member',
      where: [{ field: 'userId', value: userId }],
      sortBy: { field: 'createdAt', direction: 'desc' },
      limit: 1,
    });
    return members[0]?.organizationId ?? null;
  }
  const { rows } = await pool.query<{ workspace_id: string }>(
    `SELECT "workspace_id" FROM "${AUTH_TABLES.member}" WHERE "user_id" = $1 ORDER BY "created_at" DESC LIMIT 1`,
    [userId],
  );
  return rows[0]?.workspace_id ?? null;
}

/**
 * After an emailed link proves an unverified account's address: every sign-in other than the
 * password just set goes, as Better Auth's email-code sign-in drops them, and the address counts
 * as verified. Its sessions already ended (revokeSessionsOnPasswordReset).
 */
async function dropUnprovenSignIns(pool: Pool, userId: string): Promise<void> {
  await pool.query(`DELETE FROM "${AUTH_TABLES.account}" WHERE "user_id" = $1 AND "provider_id" <> 'credential'`, [userId]);
  await pool.query(`UPDATE "${AUTH_TABLES.user}" SET "email_verified" = true WHERE "id" = $1`, [userId]);
}

/** How long an email code works, and how many wrong tries spend it. */
export const SIGN_IN_CODE = { length: 6, expiresInSeconds: 600, attempts: 5 } as const;

/** The roles an invitation may give: exactly one of these, so it can never make an owner. */
const INVITABLE_ROLES: ReadonlySet<string> = new Set(['admin', 'member']);

export function buildAuthOptions({ env, pool, mailer, onBackgroundError, log, gate = null, rateLimitStorage, codeCaps = null, turnstile = null }: AuthDeps) {
  const production = env.NODE_ENV === 'production';
  const google =
    env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }
      : undefined;
  const microsoft = microsoftProvider(env, pool);

  return {
    appName: 'Otterflo',
    baseURL: env.API_PUBLIC_URL,
    basePath: '/api/auth',
    secret: env.BETTER_AUTH_SECRET,
    database: pool,
    trustedOrigins: trustedOrigins(env),
    // Counted in Redis, so every instance shares one count (auth-rate-limit.ts).
    rateLimit: { enabled: authRateLimitOn(env), ...(rateLimitStorage ? { customStorage: rateLimitStorage } : {}) },

    user: { modelName: AUTH_TABLES.user, fields: columns.user },
    session: {
      modelName: AUTH_TABLES.session,
      fields: columns.session,
      additionalFields: {
        // Set only by desktop sign-in (POST /v1/desktop/token): the device the session is for.
        // Such a session works as a bearer token (desktopBearer); no one can set it otherwise.
        desktopDevice: { type: 'string', required: false, input: false, fieldName: 'desktop_device' },
      },
    },
    account: {
      modelName: AUTH_TABLES.account,
      fields: columns.account,
      // Google proves the addresses it signs in. Microsoft never counts as trusted: its email is
      // whatever the person's directory says, so it links only when proven (microsoft-sign-in.ts).
      accountLinking: { enabled: true, trustedProviders: ['google'] },
      // Google's and Microsoft's access and refresh tokens are stored encrypted with the secret (decided
      // 2026-11-25). Better Auth reads back what doesn't look encrypted as it is, so tokens stored
      // before stay readable; migration 1795413300300 clears them, since nothing uses them.
      encryptOAuthTokens: true,
    },
    verification: { modelName: AUTH_TABLES.verification, fields: columns.verification },

    advanced: {
      cookiePrefix: env.AUTH_COOKIE_PREFIX,
      crossSubDomainCookies: env.AUTH_COOKIE_DOMAIN
        ? { enabled: true, domain: env.AUTH_COOKIE_DOMAIN }
        : undefined,
      // UUIDs everywhere: the storage service keys on workspace ids.
      database: { generateId: 'uuid' },
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
      // Invitation emails and API key bookkeeping run after the response.
      backgroundTasks: { handler: (promise) => void promise.catch((error) => onBackgroundError?.(error)) },
    },

    emailAndPassword: {
      enabled: true,
      // Off in development, so sign-up works without an inbox.
      requireEmailVerification: production,
      revokeSessionsOnPasswordReset: true,
      // A reset password ends the person's agent connections too (contracts/agents-anywhere.md).
      onPasswordReset: async ({ user }) => {
        await endConnectionsOfPerson(pool, user.id);
        // The emailed link proves the address. An unverified account (one made with Microsoft and
        // an unproven email) keeps no sign-in it had before that proof, as an email code does.
        if (!user.emailVerified) await dropUnprovenSignIns(pool, user.id);
      },
      sendResetPassword: async ({ user, url }) => {
        void mailer.sendResetPassword(user.email, { name: user.name, url });
      },
    },
    emailVerification: {
      sendOnSignUp: production,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        // Never a link for an account made with Microsoft and an unproven email: an email code
        // proves it, and drops that Microsoft sign-in (microsoft-sign-in.ts).
        if (await hasUnprovenMicrosoft(pool, user.id)) return;
        void mailer.sendVerifyEmail(user.email, { name: user.name, url });
      },
      // The same for a link sent before: it would verify the address and keep the Microsoft sign-in.
      beforeEmailVerification: async (user) => {
        if (await hasUnprovenMicrosoft(pool, user.id)) throw emailCodeRequired();
      },
    },
    socialProviders: {
      ...(google ? { google: { ...google, prompt: 'select_account' as const } } : {}),
      ...(microsoft ? { microsoft } : {}),
    },

    databaseHooks: {
      // Names and pictures from elsewhere (a Google or Microsoft profile) are made to fit what people may set
      // themselves: browsers' own requests are checked before they get here (guardrails).
      // Sign-ups (signup-gate.ts): every way an account is made, Google's, Microsoft's and email codes' included.
      user: {
        create: {
          before: async (user, ctx) => {
            if (gate && gate.mode === 'invite' && !(await gate.allows(user.email, await adapterLookups(pool, ctx)))) throw inviteOnly(gate);
            return { data: { ...user, ...fitProfile(user) } };
          },
          // Counted by the operator's sign-ups-an-hour alarm; never who.
          after: async () => log?.(`A person signed up ${LOG_METRICS.signup}`),
        },
        update: { before: async (user) => ({ data: { ...user, ...fitProfile(user) } }) },
      },
      // Better Auth stores the id token as given, even with encryptOAuthTokens: it is encrypted
      // here, the same way, so every token Google and Microsoft sign-in store is (oauth-tokens.ts).
      account: {
        create: {
          before: async (account, ctx) => ({
            data: { ...account, idToken: await sealIdToken(account.idToken, ctx?.context.secretConfig ?? env.BETTER_AUTH_SECRET) },
          }),
        },
        update: {
          before: async (account, ctx) =>
            account.idToken
              ? { data: { ...account, idToken: await sealIdToken(account.idToken, ctx?.context.secretConfig ?? env.BETTER_AUTH_SECRET) } }
              : undefined,
        },
      },
      session: {
        create: {
          // Start each new session in the workspace the person joined most recently.
          before: async (session, ctx) => {
            const current = (session as { activeOrganizationId?: string | null }).activeOrganizationId;
            if (current) return;
            return { data: { ...session, activeOrganizationId: await latestWorkspaceId(pool, session.userId, ctx) } };
          },
        },
      },
    },

    hooks: { before: guardrails(gate, pool, codeCaps, turnstile, log) },
    // The JWT plugin's /token would hand a JWT to a browser session's scripts.
    disabledPaths: ['/token'],

    plugins: [
      // Desktop sign-in's sessions as bearer tokens, and only those (contracts/desktop.md).
      desktopBearer(),

      // Microsoft accounts keyed on tenant and object id, never on email (microsoft-sign-in.ts).
      microsoftAccountKeys(),

      // The OAuth server for agents signing in to the MCP server (contracts/agents-anywhere.md).
      ...oauthServerPlugins({ apiPublicUrl: env.API_PUBLIC_URL, webUrl: env.WEB_URL, pool }),
      oauthHooks(pool),

      // Email codes (contracts/onboarding.md, "Sign up"). Signing in with a code proves the inbox,
      // so a new account starts verified and a known one becomes verified. Codes are stored hashed.
      emailOTP({
        otpLength: SIGN_IN_CODE.length,
        expiresIn: SIGN_IN_CODE.expiresInSeconds,
        allowedAttempts: SIGN_IN_CODE.attempts,
        storeOTP: 'hashed',
        sendVerificationOTP: async ({ email, otp, type }) => {
          if (type !== 'sign-in') return;
          void mailer.sendSignInCode(email, { code: otp, minutes: SIGN_IN_CODE.expiresInSeconds / 60 });
        },
      }),

      apiKey({
        defaultPrefix: API_KEY_PREFIX,
        defaultKeyLength: API_KEY_LENGTH,
        startingCharactersConfig: { shouldStore: true, charactersLength: API_KEY_START_LENGTH },
        requireName: true,
        maximumNameLength: 64,
        enableMetadata: true,
        keyExpiration: { defaultExpiresIn: null },
        rateLimit: { enabled: true, ...API_KEY_RATE_LIMIT },
        deferUpdates: true,
        references: 'user',
        schema: { apikey: { modelName: AUTH_TABLES.apikey, fields: columns.apikey } },
      }),

      organization({
        creatorRole: 'owner',
        invitationExpiresIn: 60 * 60 * 24 * 7,
        cancelPendingInvitationsOnReInvite: true,
        requireEmailVerificationOnInvitation: production,
        teams: {
          enabled: true,
          // The default team is General; beforeCreateTeam gives it its folder.
          defaultTeam: { enabled: true },
        },
        sendInvitationEmail: async ({ id, email, role, organization: workspace, inviter }) => {
          await mailer.sendInvitation(email, {
            inviterName: inviter.user.name || inviter.user.email,
            workspaceName: workspace.name,
            role,
            url: inviteUrl(env.WEB_URL, id),
          });
        },
        organizationHooks: {
          // Workspaces are created by POST /v1/workspaces, which creates the storage side
          // first and picks the id; any other path is refused.
          beforeCreateOrganization: async ({ organization: workspace }) => {
            const job = currentWorkspaceProvisioning();
            if (!job) {
              throw new APIError('FORBIDDEN', { message: 'Create workspaces with POST /v1/workspaces.' });
            }
            return { data: { ...workspace, id: job.workspaceId } };
          },
          // Its MCP address, so agents can sign in to it (contracts/agents-anywhere.md, "A resource per workspace").
          // Never fails the workspace: a row that didn't land is added at the next start.
          afterCreateOrganization: async ({ organization: workspace }) => {
            await addWorkspaceResource(pool, env.API_PUBLIC_URL, workspace.id).catch((error) => onBackgroundError?.(error));
          },
          // Only one plain role gets through. Better Auth takes a list of roles such as
          // "admin, member" (and before 1.7.19 missed the owner in "member, owner", untrimmed).
          beforeCreateInvitation: async ({ invitation }) => {
            if (!INVITABLE_ROLES.has(invitation.role)) {
              throw new APIError('BAD_REQUEST', { code: 'INVALID_ROLE', message: 'Invite people as admin or member.' });
            }
          },
          // The only team Better Auth creates is the default one, General, on its folder.
          // Other teams are created by POST /v1/workspaces/{id}/teams.
          beforeCreateTeam: async ({ organization: workspace }) => {
            const job = currentWorkspaceProvisioning();
            if (!job || job.workspaceId !== workspace.id) {
              throw new APIError('FORBIDDEN', { message: 'Create teams with POST /v1/workspaces/{id}/teams.' });
            }
            return {
              data: {
                name: GENERAL_TEAM_NAME,
                color: GENERAL_TEAM_COLOR,
                rootId: job.generalRootId,
                isGeneral: true,
                key: GENERAL_TEAM_KEY,
                icon: GENERAL_TEAM_ICON,
                updatedAt: new Date(),
              },
            };
          },
        },
        schema: {
          session: { fields: columns.sessionOrganization },
          organization: { modelName: AUTH_TABLES.organization, fields: columns.organization },
          member: { modelName: AUTH_TABLES.member, fields: columns.member },
          invitation: { modelName: AUTH_TABLES.invitation, fields: columns.invitation },
          team: {
            modelName: AUTH_TABLES.team,
            fields: columns.team,
            additionalFields: {
              color: {
                type: [...TEAM_COLORS],
                required: false,
                defaultValue: GENERAL_TEAM_COLOR,
                input: false,
                fieldName: 'color',
              },
              rootId: { type: 'string', required: false, input: false, fieldName: 'root_id' },
              isGeneral: {
                type: 'boolean',
                required: false,
                defaultValue: false,
                input: false,
                fieldName: 'is_general',
              },
              // The prefix of the team's task IDs (GEN-1); see teams/lib/team-key.ts.
              key: { type: 'string', required: false, input: false, fieldName: 'key' },
              // What the team's square shows; see teams/lib/team-icons.ts.
              icon: { type: 'string', required: false, defaultValue: GENERAL_TEAM_ICON, input: false, fieldName: 'icon' },
            },
          },
          teamMember: { modelName: AUTH_TABLES.teamMember, fields: columns.teamMember },
        },
      }),
    ],
  } satisfies BetterAuthOptions;
}

export function createAuth(deps: AuthDeps) {
  return betterAuth(buildAuthOptions(deps));
}

export type Auth = ReturnType<typeof createAuth>;
