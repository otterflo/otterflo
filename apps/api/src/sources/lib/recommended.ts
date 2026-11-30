// Rules by column name, in bulk, and for new columns (contracts/data-sources.md, "Recommended
// rules", "Bulk rules" and "New columns"). Plain functions on the source's rules: the service
// validates, locks the source and saves. Framework-free.
import { nameRule, type NameKind, type NameRule } from './name-rules.js';
import type { Audience, CatalogColumn, CatalogTable, ColumnRule, Level, Mask, SourceCatalog, SourceRules } from './source-types.js';

/** A column of the catalog, where it is. */
export interface ColumnAt {
  schema: string;
  table: string;
  column: CatalogColumn;
  tableKind: string;
}

/** Each column once: seen as it is by everyone, by no one, or in between. */
export type Counted = 'visible' | 'masked' | 'hidden';

export interface LevelCounts {
  visible: number;
  masked: number;
  hidden: number;
}

/** The recommended rule for a column the name rules read, for the source's audiences. */
export function recommendedRule(rule: NameRule, audiences: readonly Audience[]): ColumnRule {
  const level: Level = rule.kind === 'secret' ? 'hidden' : rule.kind === 'personal' ? 'masked' : 'visible';
  return {
    default: level === 'visible' ? 'visible' : 'hidden',
    audiences: Object.fromEntries(audiences.map((audience) => [audience.id, level])),
    mask: rule.mask,
  };
}

/** An admin's change merged onto a rule, as PATCH …/rules merges it. */
export interface RuleEntry {
  default?: 'visible' | 'hidden';
  audiences?: Record<string, Level>;
  mask?: Mask;
}

export function merged(rule: ColumnRule | undefined, entry: RuleEntry): ColumnRule {
  const next: ColumnRule = structuredClone(rule ?? {});
  if (entry.default !== undefined) next.default = entry.default;
  if (entry.audiences) next.audiences = { ...next.audiences, ...entry.audiences };
  if (entry.mask !== undefined) next.mask = entry.mask;
  return next;
}

/** Every level a rule gives: the default audience's, then each audience's. */
function levels(rule: ColumnRule, audiences: readonly Audience[]): Level[] {
  return [rule.default === 'visible' ? 'visible' : 'hidden', ...audiences.map((audience) => rule.audiences?.[audience.id] ?? 'hidden')];
}

/** A column counted once: `visible` when everyone sees it as it is, `hidden` when no one sees it. */
export function counted(rule: ColumnRule, audiences: readonly Audience[]): Counted {
  const all = levels(rule, audiences);
  if (all.every((level) => level === 'visible')) return 'visible';
  if (all.every((level) => level === 'hidden')) return 'hidden';
  return 'masked';
}

/** One column a change sets, with the rule it gets. */
export interface PlannedColumn extends ColumnAt {
  rule: ColumnRule;
  name: NameRule;
  overridden: boolean;
}

export interface Summary {
  counts: { columns: number } & LevelCounts;
  audiences: Array<{ id: string | null; name: string } & LevelCounts>;
  columns: Array<{
    schema: string;
    table: string;
    column: string;
    type: string;
    level: 'masked' | 'hidden';
    kind: NameKind;
    reason: string | null;
    default: 'visible' | 'hidden';
    audiences: Record<string, Level>;
    mask: Mask;
    overridden: boolean;
  }>;
  truncated: boolean;
}

/** At most this many columns are listed (the counts are complete). */
export const SUMMARY_COLUMNS = 5_000;

const zero = (): LevelCounts => ({ visible: 0, masked: 0, hidden: 0 });

/** The dry run's numbers and its list of masked and hidden columns. */
export function summarize(planned: readonly PlannedColumn[], audiences: readonly Audience[], limit = SUMMARY_COLUMNS): Summary {
  const counts = { columns: planned.length, ...zero() };
  const byAudience = [...audiences.map((audience) => ({ id: audience.id as string | null, name: audience.name, ...zero() })), { id: null, name: 'Default', ...zero() }];
  const columns: Summary['columns'] = [];
  let truncated = false;
  for (const item of planned) {
    const level = counted(item.rule, audiences);
    counts[level] += 1;
    audiences.forEach((audience, index) => {
      byAudience[index]![item.rule.audiences?.[audience.id] ?? 'hidden'] += 1;
    });
    byAudience[audiences.length]![item.rule.default === 'visible' ? 'visible' : 'hidden'] += 1;
    if (level === 'visible') continue;
    if (columns.length >= limit) {
      truncated = true;
      continue;
    }
    columns.push({
      schema: item.schema,
      table: item.table,
      column: item.column.name,
      type: item.column.type,
      level,
      kind: item.name.kind,
      reason: item.name.reason,
      default: item.rule.default === 'visible' ? 'visible' : 'hidden',
      audiences: Object.fromEntries(audiences.map((audience) => [audience.id, item.rule.audiences?.[audience.id] ?? 'hidden'])),
      mask: item.rule.mask ?? 'full',
      overridden: item.overridden,
    });
  }
  return { counts, audiences: byAudience, columns, truncated };
}

