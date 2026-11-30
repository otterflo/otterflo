// The few statements Better Auth's callbacks run on Otterflo's own connection tables. Plain SQL on
// the auth pool, so auth.options.ts stays framework-free (contracts/agents-anywhere.md, "Authorizing").
import type { Pool } from 'pg';
import { INSERT_RESOURCE_SQL, resourceName, workspaceResource } from './mcp-resources.js';

export interface PendingConnection {
  id: string;
  clientId: string;
}

/**
 * The connection the consent page prepared for this Better Auth session, while it waits: the
 * newest, so a second sign-in started in another tab replaces the first.
 */
export async function pendingConnection(pool: Pool, sessionId: string, userId: string): Promise<PendingConnection | null> {
  const { rows } = await pool.query<{ id: string; client_id: string }>(
    `SELECT "id", "client_id" FROM "agent_connections"
     WHERE "pending_session_id" = $1 AND "user_id" = $2 AND "pending_until" > now()
     ORDER BY "pending_until" DESC LIMIT 1`,
    [sessionId, userId],
  );
  const row = rows[0];
  return row ? { id: row.id, clientId: row.client_id } : null;
}

export interface ConnectionClaims {
  /** The connection. */
  ofc: string;
  /** Its workspace. */
  ws: string;
  /** The agent registry's id, or null. */
  agent: string | null;
}

/** What an access token says about its connection; null once the connection is gone. */
export async function connectionClaims(pool: Pool, connectionId: string | undefined): Promise<ConnectionClaims | null> {
  if (!connectionId) return null;
  const { rows } = await pool.query<{ workspace_id: string; agent: string | null }>(
    `SELECT "workspace_id", "agent" FROM "agent_connections" WHERE "id" = $1`,
    [connectionId],
  );
  const row = rows[0];
  return row ? { ofc: connectionId, ws: row.workspace_id, agent: row.agent } : null;
}

/**
 * Ends every connection of a person, in every workspace: signing out the other devices, changing
 * or resetting the password. Their consents and tokens go with them (`reference_id`'s cascade).
 */
export async function endConnectionsOfPerson(pool: Pool, userId: string): Promise<number> {
  const result = await pool.query(`DELETE FROM "agent_connections" WHERE "user_id" = $1`, [userId]);
  return result.rowCount ?? 0;
}

/** A new workspace's resource (`<API_PUBLIC_URL>/mcp/w/<id>`), so agents can sign in to it. */
export async function addWorkspaceResource(pool: Pool, apiPublicUrl: string, workspaceId: string): Promise<void> {
  await pool.query(INSERT_RESOURCE_SQL, [workspaceResource(apiPublicUrl, workspaceId), resourceName(workspaceId)]);
}
