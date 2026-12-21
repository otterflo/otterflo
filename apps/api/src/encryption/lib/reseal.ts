// `node dist/cli.js keys reseal` (lib/keys-command.ts): seals every stored value again with the
// keyring's newest key, column by column, in batches. Resumable and idempotent: a value already
// sealed with the newest key is left alone, so a run that stops can simply be started again, and a
// value someone changed meanwhile is never overwritten (the update checks it is still the one read).
// Framework-free: the CLI and the e2e suite give it a query function.
import { legacyOwnerTag } from '../../cloud/lib/cloud-wire.js';
import type { Keyring } from './keyring.js';
import type { Purpose } from './purposes.js';

export type Query = (sql: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>;

interface Context {
  /** The server's own id (`server_identity`), bound into the cloud link's values. */
  serverId: string | null;
}

/** A column of sealed values, with the purpose they were sealed for and the additional data that binds each to its row. */
export interface SealedColumn {
  table: string;
  column: string;
  purpose: Purpose;
  aad: (id: string, ctx: Context) => string;
}

/** Every value the API seals with the keyring (lib/purposes.ts says what each purpose is). */
export const SEALED_COLUMNS: readonly SealedColumn[] = [
  { table: 'secrets', column: 'value_sealed', purpose: 'secret-value', aad: (id) => id },
  { table: 'model_providers', column: 'api_key_sealed', purpose: 'model-provider-key', aad: (id) => id },
  { table: 'routines', column: 'webhook_secret_sealed', purpose: 'routine-webhook-secret', aad: (id) => id },
  { table: 'sources', column: 'password_sealed', purpose: 'source-password', aad: (id) => id },
  // The row's id is the JWKS kid: only the private key changes, so storage tokens already issued still verify.
  { table: 'signing_key', column: 'private_key', purpose: 'signing-key', aad: (id) => id },
  { table: 'cloud_links', column: 'key_sealed', purpose: 'secret-value', aad: (_id, ctx) => `cloud-key:${ctx.serverId}` },
  { table: 'cloud_links', column: 'events_secret_sealed', purpose: 'secret-value', aad: (_id, ctx) => `cloud-events-secret:${ctx.serverId}` },
  { table: 'cloud_link_requests', column: 'verifier_sealed', purpose: 'secret-value', aad: (id) => `cloud-link-verifier:${id}` },
  { table: 'plugin_connect_flows', column: 'continue_url_sealed', purpose: 'secret-value', aad: (id) => `plugin-flow:${id}` },
  { table: 'plugin_accounts', column: 'password_sealed', purpose: 'secret-value', aad: (id) => `plugin-account:${id}:mail-password` },
  { table: 'plugin_accounts', column: 'smtp_password_sealed', purpose: 'secret-value', aad: (id) => `plugin-account:${id}:smtp-password` },
  { table: 'github_person_links', column: 'access_token_sealed', purpose: 'github-user-token', aad: (id) => `github-user-token:${id}:access` },
  { table: 'github_person_links', column: 'refresh_token_sealed', purpose: 'github-user-token', aad: (id) => `github-user-token:${id}:refresh` },
  { table: 'mcp_servers', column: 'oauth_client_secret_sealed', purpose: 'secret-value', aad: (id) => `mcp-server:${id}:client-secret` },
  { table: 'mcp_server_connections', column: 'credentials_sealed', purpose: 'secret-value', aad: (id) => `mcp-connection:${id}` },
  { table: 'mcp_server_sign_ins', column: 'code_verifier_sealed', purpose: 'secret-value', aad: (id) => `mcp-sign-in:${id}:verifier` },
  { table: 'mcp_server_sign_ins', column: 'client_secret_sealed', purpose: 'secret-value', aad: (id) => `mcp-sign-in:${id}:client-secret` },
];

export interface ColumnCounts {
  table: string;
  column: string;
  /** Values found. */
  sealed: number;
  /** Sealed again with the newest key in this run. */
  resealed: number;
  /** Already on the newest key. */
  current: number;
  /** Values no key of the keyring (nor BETTER_AUTH_SECRET) opens: left as they are. */
  unreadable: number;
  /** Changed by someone else between the read and the update: the next run takes them. */
  skipped: number;
}

export interface ResealReport {
  kid: string;
  columns: ColumnCounts[];
  /** Owner tags from before they were kept, stored now. */
  ownerTags: number;
}

/** Seals every stored value again with the newest key. Needs ENCRYPTION_KEYS: without it there is nothing to move onto. */
export async function resealAll(query: Query, keyring: Keyring, options: { batchSize?: number; log?: (line: string) => void } = {}): Promise<ResealReport> {
  const kid = keyring.currentKid;
  if (!kid) throw new Error('ENCRYPTION_KEYS is not set: there is no key to reseal onto.');
  const batchSize = Math.max(1, Math.min(options.batchSize ?? 500, 10_000));
  const identity = await query(`SELECT "server_id" FROM "server_identity" LIMIT 1`).catch(() => []);
  const ctx: Context = { serverId: (identity[0]?.server_id as string | undefined) ?? null };
  const columns: ColumnCounts[] = [];
  for (const target of SEALED_COLUMNS) {
    const counts = await resealColumn(query, keyring, target, ctx, batchSize);
    columns.push(counts);
    options.log?.(
      `${target.table}.${target.column}: ${counts.sealed} sealed, ${counts.resealed} resealed, ${counts.current} already on ${kid}` +
        (counts.unreadable ? `, ${counts.unreadable} unreadable` : '') +
        (counts.skipped ? `, ${counts.skipped} changed meanwhile` : ''),
    );
  }
  const ownerTags = await storeLegacyOwnerTags(query, keyring.legacyKey('cloud-owner-tag'), batchSize);
  options.log?.(`plugin_owner_tags: ${ownerTags} stored from before they were kept`);
  return { kid, columns, ownerTags };
}

async function resealColumn(query: Query, keyring: Keyring, target: SealedColumn, ctx: Context, batchSize: number): Promise<ColumnCounts> {
  const sealer = keyring.sealer(target.purpose);
  const counts: ColumnCounts = { table: target.table, column: target.column, sealed: 0, resealed: 0, current: 0, unreadable: 0, skipped: 0 };
  const t = `"${target.table}"`;
  const c = `"${target.column}"`;
  let after = '';
  for (;;) {
    const rows = await query(
      `SELECT "id"::text AS "id", ${c} AS "sealed" FROM ${t} WHERE ${c} IS NOT NULL AND "id"::text > $1 ORDER BY "id"::text LIMIT $2`,
      [after, batchSize],
    );
    if (rows.length === 0) break;
    for (const row of rows) {
      const id = row.id as string;
      const sealed = row.sealed as string;
      after = id;
      counts.sealed++;
      if (!sealer.needsReseal(sealed)) {
        counts.current++;
        continue;
      }
      let plaintext: Buffer;
      try {
        plaintext = sealer.open(sealed, target.aad(id, ctx));
      } catch {
        counts.unreadable++;
        continue;
      }
      const updated = await query(`UPDATE ${t} SET ${c} = $1 WHERE "id"::text = $2 AND ${c} = $3 RETURNING 1 AS "one"`, [
        sealer.seal(plaintext, target.aad(id, ctx)),
        id,
        sealed,
      ]);
      if (updated.length > 0) counts.resealed++;
      else counts.skipped++;
    }
    if (rows.length < batchSize) break;
  }
  return counts;
}

/**
 * Stores the owner tag of everyone who connected accounts or started a connect flow before tags were
 * kept (plugins/services/owner-tags.service.ts), as it was then. Idempotent: people with a tag are
 * left alone. Returns how many it stored.
 */
export async function storeLegacyOwnerTags(query: Query, legacyKey: Buffer, batchSize = 500): Promise<number> {
  let stored = 0;
  for (;;) {
    const owners = await query(
      `SELECT DISTINCT o."workspace_id"::text AS "workspace_id", o."user_id"::text AS "user_id" FROM (
         SELECT "workspace_id", "owner_user_id" AS "user_id" FROM "plugin_accounts" WHERE "owner_kind" = 'person' AND "owner_user_id" IS NOT NULL
         UNION SELECT "workspace_id", "user_id" FROM "plugin_connect_flows" WHERE "owner_kind" = 'person' AND "user_id" IS NOT NULL
       ) o
       WHERE NOT EXISTS (SELECT 1 FROM "plugin_owner_tags" t WHERE t."workspace_id" = o."workspace_id" AND t."user_id" = o."user_id")
         AND EXISTS (SELECT 1 FROM "users" u WHERE u."id" = o."user_id")
       LIMIT $1`,
      [batchSize],
    );
    if (owners.length === 0) return stored;
    const before = stored;
    for (const owner of owners) {
      const workspaceId = owner.workspace_id as string;
      const userId = owner.user_id as string;
      const inserted = await query(
        `INSERT INTO "plugin_owner_tags" ("workspace_id", "user_id", "tag") VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING 1 AS "one"`,
        [workspaceId, userId, legacyOwnerTag(legacyKey, workspaceId, userId)],
      );
      stored += inserted.length;
    }
    // Nothing went in (another process stored them meanwhile): don't read the same batch again.
    if (owners.length < batchSize || stored === before) return stored;
  }
}
