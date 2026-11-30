// `node dist/cli.js keys …` (src/cli.ts): the encryption keyring's commands for the server's operator
// (docs/self-hosting/encryption-keys.md). Framework-free.
import type { Keyring } from './keyring.js';
import { type Query, resealAll, SEALED_COLUMNS } from './reseal.js';

export const KEYS_USAGE = `Usage:
  node dist/cli.js keys status
  node dist/cli.js keys reseal [--batch-size <n>]

status counts the stored values by the key they are sealed with: a kid of ENCRYPTION_KEYS, or
"legacy" (sealed with BETTER_AUTH_SECRET, before the keyring). reseal seals every value again with
the newest key of ENCRYPTION_KEYS, in batches (default 500): run it after adding a key, and before
removing an older one. It can be stopped and started again. Both read DATABASE_URL, BETTER_AUTH_SECRET
and ENCRYPTION_KEYS (with its kms: keys, AWS's credentials and region).`;

export type KeysCommand = { kind: 'status' } | { kind: 'reseal'; batchSize: number } | { kind: 'help' };

export class KeysUsageError extends Error {}

/** `status`, `reseal [--batch-size n]`, the words after `keys`. */
export function parseKeysCommand(argv: readonly string[]): KeysCommand {
  const [action, ...rest] = argv;
  if (!action || action === '--help' || action === '-h' || rest.includes('--help')) return { kind: 'help' };
  if (action === 'status') {
    if (rest.length) throw new KeysUsageError(`keys status takes no options.`);
    return { kind: 'status' };
  }
  if (action !== 'reseal') throw new KeysUsageError(`Unknown command keys ${action}.`);
  let batchSize = 500;
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    const value = arg === '--batch-size' ? rest[++i] : arg.startsWith('--batch-size=') ? arg.slice('--batch-size='.length) : null;
    if (value === null) throw new KeysUsageError(`Unknown option ${arg}.`);
    if (!value || !/^[0-9]+$/.test(value) || Number(value) < 1 || Number(value) > 10_000) throw new KeysUsageError('--batch-size takes a whole number from 1 to 10000.');
    batchSize = Number(value);
  }
  return { kind: 'reseal', batchSize };
}

export interface KeysOutput {
  lines: string[];
  error?: string;
  code: 0 | 1;
}

export async function runKeysCommand(command: Exclude<KeysCommand, { kind: 'help' }>, query: Query, keyring: Keyring): Promise<KeysOutput> {
  if (command.kind === 'status') {
    const lines = [keyring.configured ? `ENCRYPTION_KEYS: ${keyring.keys.map((k) => k.kid).join(', ')} (${keyring.currentKid} seals)` : 'ENCRYPTION_KEYS is not set: values are sealed with BETTER_AUTH_SECRET, as before the keyring.'];
    for (const { table, column } of SEALED_COLUMNS) {
      const rows = await query(
        `SELECT CASE WHEN split_part("${column}", '.', 1) = 'v2' THEN split_part("${column}", '.', 2) ELSE 'legacy' END AS "key", count(*)::int AS "n"
         FROM "${table}" WHERE "${column}" IS NOT NULL GROUP BY 1 ORDER BY 1`,
      );
      lines.push(`${table}.${column}: ${rows.length ? rows.map((r) => `${r.n as number} ${r.key as string}`).join(', ') : 'none'}`);
    }
    return { lines, code: 0 };
  }
  if (!keyring.configured) return { lines: [], error: 'ENCRYPTION_KEYS is not set: there is no key to reseal onto.', code: 1 };
  const lines: string[] = [];
  const report = await resealAll(query, keyring, { batchSize: command.batchSize, log: (line) => lines.push(line) });
  const unreadable = report.columns.reduce((n, c) => n + c.unreadable, 0);
  const resealed = report.columns.reduce((n, c) => n + c.resealed, 0);
  const skipped = report.columns.reduce((n, c) => n + c.skipped, 0);
  lines.push(`Resealed ${resealed} values onto ${report.kid}.` + (skipped ? ` ${skipped} changed meanwhile: run it again.` : ''));
  if (unreadable) return { lines, error: `${unreadable} values open with no key of ENCRYPTION_KEYS nor BETTER_AUTH_SECRET: they were left as they are.`, code: 1 };
  return { lines, code: 0 };
}
