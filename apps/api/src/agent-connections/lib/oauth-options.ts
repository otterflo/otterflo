// Better Auth as the OAuth server for agents (contracts/agents-anywhere.md, "Better Auth: what
// fits"): the JWT plugin, the OAuth provider and Client ID Metadata Documents, with Otterflo's
// tables. Framework-free (relative imports only), like auth.options.ts, which includes these.
import { cimd } from '@better-auth/cimd';
import { fetchClientMetadataResource } from '@better-auth/cimd/node';
import { oauthProvider } from '@better-auth/oauth-provider';
import { APIError } from 'better-auth/api';
import { jwt } from 'better-auth/plugins';
import type { Pool } from 'pg';
import {
  ACCESS_TOKEN_SECONDS,
  OAUTH_SCOPES,
  REFRESH_REUSE_SECONDS,
  REFRESH_TOKEN_SECONDS,
  REGISTRATIONS_PER_HOUR,
} from './connection-types.js';
import { connectionClaims, pendingConnection } from './connection-sql.js';
import { oauthIssuer } from './mcp-resources.js';

/** Table names of the OAuth server's models, as AUTH_TABLES lists Better Auth's others. */
export const OAUTH_TABLES = {
  jwks: 'jwks',
  oauthClient: 'oauth_clients',
  oauthResource: 'oauth_resources',
  oauthClientResource: 'oauth_client_resources',
  oauthRefreshToken: 'oauth_refresh_tokens',
  oauthAccessToken: 'oauth_access_tokens',
  oauthConsent: 'oauth_consents',
  oauthClientAssertion: 'oauth_client_assertions',
} as const;

/** `someField` → `some_field`. */
const snake = (field: string) => field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
const columnsOf = (...fields: string[]): Record<string, string> => Object.fromEntries(fields.map((field) => [field, snake(field)]));

/** Every camelCase field of the OAuth server's models, mapped to its snake_case column. */
export const OAUTH_COLUMNS = {
  jwks: columnsOf('publicKey', 'privateKey', 'createdAt', 'expiresAt'),
  oauthClient: {
    ...columnsOf(
      'clientId',
      'clientSecret',
      'clientDiscoveryId',
      'skipConsent',
      'enableEndSession',
      'subjectType',
      'clientCredentialsScopes',
      'userId',
      'createdAt',
      'updatedAt',
      'softwareId',
      'softwareVersion',
      'softwareStatement',
      'redirectUris',
      'postLogoutRedirectUris',
      'backchannelLogoutUri',
      'backchannelLogoutSessionRequired',
      'tokenEndpointAuthMethod',
      'applicationType',
      'jwksUri',
      'grantTypes',
      'responseTypes',
      'dpopBoundAccessTokens',
      'referenceId',
    ),
    requirePKCE: 'require_pkce',
  },
  oauthResource: columnsOf(
    'accessTokenTtl',
    'refreshTokenTtl',
    'signingAlgorithm',
    'signingKeyId',
    'allowedScopes',
    'customClaims',
    'dpopBoundAccessTokensRequired',
    'createdAt',
    'updatedAt',
    'policyVersion',
  ),
  oauthClientResource: columnsOf('clientId', 'resourceId', 'createdAt'),
  oauthRefreshToken: columnsOf(
    'clientId',
    'sessionId',
    'userId',
    'referenceId',
    'authorizationCodeId',
    'requestedUserInfoClaims',
    'expiresAt',
    'createdAt',
    'rotatedAt',
    'rotationReplayResponse',
    'rotationReplayExpiresAt',
    'authTime',
  ),
  oauthAccessToken: columnsOf(
    'clientId',
    'sessionId',
    'userId',
    'referenceId',
    'authorizationCodeId',
    'requestedUserInfoClaims',
    'refreshId',
    'expiresAt',
    'createdAt',
  ),
  oauthConsent: columnsOf('clientId', 'userId', 'referenceId', 'requestedUserInfoClaims', 'createdAt', 'updatedAt'),
  oauthClientAssertion: columnsOf('expiresAt'),
};

export interface OAuthServerDeps {
  /** `API_PUBLIC_URL`: the issuer's and the resources' base. */
  apiPublicUrl: string;
  /** `WEB_URL`: the sign-in and consent pages. */
  webUrl: string;
  /** The auth pool, for the connection the consent page prepared. */
  pool: Pool;
}

