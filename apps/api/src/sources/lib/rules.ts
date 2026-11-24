// Who gets which audience, and what each audience sees of each column (contracts/data-sources.md,
// "Audiences" and "Column rules"). Everything not set is hidden. Framework-free.
import type { Audience, ColumnAccess, Mask, SourceCatalog, SourceRules } from './source-types.js';

const HIDDEN: ColumnAccess = { access: 'hidden', mask: 'full' };

/**
 * A person's audience: the first in the source's list (most permissive first) that has one of
 * their teams, or null for the default audience.
 */
export function audienceFor(audiences: Audience[], teamIds: Iterable<string>): Audience | null {
  const theirs = new Set(teamIds);
  return audiences.find((audience) => audience.teamIds.some((teamId) => theirs.has(teamId))) ?? null;
}

/** What an audience (null: the default audience) sees of one column. */
export function columnAccess(rules: SourceRules, audienceId: string | null, schema: string, table: string, column: string): ColumnAccess {
  const rule = rules[schema]?.[table]?.[column];
  if (!rule) return HIDDEN;
  const mask: Mask = rule.mask ?? 'full';
  if (audienceId === null) return rule.default === 'visible' ? { access: 'visible', mask } : HIDDEN;
  const level = rule.audiences?.[audienceId] ?? 'hidden';
  return { access: level, mask };
}

/** The asker's levels for the runner: visible and masked columns only, by table. */
export interface TableRules {
  schema: string;
  table: string;
  columns: Record<string, { access: 'visible' | 'masked'; mask?: Mask }>;
}

export function tableRulesFor(catalog: SourceCatalog | null, rules: SourceRules, audienceId: string | null): TableRules[] {
  const out: TableRules[] = [];
  for (const table of catalog?.tables ?? []) {
    const columns: TableRules['columns'] = {};
    for (const column of table.columns) {
      const seen = columnAccess(rules, audienceId, table.schema, table.name, column.name);
      if (seen.access === 'visible') columns[column.name] = { access: 'visible' };
      else if (seen.access === 'masked') columns[column.name] = { access: 'masked', mask: seen.mask };
    }
    if (Object.keys(columns).length) out.push({ schema: table.schema, table: table.name, columns });
  }
  return out;
}

/** The levels a new audience starts with: the default audience's. */
export function withNewAudience(rules: SourceRules, audienceId: string): SourceRules {
  const next: SourceRules = structuredClone(rules);
  for (const tables of Object.values(next)) {
    for (const columns of Object.values(tables)) {
      for (const rule of Object.values(columns)) {
        rule.audiences = { ...rule.audiences, [audienceId]: rule.default === 'visible' ? 'visible' : 'hidden' };
      }
    }
  }
  return next;
}

/** The rules without an audience that was deleted. */
export function withoutAudience(rules: SourceRules, audienceId: string): SourceRules {
  const next: SourceRules = structuredClone(rules);
  for (const tables of Object.values(next)) {
    for (const columns of Object.values(tables)) {
      for (const rule of Object.values(columns)) {
        if (rule.audiences) delete rule.audiences[audienceId];
      }
    }
  }
  return next;
}
