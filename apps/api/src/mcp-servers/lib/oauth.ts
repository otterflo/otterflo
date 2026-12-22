// Signing in to a custom plugin's server, as MCP's authorization spec asks of a client: the
// server's 401 names its protected resource metadata (RFC 9728), which names its authorization
// server, whose metadata (RFC 8414, or OpenID Connect discovery) gives the endpoints; Otterflo
// registers itself there (dynamic client registration, RFC 7591) once per server, sends the person
// to sign in with PKCE and a `resource` indicator (RFC 8707), and trades the code for tokens. The
// MCP SDK does each step; every request goes through the guarded fetch. Framework-free.
import {
  type AuthorizationServerMetadata,
  checkResourceAllowed,
  discoverAuthorizationServerMetadata,
  discoverOAuthProtectedResourceMetadata,
  exchangeAuthorization,
  extractWWWAuthenticateParams,
  type OAuthClientInformationFull,
  type OAuthClientInformationMixed,
  type OAuthTokens,
  refreshAuthorization,
  registerClient,
  resourceUrlFromServerUrl,
  startAuthorization,
} from '@modelcontextprotocol/client';
import type { FetchLike } from './guarded-fetch.js';

/** What the API keeps of a server's sign-in in `mcp_servers.oauth`: no secret, ever. */
export interface OAuthSetup {
  /** The `resource` indicator sent with the sign-in and the tokens. */
  resource: string;
  resourceMetadataUrl: string | null;
  authorizationServer: string;
  metadata: AuthorizationServerMetadata;
  /** The scope the server's challenge or metadata asked for, if any. */
  scope: string | null;
  /** Otterflo's registration at the authorization server; its secret, if it got one, is sealed in its own column. */
  client: { clientId: string; redirectUri: string; tokenEndpointAuthMethod: string | null; registeredAt: string } | null;
}

export class OAuthSetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OAuthSetupError';
  }
}

/**
 * How a server signs people in, read from its 401 (`challenge`) and its metadata; null when it
 * names no authorization server Otterflo can use (a server that wants a key instead).
 */
export async function discoverOAuth(serverUrl: string, challenge: Response | null, fetch: FetchLike): Promise<OAuthSetup | null> {
  const params = challenge ? extractWWWAuthenticateParams(challenge) : {};
  let resourceMetadata: Awaited<ReturnType<typeof discoverOAuthProtectedResourceMetadata>> | null = null;
  try {
    resourceMetadata = await discoverOAuthProtectedResourceMetadata(serverUrl, params.resourceMetadataUrl ? { resourceMetadataUrl: params.resourceMetadataUrl } : {}, fetch);
  } catch {
    resourceMetadata = null;
  }
  // The resource it names must be this server (or a path above it), or the tokens would be for another.
  let resource = resourceUrlFromServerUrl(serverUrl).href;
  if (resourceMetadata?.resource) {
    if (!checkResourceAllowed({ requestedResource: serverUrl, configuredResource: resourceMetadata.resource })) {
      throw new OAuthSetupError(`The server says its sign-in is for ${resourceMetadata.resource}, which isn’t its own address.`);
    }
    resource = resourceMetadata.resource;
  }
  // Without metadata of its own, the server's origin is taken for its authorization server (the 2025-03 spec's fallback).
  const authorizationServer = resourceMetadata?.authorization_servers?.[0] ?? new URL('/', serverUrl).href;
  let metadata: AuthorizationServerMetadata | undefined;
  try {
    metadata = await discoverAuthorizationServerMetadata(authorizationServer, { fetchFn: fetch });
  } catch {
    metadata = undefined;
  }
  if (!metadata?.authorization_endpoint || !metadata.token_endpoint) return null;
  const scope = params.scope ?? (resourceMetadata?.scopes_supported?.length ? resourceMetadata.scopes_supported.join(' ') : null);
  return {
    resource,
    resourceMetadataUrl: params.resourceMetadataUrl?.href ?? null,
    authorizationServer,
    metadata,
    scope,
    client: null,
  };
}

/** Whether Otterflo can register itself with the server's authorization server. */
export const canRegister = (setup: OAuthSetup): boolean => !!setup.metadata.registration_endpoint;

/** Registers Otterflo as a client of the authorization server: a confidential client when it hands out a secret, else a public one with PKCE. */
export async function registerOtterflo(setup: OAuthSetup, redirectUri: string, fetch: FetchLike): Promise<OAuthClientInformationFull> {
  if (!setup.metadata.registration_endpoint) {
    throw new OAuthSetupError('This server’s sign-in doesn’t let new apps register, so Otterflo can’t sign in to it. Use a key if it offers one.');
  }
  const methods = setup.metadata.token_endpoint_auth_methods_supported ?? [];
  return registerClient(setup.authorizationServer, {
    metadata: setup.metadata,
    clientMetadata: {
      client_name: 'Otterflo',
      redirect_uris: [redirectUri],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: methods.includes('none') || !methods.length ? 'none' : methods.includes('client_secret_post') ? 'client_secret_post' : 'client_secret_basic',
    },
    ...(setup.scope ? { scope: setup.scope } : {}),
    fetchFn: fetch,
  });
}

