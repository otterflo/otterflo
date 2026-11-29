// The shapes of a data source's settings (contracts/data-sources.md). Framework-free.

export const SOURCE_KINDS = ['postgres'] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export const SSL_MODES = ['disable', 'prefer', 'require'] as const;
export type SslMode = (typeof SSL_MODES)[number];

export const ENFORCEMENTS = ['checker', 'database'] as const;
export type Enforcement = (typeof ENFORCEMENTS)[number];

export const SOURCE_STATUSES = ['untested', 'ready', 'warning', 'refused', 'unreachable'] as const;
export type SourceStatus = (typeof SOURCE_STATUSES)[number];

export const LEVELS = ['visible', 'masked', 'hidden'] as const;

/** What columns that appear later get (contracts/data-sources.md, "New columns"). */
export const NEW_COLUMN_POLICIES = ['recommended', 'hidden'] as const;
export type NewColumnPolicy = (typeof NEW_COLUMN_POLICIES)[number];
export type Level = (typeof LEVELS)[number];

/** How a masked value is shown (apps/runner/src/sources/mask.rs). */
export const MASKS = ['email', 'phone', 'card', 'name', 'full'] as const;
export type Mask = (typeof MASKS)[number];

/** Where the source is, without its password. */
export interface SourceConnection {
  host: string;
  port: number;
  database: string;
  user: string;
  sslMode: SslMode;
}

/** An audience: a set of teams, kept most permissive first. */
export interface Audience {
  id: string;
  name: string;
  teamIds: string[];
  /** Its database role (and view schema) under `enforcement: "database"`. */
  dbRole: string | null;
}

/** One column's rule: the default audience's level, each audience's, and the mask. */
export interface ColumnRule {
  /** The default audience sees a column only when this is `visible`. */
  default?: 'visible' | 'hidden';
  audiences?: Record<string, Level>;
  mask?: Mask;
}

/** Rules by schema, table and column. A column without one is hidden for everyone. */
export type SourceRules = Record<string, Record<string, Record<string, ColumnRule>>>;

export interface CatalogColumn {
  name: string;
  type: string;
  nullable: boolean;
  primaryKey: boolean;
}

export interface CatalogTable {
  schema: string;
  name: string;
  kind: string;
  rows: number;
  columns: CatalogColumn[];
}

/** What the last introspection found. */
export interface SourceCatalog {
  tables: CatalogTable[];
  truncated: boolean;
}

/** The connection test as the runner reports it (apps/runner/src/sources/postgres.rs). */
export interface RunnerCheck {
  serverVersion: string;
  user: string;
  transactionReadOnly: boolean;
  superuser: boolean;
  replication: boolean;
  bypassRls: boolean;
  createDb: boolean;
  createRole: boolean;
  writable: { count: number; tables: string[] };
  create: { database: boolean; schemas: string[] };
  roles: Array<{
    role: string;
    exists: boolean;
    superuser: boolean;
    canSet: boolean;
    writable: { count: number; tables: string[] };
    schema: { exists: boolean; views: number; comment: string | null };
  }>;
}

/** The connection test, as the API keeps and returns it. */
export interface SourceCheck {
  status: SourceStatus;
  message: string | null;
  problems: string[];
  warnings: string[];
  serverVersion: string | null;
  tables: number;
}

/** A level and its mask, as one audience sees one column. */
export interface ColumnAccess {
  access: Level;
  mask: Mask;
}

/** The default audience's role, unless the source names another. */
export const DEFAULT_DB_ROLE = 'otterflo_default';

/** Audience roles the setup script makes: they start with otterflo_, so the script never touches the database's own schemas. */
export const DB_ROLE_PATTERN = /^otterflo_[a-z0-9_]{1,54}$/;

/** A role named after an audience: `Customer success` → `otterflo_customer_success`. */
export function dbRoleFor(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 54);
  return `otterflo_${slug || 'audience'}`;
}
