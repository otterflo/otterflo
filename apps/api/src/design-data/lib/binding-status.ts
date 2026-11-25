// What a binding's query came to for the caller (contracts/design.md, "Live data"): `hidden` when
// it is refused for them (a hidden column or table, a masked column used other than as it is, or a
// source they can't query), `error` for anything else. The difference matters: a hidden binding
// shows "Hidden for you", an error shows what to fix. Framework-free.
import { AppError } from '../../common/lib/errors.js';
import type { SourceCatalog } from '../../sources/lib/source-types.js';

export type Refusal = { status: 'hidden' } | { status: 'error'; error: string };

const unquote = (name: string) => name.replace(/^"|"$/g, '').replace(/""/g, '"');
/** The last part of a dotted name, as Postgres folds it: `Contacts.Email` → `email`. */
const lastPart = (name: string) => {
  const parts = name.split('.');
  const last = parts[parts.length - 1] ?? name;
  return last.startsWith('"') ? unquote(last) : last.toLowerCase();
};

/**
 * Why a query was refused. The runner's column check says "Unknown column x." both for a column
 * the asker may not see and for one that doesn't exist: the source's catalog tells them apart, so
 * a typo stays an error the designer can fix.
 */
export function refusalOf(error: unknown, catalog: SourceCatalog | null): Refusal {
  if (!(error instanceof AppError)) return { status: 'error', error: 'The query failed. Try again.' };
  const status = error.getStatus();
  if (status === 403 || status === 404) return { status: 'hidden' };
  const reason = (error.details as { details?: { reason?: unknown } } | undefined)?.details?.reason;
  if (status === 400 && reason === 'check') {
    const message = error.message;
    if (/ is masked for you\b/.test(message)) return { status: 'hidden' };
    const column = /^Unknown column (.+?)\.?$/.exec(message);
    if (column) {
      const name = lastPart(column[1]!);
      const exists = (catalog?.tables ?? []).some((table) => table.columns.some((c) => c.name === name));
      return exists ? { status: 'hidden' } : { status: 'error', error: message };
    }
    const table = /^Unknown table ([^ ]+?)\.?$/.exec(message);
    if (table) {
      const name = lastPart(table[1]!);
      const exists = (catalog?.tables ?? []).some((t) => t.name === name);
      return exists ? { status: 'hidden' } : { status: 'error', error: message };
    }
  }
  return { status: 'error', error: error.message };
}