/** The client as the SDK's token calls take it. */
export function clientInformation(setup: OAuthSetup, secret: string | null): OAuthClientInformationMixed {
  if (!setup.client) throw new OAuthSetupError('Otterflo isn’t registered with this server’s sign-in yet.');
  return {
    client_id: setup.client.clientId,
    ...(secret ? { client_secret: secret } : {}),
    ...(setup.client.tokenEndpointAuthMethod ? { token_endpoint_auth_method: setup.client.tokenEndpointAuthMethod } : {}),
    redirect_uris: [setup.client.redirectUri],
  } as OAuthClientInformationMixed;
}

/** The address to send the person to, and the PKCE verifier to keep (sealed) until they come back. */
export async function beginSignIn(setup: OAuthSetup, secret: string | null, state: string): Promise<{ url: string; codeVerifier: string }> {
  const { authorizationUrl, codeVerifier } = await startAuthorization(setup.authorizationServer, {
    metadata: setup.metadata,
    clientInformation: clientInformation(setup, secret),
    redirectUrl: setup.client!.redirectUri,
    state,
    resource: setup.resource,
    ...(setup.scope ? { scope: setup.scope } : {}),
  });
  return { url: authorizationUrl.href, codeVerifier };
}

/** Trades the code the person came back with for tokens. */
export async function finishSignIn(setup: OAuthSetup, secret: string | null, input: { code: string; codeVerifier: string; iss?: string }, fetch: FetchLike): Promise<OAuthTokens> {
  return exchangeAuthorization(setup.authorizationServer, {
    metadata: setup.metadata,
    clientInformation: clientInformation(setup, secret),
    authorizationCode: input.code,
    codeVerifier: input.codeVerifier,
    redirectUri: setup.client!.redirectUri,
    resource: setup.resource,
    ...(input.iss ? { iss: input.iss } : {}),
    fetchFn: fetch,
  });
}

/** New tokens for a refresh token; the old refresh token is kept when the server sends none. */
export async function refreshTokens(setup: OAuthSetup, secret: string | null, refreshToken: string, fetch: FetchLike): Promise<OAuthTokens> {
  return refreshAuthorization(setup.authorizationServer, {
    metadata: setup.metadata,
    clientInformation: clientInformation(setup, secret),
    refreshToken,
    resource: setup.resource,
    fetchFn: fetch,
  });
}

/** What a connection keeps, sealed: its tokens, or the key. */
export type Credentials =
  | { kind: 'oauth'; accessToken: string; refreshToken: string | null; tokenType: string; scope: string | null }
  | { kind: 'key'; key: string };

/** When tokens expire, from `expires_in`; null when the server doesn't say. */
export const expiresAtOf = (tokens: OAuthTokens, now = Date.now()): Date | null =>
  typeof tokens.expires_in === 'number' && tokens.expires_in > 0 ? new Date(now + tokens.expires_in * 1000) : null;

export const credentialsOf = (tokens: OAuthTokens, previous: Credentials | null = null): Credentials => ({
  kind: 'oauth',
  accessToken: tokens.access_token,
  refreshToken: tokens.refresh_token ?? (previous?.kind === 'oauth' ? previous.refreshToken : null),
  tokenType: tokens.token_type || 'Bearer',
  scope: tokens.scope ?? null,
});

/** The headers a connection's credentials go in. */
export function authHeaders(credentials: Credentials, keyHeaders: (key: string) => Record<string, string>): Record<string, string> {
  if (credentials.kind === 'key') return keyHeaders(credentials.key);
  return { Authorization: `Bearer ${credentials.accessToken}` };
}

/**
 * Who a sign-in signed in as, when the server says: an `id_token`'s email or user name (read for
 * display only, never trusted for anything else), or an `email`/`username` the token answer adds.
 */
export function handleOf(tokens: OAuthTokens): string | null {
  const extra = tokens as unknown as Record<string, unknown>;
  for (const key of ['email', 'username', 'user', 'login']) {
    if (typeof extra[key] === 'string' && (extra[key] as string).trim()) return (extra[key] as string).trim().slice(0, 200);
  }
  const idToken = typeof tokens.id_token === 'string' ? tokens.id_token : null;
  const payload = idToken?.split('.')[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
    for (const key of ['email', 'preferred_username', 'name']) if (typeof claims[key] === 'string' && (claims[key] as string).trim()) return (claims[key] as string).trim().slice(0, 200);
  } catch {
    return null;
  }
  return null;
}
