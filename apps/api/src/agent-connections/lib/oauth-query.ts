// Better Auth's signed OAuth query (`oauth_query`): the authorization request's own parameters,
// plus `exp` and `sig`, which Better Auth checks when the consent page calls `/oauth2/continue` or
// `/oauth2/consent`. Otterflo reads it to prepare the connection before those calls; nothing here
// trusts it beyond that, since Better Auth refuses a changed one.

export interface OAuthRequestView {
  clientId: string;
  redirectUri: string | null;
  resource: string | null;
  scopes: string[];
}

/** The parts of an `oauth_query` the consent page needs, or null when it isn't one. */
export function readOAuthQuery(raw: unknown): OAuthRequestView | null {
  if (typeof raw !== 'string' || !raw || raw.length > 8192) return null;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(raw.startsWith('?') ? raw.slice(1) : raw);
  } catch {
    return null;
  }
  const clientId = params.get('client_id');
  if (!clientId || !params.get('sig')) return null;
  return {
    clientId,
    redirectUri: params.get('redirect_uri'),
    resource: params.get('resource'),
    scopes: (params.get('scope') ?? '').split(' ').filter(Boolean),
  };
}

/** The host a client signs in from, for people: its redirect address's (`localhost:52914`, `vscode.dev`). */
export function redirectHost(redirectUri: string | null): string | null {
  if (!redirectUri) return null;
  try {
    const url = new URL(redirectUri);
    return url.host || url.protocol.replace(/:$/, '');
  } catch {
    return null;
  }
}

/** A metadata document client's host (its `client_id` is the document's URL). */
export function metadataHost(clientId: string): string | null {
  if (!clientId.startsWith('https://')) return null;
  try {
    return new URL(clientId).host;
  } catch {
    return null;
  }
}

/**
 * The scope an authorization request asks for, with `offline_access` added beside `workspace`:
 * MCP clients ask for the challenge's `workspace` alone (the spec tells them not to ask for
 * `offline_access`), and Better Auth gives a refresh token only with it. Null when nothing changes.
 */
export function withOfflineAccess(scope: unknown): string | null {
  if (typeof scope !== 'string') return null;
  const scopes = scope.split(' ').filter(Boolean);
  if (!scopes.includes('workspace') || scopes.includes('offline_access')) return null;
  return [...scopes, 'offline_access'].join(' ');
}
