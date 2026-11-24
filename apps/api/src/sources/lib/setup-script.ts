// Masking layer (a) (contracts/data-sources.md, "Database roles and masked views"): SQL for the
// database's owner to run. It makes a read-only login role, and for each audience a role and a
// schema of masked views; the runner then reads as the asker's audience through them. The masks
// in SQL match the runner's (apps/runner/src/sources/mask.rs), and masking a masked value changes
// nothing, so the runner's own masking on top agrees. Framework-free.
import { createHash } from 'node:crypto';
import { columnAccess } from './rules.js';
import type { Mask, SourceCatalog, SourceRules } from './source-types.js';

const DOTS = '•••';

export const quoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`;
const quoteLiteral = (text: string) => `'${text.replace(/'/g, "''")}'`;

/** A masked column's value in SQL, as the runner masks it. */
export function maskSql(column: string, mask: Mask): string {
  const c = quoteIdent(column);
  const text = `${c}::text`;
  const digits = `regexp_replace(${text}, '[^0-9]', '', 'g')`;
  switch (mask) {
    case 'email':
      return `CASE WHEN ${c} IS NULL THEN NULL WHEN strpos(${text}, '@') > 1 THEN left(${text}, 1) || '${DOTS}' || substr(${text}, strpos(${text}, '@')) ELSE '${DOTS}' END`;
    case 'phone':
      return `CASE WHEN ${c} IS NULL THEN NULL WHEN length(${digits}) >= 2 THEN '${DOTS}' || right(${digits}, 2) ELSE '${DOTS}' END`;
    case 'card':
      return `CASE WHEN ${c} IS NULL THEN NULL WHEN length(${digits}) >= 4 THEN '•••• ' || right(${digits}, 4) ELSE '${DOTS}' END`;
    case 'name':
      return `CASE WHEN ${c} IS NULL THEN NULL WHEN left(${text}, 1) IN ('', '•') THEN '${DOTS}' ELSE left(${text}, 1) || '${DOTS}' END`;
    case 'full':
      return `CASE WHEN ${c} IS NULL THEN NULL ELSE '${DOTS}' END`;
  }
}

export interface SetupAudience {
  /** The audience's id, or null for the default audience. */
  id: string | null;
  name: string;
  dbRole: string;
}

export interface SetupInput {
  sourceName: string;
  /** The role the source signs in as. */
  loginRole: string;
  /** The schema whose tables get views (the source's first). */
  schema: string;
  catalog: SourceCatalog | null;
  rules: SourceRules;
  /** The default audience first, then the others. */
  audiences: SetupAudience[];
}

/** One view per table: what each audience role sees of each column. */
function plan(input: SetupInput) {
  const tables = (input.catalog?.tables ?? []).filter((table) => table.schema === input.schema);
  return input.audiences.map((audience) => ({
    audience,
    views: tables
      .map((table) => ({
        table: table.name,
        columns: table.columns
          .map((column) => ({ column: column.name, ...columnAccess(input.rules, audience.id, table.schema, table.name, column.name) }))
          .filter((column) => column.access !== 'hidden'),
      }))
      .filter((view) => view.columns.length > 0),
  }));
}

/**
 * What the views hold, in a few characters: the connection test compares it with each audience
 * schema's comment to tell when the views are out of date.
 */
export function rulesFingerprint(input: SetupInput): string {
  const canonical = plan(input)
    .map(({ audience, views }) => ({
      role: audience.dbRole,
      views: views
        .map((view) => ({
          table: view.table,
          columns: view.columns.map((column) => `${column.column}:${column.access}${column.access === 'masked' ? `:${column.mask}` : ''}`).sort(),
        }))
        .sort((a, b) => a.table.localeCompare(b.table)),
    }))
    .sort((a, b) => a.role.localeCompare(b.role));
  return createHash('sha256').update(JSON.stringify({ schema: input.schema, canonical })).digest('hex').slice(0, 16);
}

/** The schema comment the connection test looks for. */
export const fingerprintComment = (fingerprint: string) => `otterflo:${fingerprint}`;

/** The setup script, for the database's owner (the owner of the tables) to run with psql. */
export function setupScript(input: SetupInput, now = new Date()): string {
  const login = quoteIdent(input.loginRole);
  const schema = quoteIdent(input.schema);
  const fingerprint = rulesFingerprint(input);
  const out: string[] = [
    `-- Otterflo: database roles and masked views for the source ${input.sourceName.replace(/[\r\n]+/g, ' ')}.`,
    `-- Generated ${now.toISOString()}, rules ${fingerprint}. Run it again whenever the rules or audiences change.`,
    '-- Run it as the owner of the tables (the views read them with the owner\'s rights), for example:',
    '--   psql "<connection string>" -v ON_ERROR_STOP=1 -f setup.sql',
    `-- Each audience's schema (otterflo_…) is dropped and made again: keep nothing else in it.`,
    `-- Set the login role's password yourself: ALTER ROLE ${login} PASSWORD '…';`,
    '',
    "SET client_encoding = 'UTF8';",
    'BEGIN;',
    '',
    `-- The role the source signs in as. It reads nothing of its own: the runner switches to an audience's role.`,
    `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ${quoteLiteral(input.loginRole)}) THEN CREATE ROLE ${login} LOGIN NOINHERIT; END IF; END $$;`,
    `ALTER ROLE ${login} LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;`,
    `ALTER ROLE ${login} SET default_transaction_read_only = on;`,
    `REVOKE ALL ON ALL TABLES IN SCHEMA ${schema} FROM ${login};`,
  ];
  for (const { audience, views } of plan(input)) {
    const role = quoteIdent(audience.dbRole);
    out.push(
      '',
      `-- ${audience.id === null ? 'The default audience (visible columns only)' : `The audience ${audience.name.replace(/[\r\n]+/g, ' ')}`}.`,
      `DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = ${quoteLiteral(audience.dbRole)}) THEN CREATE ROLE ${role} NOLOGIN; END IF; END $$;`,
      `ALTER ROLE ${role} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;`,
      `GRANT ${role} TO ${login} WITH INHERIT FALSE, SET TRUE;`,
      `DROP SCHEMA IF EXISTS ${role} CASCADE;`,
      `CREATE SCHEMA ${role};`,
      `REVOKE ALL ON SCHEMA ${role} FROM PUBLIC;`,
      `GRANT USAGE ON SCHEMA ${role} TO ${role};`,
    );
    for (const view of views) {
      const columns = view.columns.map((column) =>
        column.access === 'masked' ? `${maskSql(column.column, column.mask)} AS ${quoteIdent(column.column)}` : quoteIdent(column.column),
      );
      const name = `${role}.${quoteIdent(view.table)}`;
      out.push(
        `CREATE VIEW ${name} WITH (security_barrier) AS SELECT ${columns.join(', ')} FROM ${schema}.${quoteIdent(view.table)};`,
        `GRANT SELECT ON ${name} TO ${role};`,
      );
    }
    out.push(`COMMENT ON SCHEMA ${role} IS ${quoteLiteral(fingerprintComment(fingerprint))};`);
  }
  out.push('', 'COMMIT;', '');
  return out.join('\n');
}
