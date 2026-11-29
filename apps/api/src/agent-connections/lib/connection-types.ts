// Connections and the OAuth server for agents (contracts/agents-anywhere.md, "Signing agents in").

/** How a connection's client came to be: made by the Otterflo app, a metadata document, or self-registered. */
export const CLIENT_KINDS = ['app', 'metadata', 'registered'] as const;
export type ClientKind = (typeof CLIENT_KINDS)[number];

/** The one scope: act as you in one workspace, as your agent rules allow. */
export const WORKSPACE_SCOPE = 'workspace';
/** The refresh token's scope, which Better Auth needs and MCP clients don't ask for. */
export const OFFLINE_ACCESS = 'offline_access';
export const OAUTH_SCOPES = [WORKSPACE_SCOPE, OFFLINE_ACCESS] as const;

/** Access tokens live 10 minutes; a refresh token 30 days past its last use. */
export const ACCESS_TOKEN_SECONDS = 600;
export const REFRESH_TOKEN_SECONDS = 30 * 24 * 60 * 60;
/** A rotated refresh token used again within this is a client's retry, not a replay. */
export const REFRESH_REUSE_SECONDS = 30;

/** How long the consent page's connection waits for its consent. */
export const PENDING_CONSENT_SECONDS = 600;

/** Dynamic registrations from one client address. */
export const REGISTRATIONS_PER_HOUR = 10;

/** Better Auth's routes under /api/auth that MCP clients and the consent page call. */
export const OAUTH_BROWSER_ROUTES = [
  '/oauth2/authorize',
  '/oauth2/continue',
  '/oauth2/consent',
  '/oauth2/public-client',
  '/oauth2/token',
  '/oauth2/register',
  '/oauth2/revoke',
] as const;
