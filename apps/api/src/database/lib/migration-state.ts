// Which of this build's migrations the database lacks, for `/ready`: a new API color starts only
// once the migrate image has run (docs/development.md, "Database"). Framework-free.
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

/** The migrations folder beside this one: `src/database/migrations` in development, `dist/…` built. */
export const MIGRATIONS_DIR = join(import.meta.dirname, '..', 'migrations');

/** `1795913900300-SessionMachineGone.ts` (or `.js`, built): its timestamp. Maps and declarations are not migrations. */
export function migrationTimestamp(file: string): string | null {
  return /^(\d{13})-[A-Za-z0-9_-]+\.(?:ts|js)$/.exec(file)?.[1] ?? null;
}

/** The timestamps of this build's migrations, read once. */
let known: Promise<string[]> | null = null;
export function knownMigrations(dir = MIGRATIONS_DIR): Promise<string[]> {
  if (dir !== MIGRATIONS_DIR) return readTimestamps(dir);
  known ??= readTimestamps(dir).catch((error: unknown) => {
    known = null;
    throw error;
  });
  return known;
}

async function readTimestamps(dir: string): Promise<string[]> {
  const files = await readdir(dir);
  return [...new Set(files.map(migrationTimestamp).filter((value): value is string => value !== null))].sort();
}

/**
 * The migrations this build has and the database hasn't run, by timestamp. Ones the database has and
 * this build doesn't (a newer release ran them) don't count: every migration works with the release
 * before it.
 */
export async function pendingMigrations(query: (sql: string) => Promise<Array<{ timestamp: string | number }>>, dir?: string): Promise<string[]> {
  const [mine, applied] = await Promise.all([knownMigrations(dir), query(`SELECT "timestamp" FROM "migrations"`)]);
  const ran = new Set(applied.map((row) => String(row.timestamp)));
  return mine.filter((timestamp) => !ran.has(timestamp));
}
