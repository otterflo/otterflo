// Better Auth configuration. Framework-free (relative imports only), so tests can build it
// without Nest.
import { apiKey } from '@better-auth/api-key';
import { type BetterAuthOptions, betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { organization } from 'better-auth/plugins';
import type { Pool } from 'pg';
import { type Env, trustedOrigins } from '../../config/lib/env.js';
import { GENERAL_TEAM_COLOR, GENERAL_TEAM_NAME, TEAM_COLORS } from '../../teams/lib/team-colors.js';
import { GENERAL_TEAM_ICON } from '../../teams/lib/team-icons.js';
import { GENERAL_TEAM_KEY } from '../../teams/lib/team-key.js';
import { API_KEY_LENGTH, API_KEY_PREFIX, API_KEY_START_LENGTH } from './api-key-header.js';
import { CLIENT_IP_HEADER } from './client-ip.js';
import { currentWorkspaceProvisioning } from './provisioning.js';

/** Emails Better Auth sends. Implemented by MailService. */
export interface AuthMailer {
  sendVerifyEmail(to: string, props: { name: string; url: string }): Promise<void>;
  sendResetPassword(to: string, props: { name: string; url: string }): Promise<void>;
  sendInvitation(
    to: string,
    props: { inviterName: string; workspaceName: string; role: string; url: string },
  ): Promise<void>;
}

export interface AuthDeps {
  env: Env;
  pool: Pool;
  mailer: AuthMailer;
  /** Errors from work Better Auth runs after responding (invitation emails, key bookkeeping). */
  onBackgroundError?: (error: unknown) => void;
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
 * Better Auth endpoints that browsers may not call: these changes also touch the storage
 * service or Otterflo's own state (team rows, runs), so they go through the product API.
 * Server-side `auth.api.*` calls are unaffected.
 */
const CLOSED_ROUTES: Record<string, string> = {
  '/organization/create': 'Create workspaces with POST /v1/workspaces.',
  '/organization/delete': 'Deleting a workspace is not available yet.',
  '/organization/create-team': 'Create teams with POST /v1/workspaces/{id}/teams.',
  '/organization/update-team': 'Update teams with PATCH /v1/workspaces/{id}/teams/{teamId}.',
  '/organization/remove-team': 'Removing a team is not available yet.',
  '/organization/add-team-member': 'Add team members with POST /v1/workspaces/{id}/teams/{teamId}/members.',
  '/organization/remove-team-member':
    'Remove team members with DELETE /v1/workspaces/{id}/teams/{teamId}/members/{userId}.',
  // Removing someone also removes their team rows and stops their runs.
  '/organization/remove-member': 'Remove people with DELETE /v1/workspaces/{id}/members/{userId}.',
  '/organization/update-member-role': 'Change roles with PATCH /v1/workspaces/{id}/members/{userId}.',
  '/organization/leave': 'Leave a workspace with DELETE /v1/workspaces/{id}/members/{your userId}.',
};

const guardrails = createAuthMiddleware(async (ctx) => {
  if (!ctx.request) return;
  const message = CLOSED_ROUTES[ctx.path];
  if (message) throw new APIError('NOT_FOUND', { code: 'NOT_FOUND', message });
});

export function buildAuthOptions({ env, pool, mailer, onBackgroundError }: AuthDeps) {
  const production = env.NODE_ENV === 'production';
  const google =
    env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }
      : undefined;

  return {
    appName: 'Otterflo',
    baseURL: env.API_PUBLIC_URL,
    basePath: '/api/auth',
    secret: env.BETTER_AUTH_SECRET,
    database: pool,
    trustedOrigins: trustedOrigins(env),

    user: { modelName: AUTH_TABLES.user, fields: columns.user },
    session: { modelName: AUTH_TABLES.session, fields: columns.session },
    account: {
      modelName: AUTH_TABLES.account,
      fields: columns.account,
      accountLinking: { enabled: true, trustedProviders: ['google'] },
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
      sendResetPassword: async ({ user, url }) => {
        void mailer.sendResetPassword(user.email, { name: user.name, url });
      },
    },
    emailVerification: {
      sendOnSignUp: production,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }) => {
        void mailer.sendVerifyEmail(user.email, { name: user.name, url });
      },
    },
    socialProviders: google ? { google: { ...google, prompt: 'select_account' as const } } : {},

    databaseHooks: {
      session: {
        create: {
          // Start each new session in the workspace the person joined most recently.
          before: async (session) => {
            const current = (session as { activeOrganizationId?: string | null }).activeOrganizationId;
            if (current) return;
            const { rows } = await pool.query<{ workspace_id: string }>(
              `SELECT "workspace_id" FROM "${AUTH_TABLES.member}" WHERE "user_id" = $1
               ORDER BY "created_at" DESC LIMIT 1`,
              [session.userId],
            );
            return { data: { ...session, activeOrganizationId: rows[0]?.workspace_id ?? null } };
          },
        },
      },
    },

    hooks: { before: guardrails },

    plugins: [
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
            url: `${env.WEB_URL}/invite/${id}`,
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
