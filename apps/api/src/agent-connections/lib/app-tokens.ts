// Access tokens the Otterflo app asks for on an agent's behalf (contracts/agents-anywhere.md,
// "Through the Otterflo app on this Mac", "The token route"): the same claims an OAuth sign-in's
// access token carries ("Tokens"), so the MCP server checks them as it does those.
import { ACCESS_TOKEN_SECONDS, WORKSPACE_SCOPE } from './connection-types.js';
import { oauthIssuer, workspaceResource } from './mcp-resources.js';

/** Tokens one app-made client may get in a minute. */
export const APP_TOKENS_PER_MINUTE = 60;

export interface AppAccessTokenClaims {
  iss: string;
  sub: string;
  aud: string;
  azp: string;
  scope: string;
  iat: number;
  exp: number;
  /** The connection. */
  ofc: string;
  /** Its workspace. */
  ws: string;
  /** The agent registry's id, or null. */
  agent: string | null;
}

/** The claims of an access token for a connection, issued now, ending in 10 minutes. */
export function appAccessTokenClaims(input: {
  apiPublicUrl: string;
  userId: string;
  workspaceId: string;
  clientId: string;
  connectionId: string;
  agent: string | null;
  now?: number;
}): AppAccessTokenClaims {
  const iat = Math.floor((input.now ?? Date.now()) / 1000);
  return {
    iss: oauthIssuer(input.apiPublicUrl),
    sub: input.userId,
    aud: workspaceResource(input.apiPublicUrl, input.workspaceId),
    azp: input.clientId,
    scope: WORKSPACE_SCOPE,
    iat,
    exp: iat + ACCESS_TOKEN_SECONDS,
    ofc: input.connectionId,
    ws: input.workspaceId.toLowerCase(),
    agent: input.agent,
  };
}

/** The Redis counter of a client's tokens in the current minute. */
export const appTokenRateKey = (clientId: string, now = Date.now()) => `otterflo:agent-clients:token-rate:${clientId}:${Math.floor(now / 60_000)}`;
