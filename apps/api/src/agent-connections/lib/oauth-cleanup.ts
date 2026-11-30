// What the OAuth server's tables shed (contracts/agents-anywhere.md, "Better Auth: what fits"):
// Better Auth never deletes an expired token itself. Framework-free statements, run in batches by
// OAuthCleanupService once a day.

const DAY_MS = 24 * 60 * 60_000;

export const OAUTH_CLEANUP = {
  /** Tokens are deleted a day after they expire or are revoked. */
  tokenGraceDays: 1,
  /** A connection the consent page prepared and nobody allowed. */
  unconsentedDays: 1,
  /** A connection unused this long ends (contracts/agents-anywhere.md, "Tokens"). */
  unusedConnectionDays: 90,
  /** A client an agent registered (or found from its metadata document) with no connection this long. */
  idleClientDays: 30,
} as const;

/** One daily cleanup across instances, as the retention sweep's lock. */
export const OAUTH_CLEANUP_LOCK_KEY = 'otterflo:oauth-cleanup:daily';

export const before = (now: Date, days: number) => new Date(now.getTime() - days * DAY_MS);

/** Each step: a statement that deletes at most `$2` rows older than `$1`, and says how many. */
export const OAUTH_CLEANUP_STEPS: ReadonlyArray<{ name: string; days: number; sql: string }> = [
  {
    name: 'refresh tokens',
    days: OAUTH_CLEANUP.tokenGraceDays,
    sql: `DELETE FROM "oauth_refresh_tokens" WHERE "id" IN (
      SELECT "id" FROM "oauth_refresh_tokens" WHERE "expires_at" < $1 OR "revoked" < $1 LIMIT $2 FOR UPDATE SKIP LOCKED) RETURNING 1`,
  },
  {
    name: 'access tokens',
    days: OAUTH_CLEANUP.tokenGraceDays,
    sql: `DELETE FROM "oauth_access_tokens" WHERE "id" IN (
      SELECT "id" FROM "oauth_access_tokens" WHERE "expires_at" < $1 OR "revoked" < $1 LIMIT $2 FOR UPDATE SKIP LOCKED) RETURNING 1`,
  },
  {
    name: 'client assertions',
    days: OAUTH_CLEANUP.tokenGraceDays,
    sql: `DELETE FROM "oauth_client_assertions" WHERE "id" IN (
      SELECT "id" FROM "oauth_client_assertions" WHERE "expires_at" < $1 LIMIT $2 FOR UPDATE SKIP LOCKED) RETURNING 1`,
  },
  {
    name: 'unallowed connections',
    days: OAUTH_CLEANUP.unconsentedDays,
    sql: `DELETE FROM "agent_connections" WHERE "id" IN (
      SELECT ac."id" FROM "agent_connections" ac
      WHERE ac."created_at" < $1 AND (ac."pending_until" IS NULL OR ac."pending_until" < $1)
        AND NOT EXISTS (SELECT 1 FROM "oauth_consents" c WHERE c."reference_id" = ac."id")
      LIMIT $2 FOR UPDATE SKIP LOCKED) RETURNING 1`,
  },
  {
    name: 'unused connections',
    days: OAUTH_CLEANUP.unusedConnectionDays,
    sql: `DELETE FROM "agent_connections" WHERE "id" IN (
      SELECT "id" FROM "agent_connections" WHERE COALESCE("last_used_at", "created_at") < $1 LIMIT $2 FOR UPDATE SKIP LOCKED) RETURNING 1`,
  },
  {
    name: 'idle clients',
    days: OAUTH_CLEANUP.idleClientDays,
    sql: `DELETE FROM "oauth_clients" WHERE "id" IN (
      SELECT c."id" FROM "oauth_clients" c
      WHERE c."user_id" IS NULL AND COALESCE(c."updated_at", c."created_at") < $1
        AND NOT EXISTS (SELECT 1 FROM "agent_connections" ac WHERE ac."client_id" = c."client_id")
      LIMIT $2 FOR UPDATE SKIP LOCKED) RETURNING 1`,
  },
  {
    // An app-made client whose person left the workspace (their agent_clients row went with it);
    // a day old at least, so a client being made right now is never taken.
    name: 'orphaned app clients',
    days: 1,
    sql: `DELETE FROM "oauth_clients" WHERE "id" IN (
      SELECT c."id" FROM "oauth_clients" c
      WHERE c."user_id" IS NOT NULL AND COALESCE(c."created_at", $1) <= $1
        AND NOT EXISTS (SELECT 1 FROM "agent_clients" a WHERE a."client_id" = c."client_id")
      LIMIT $2 FOR UPDATE SKIP LOCKED) RETURNING 1`,
  },
];
