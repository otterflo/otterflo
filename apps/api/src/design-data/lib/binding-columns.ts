// Which of a source's columns a binding's query names, for "Who sees values" (contracts/design.md,
// "Live data", `audiences`). Worked out from the words of the query against the source's catalog:
// a table counts when its name appears, and a column of it when its name does. It can count a
// column the query doesn't use (a name shared by two tables), never miss one it does, so the
// answer errs toward showing less. The runner's column check stays what decides. Framework-free.
import type { SourceCatalog } from '../../sources/lib/source-types.js';

export interface NamedColumn {
  schema: string;
  table: string;
  column: string;
}

/** The identifiers of a query, outside strings and comments: bare ones folded to lower case, quoted ones as written. */
export function identifiers(sql: string): Set<string> {
  const out = new Set<string>();
  let i = 0;
  while (i < sql.length) {
    const char = sql[i]!;
    const next = sql[i + 1];
    if (char === '-' && next === '-') {
      const end = sql.indexOf('\n', i);
      i = end < 0 ? sql.length : end + 1;
    } else if (char === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end < 0 ? sql.length : end + 2;
    } else if (char === "'") {
      i += 1;
      while (i < sql.length) {
        if (sql[i] === "'" && sql[i + 1] === "'") i += 2;
        else if (sql[i] === "'") break;
        else i += 1;
      }
      i += 1;
    } else if (char === '$' && /[A-Za-z_$]/.test(next ?? '')) {
      // A dollar-quoted string: $tag$ … $tag$.
      const tag = /^\$[A-Za-z_]*\$/.exec(sql.slice(i))?.[0];
      if (!tag) {
        i += 1;
        continue;
      }
      const end = sql.indexOf(tag, i + tag.length);
      i = end < 0 ? sql.length : end + tag.length;
    } else if (char === '"') {
      let name = '';
      i += 1;
      while (i < sql.length) {
        if (sql[i] === '"' && sql[i + 1] === '"') {
          name += '"';
          i += 2;
        } else if (sql[i] === '"') break;
        else name += sql[i++];
      }
      i += 1;
      if (name) out.add(name);
    } else if (/[A-Za-z_]/.test(char)) {
      const match = /^[A-Za-z_][A-Za-z0-9_$]*/.exec(sql.slice(i))![0];
      out.add(match.toLowerCase());
      i += match.length;
    } else {
      i += 1;
    }
  }
  return out;
}

/** The catalog's columns a query names, table by table. */
export function namedColumns(sql: string, catalog: SourceCatalog | null): NamedColumn[] {
  const words = identifiers(sql);
  const out: NamedColumn[] = [];
  for (const table of catalog?.tables ?? []) {
    if (!words.has(table.name)) continue;
    for (const column of table.columns) {
      if (words.has(column.name)) out.push({ schema: table.schema, table: table.name, column: column.name });
    }
  }
  return out;
}