/**
 * The plugins that make Better Auth the authorization server of Otterflo's MCP server. The
 * consent page is `<WEB_URL>/authorize`, which is Better Auth's post-login page too: it prepares
 * the connection (POST /v1/agent-connections/consent), then calls `/oauth2/continue` and
 * `/oauth2/consent`, and the grant's consent and tokens are kept under the connection's id.
 */
export function oauthServerPlugins({ apiPublicUrl, webUrl, pool }: OAuthServerDeps) {
  const web = webUrl.replace(/\/+$/, '');
  return [
    // Access tokens as JWTs, verified in-process by the MCP server. The /token route (a JWT for a
    // browser session) is disabled in auth.options.ts, and no response carries `set-auth-jwt`.
    jwt({
      disableSettingJwtHeader: true,
      jwt: { issuer: oauthIssuer(apiPublicUrl), expirationTime: `${ACCESS_TOKEN_SECONDS}s` },
      schema: { jwks: { modelName: OAUTH_TABLES.jwks, fields: OAUTH_COLUMNS.jwks } },
    }),
    oauthProvider({
      // The consent page signs a signed-out person in itself, then carries on with the same query.
      loginPage: `${web}/authorize`,
      consentPage: `${web}/authorize`,
      scopes: [...OAUTH_SCOPES],
      // No `resources` here: Better Auth would seed them at start, and fail every request while
      // its table is missing. `/mcp` and each workspace's address are rows OAuthResourcesService adds.
      // Any client may ask for any workspace's address: the consent page checks the person is in it.
      enforcePerClientResources: false,
      grantTypes: ['authorization_code', 'refresh_token'],
      allowDynamicClientRegistration: true,
      allowUnauthenticatedClientRegistration: true,
      // Agents that leave out `application_type` (Cursor, older Claude Code) with a loopback or
      // custom-scheme callback register as native apps; nothing else changes for web clients.
      clientRegistrationDefaultApplicationType: 'infer',
      clientRegistrationDefaultScopes: [...OAUTH_SCOPES],
      clientRegistrationAllowedScopes: [...OAUTH_SCOPES],
      accessTokenExpiresIn: ACCESS_TOKEN_SECONDS,
      refreshTokenExpiresIn: REFRESH_TOKEN_SECONDS,
      refreshTokenReuseInterval: REFRESH_REUSE_SECONDS,
      rateLimit: { register: { window: 3600, max: REGISTRATIONS_PER_HOUR } },
      postLogin: {
        page: `${web}/authorize`,
        // The consent page first: until it has prepared this sign-in's connection.
        shouldRedirect: async ({ session, user }) => !(await pendingConnection(pool, session.id, user.id)),
        consentReferenceId: async ({ session, user }) => {
          const pending = await pendingConnection(pool, session.id, user.id);
          if (!pending) {
            throw new APIError('BAD_REQUEST', { error: 'invalid_request', error_description: 'This sign-in expired. Start again from your agent.' });
          }
          return pending.id;
        },
      },
      customAccessTokenClaims: async ({ referenceId }) => {
        const claims = await connectionClaims(pool, referenceId);
        return claims ? { ofc: claims.ofc, ws: claims.ws, agent: claims.agent } : {};
      },
      schema: {
        oauthClient: { modelName: OAUTH_TABLES.oauthClient, fields: OAUTH_COLUMNS.oauthClient },
        oauthResource: { modelName: OAUTH_TABLES.oauthResource, fields: OAUTH_COLUMNS.oauthResource },
        oauthClientResource: { modelName: OAUTH_TABLES.oauthClientResource, fields: OAUTH_COLUMNS.oauthClientResource },
        oauthRefreshToken: { modelName: OAUTH_TABLES.oauthRefreshToken, fields: OAUTH_COLUMNS.oauthRefreshToken },
        oauthAccessToken: { modelName: OAUTH_TABLES.oauthAccessToken, fields: OAUTH_COLUMNS.oauthAccessToken },
        oauthConsent: { modelName: OAUTH_TABLES.oauthConsent, fields: OAUTH_COLUMNS.oauthConsent },
        oauthClientAssertion: { modelName: OAUTH_TABLES.oauthClientAssertion, fields: OAUTH_COLUMNS.oauthClientAssertion },
      },
    }),
    // Clients identified by their metadata document's URL, fetched with the plugin's own transport:
    // one DNS answer, public addresses only, the connection pinned, no redirects.
    cimd({ fetchClientMetadataResource, metadataProfile: 'mcp-2026-07-28', metadataRevalidationInterval: '60m' }),
  ];
}
