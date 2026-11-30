// The MCP server's addresses as OAuth resources (contracts/agents-anywhere.md, "The server's
// addresses"): `<API_PUBLIC_URL>/mcp` and one per workspace, `<API_PUBLIC_URL>/mcp/w/<id>`.

/** The API's public address without a trailing slash: resources match exactly. */
export function apiBase(apiPublicUrl: string): string {
  return apiPublicUrl.replace(/\/+$/, '');
}

/** `<API_PUBLIC_URL>/mcp`. */
export function mcpResource(apiPublicUrl: string): string {
  return `${apiBase(apiPublicUrl)}/mcp`;
}

/** `<API_PUBLIC_URL>/mcp/w/<workspaceId>`, the id in lowercase. */
export function workspaceResource(apiPublicUrl: string, workspaceId: string): string {
  return `${apiBase(apiPublicUrl)}/mcp/w/${workspaceId.toLowerCase()}`;
}

/** Better Auth's issuer: its base URL. */
export function oauthIssuer(apiPublicUrl: string): string {
  return `${apiBase(apiPublicUrl)}/api/auth`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * What a `resource` names: this server's `/mcp`, a workspace's address, or neither (another
 * server, a trailing slash, a query): null.
 */
export function parseResource(apiPublicUrl: string, resource: string | null | undefined): { workspaceId: string | null } | null {
  if (!resource) return null;
  if (resource === mcpResource(apiPublicUrl)) return { workspaceId: null };
  const prefix = `${mcpResource(apiPublicUrl)}/w/`;
  if (!resource.startsWith(prefix)) return null;
  const id = resource.slice(prefix.length);
  return UUID.test(id) ? { workspaceId: id } : null;
}

/** Inserts a workspace's resource, once. `$1` is its identifier, `$2` its name. */
export const INSERT_RESOURCE_SQL = `INSERT INTO "oauth_resources" ("identifier", "name", "dpop_bound_access_tokens_required", "disabled", "policy_version", "created_at", "updated_at")
VALUES ($1, $2, false, false, 1, now(), now()) ON CONFLICT ("identifier") DO NOTHING`;

/** A workspace's resource name: Better Auth shows it nowhere; it says what the row is for. */
export const resourceName = (workspaceId: string) => `Otterflo MCP for workspace ${workspaceId.toLowerCase()}`;