/** The catalog's columns, in its order, kept to a schema or one of its tables. */
export function columnsIn(catalog: SourceCatalog | null, scope: { schema?: string; table?: string } = {}): ColumnAt[] {
  const out: ColumnAt[] = [];
  for (const table of catalog?.tables ?? []) {
    if (scope.schema !== undefined && table.schema !== scope.schema) continue;
    if (scope.table !== undefined && table.name !== scope.table) continue;
    for (const column of table.columns) out.push({ schema: table.schema, table: table.name, column, tableKind: table.kind });
  }
  return out;
}

export const ruleOf = (rules: SourceRules, at: { schema: string; table: string; column: string }) => rules[at.schema]?.[at.table]?.[at.column];

export function withRule(rules: SourceRules, at: { schema: string; table: string; column: string }, rule: ColumnRule): void {
  rules[at.schema] ??= {};
  rules[at.schema]![at.table] ??= {};
  rules[at.schema]![at.table]![at.column] = rule;
}

/** A column's key, for overrides and lookups. */
export const keyOf = (schema: string, table: string, column: string) => `${schema}\u0000${table}\u0000${column}`;

/**
 * What the recommended rules set: each column in scope with no rule (every column, with
 * `replace`), at its recommendation, with the admin's overrides merged on. `overrides` keys are
 * `keyOf(...)`; the service checks they name planned columns.
 */
export function planRecommended(
  catalog: SourceCatalog | null,
  rules: SourceRules,
  audiences: readonly Audience[],
  options: { schema?: string; table?: string; replace?: boolean; overrides?: ReadonlyMap<string, RuleEntry> },
): PlannedColumn[] {
  return columnsIn(catalog, options)
    .filter((at) => options.replace || !ruleOf(rules, { schema: at.schema, table: at.table, column: at.column.name }))
    .map((at) => {
      const name = nameRule(at.column.name, at.table);
      const override = options.overrides?.get(keyOf(at.schema, at.table, at.column.name));
      const recommended = recommendedRule(name, audiences);
      return { ...at, name, rule: override ? merged(recommended, override) : recommended, overridden: override !== undefined };
    });
}

/** A bulk change: levels per audience and the default audience's, and a mask. */
export interface BulkChange extends RuleEntry {
  includeSecrets?: boolean;
}

/** Whether a change shows a column to anyone: visible or masked for some audience. */
const shows = (change: RuleEntry) => change.default === 'visible' || Object.values(change.audiences ?? {}).some((level) => level !== 'hidden');

/**
 * What a bulk change sets in a schema or table, and the secret-looking columns it leaves out
 * (unless `includeSecrets`, or the change only hides). Without a mask, each column keeps its
 * own; one with no rule takes the mask its name suggests.
 */
export function planBulk(
  catalog: SourceCatalog | null,
  rules: SourceRules,
  scope: { schema: string; table?: string },
  change: BulkChange,
): { planned: Array<ColumnAt & { rule: ColumnRule }>; skipped: Array<ColumnAt & { reason: string }> } {
  const planned: Array<ColumnAt & { rule: ColumnRule }> = [];
  const skipped: Array<ColumnAt & { reason: string }> = [];
  for (const at of columnsIn(catalog, scope)) {
    const ref = { schema: at.schema, table: at.table, column: at.column.name };
    const name = nameRule(at.column.name, at.table);
    if (name.kind === 'secret' && !change.includeSecrets && shows(change)) {
      skipped.push({ ...at, reason: name.reason ?? 'Looks like a secret' });
      continue;
    }
    const current = ruleOf(rules, ref);
    const mask = change.mask ?? current?.mask ?? name.mask;
    planned.push({ ...at, rule: merged(current, { ...change, mask }) });
  }
  return { planned, skipped };
}

/**
 * The columns a new introspection found that the previous one didn't have, and that have no
 * rule. None on a source's first introspection.
 */
export function newColumns(previous: SourceCatalog | null, next: SourceCatalog, rules: SourceRules): ColumnAt[] {
  if (!previous) return [];
  const known = new Set(previous.tables.flatMap((table: CatalogTable) => table.columns.map((column) => keyOf(table.schema, table.name, column.name))));
  return columnsIn(next).filter((at) => !known.has(keyOf(at.schema, at.table, at.column.name)) && !ruleOf(rules, { schema: at.schema, table: at.table, column: at.column.name }));
}
