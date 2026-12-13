/**
 * Recommended and bulk rules as plain functions (contracts/data-sources.md, "Recommended rules",
 * "Bulk rules"): the dry run's summary in words, its columns by table, the admin's changes to it
 * before Apply, and a bulk change's body. The server's name rules decide; nothing here guesses.
 */
import type { BulkInput, BulkResult, Level, LevelCounts, Mask, RecommendedColumn, RulesPatchColumn, RulesTable } from "./api";
import { columnKey, toPatch, type ColumnDraft, type RulesDraft } from "./rules";

const number = (n: number) => n.toLocaleString("en-US");

/** "412 visible · 38 masked · 9 hidden". */
export function countsText(counts: Pick<LevelCounts, "visible" | "masked" | "hidden">): string {
  return `${number(counts.visible)} visible · ${number(counts.masked)} masked · ${number(counts.hidden)} hidden`;
}

type ColumnGroup<T> = { schema: string; table: string; kind?: string; columns: T[] };

/** Columns in their tables, in the order they came: one group per `schema.table`. */
export function groupByTable<T extends { schema: string; table: string }>(
  columns: readonly T[],
  tables: readonly Pick<RulesTable, "schema" | "name" | "kind">[] = [],
): ColumnGroup<T>[] {
  const kinds = new Map(tables.map((table) => [JSON.stringify([table.schema, table.name]), table.kind]));
  const groups: ColumnGroup<T>[] = [];
  const byKey = new Map<string, ColumnGroup<T>>();
  for (const column of columns) {
    const key = JSON.stringify([column.schema, column.table]);
    let group = byKey.get(key);
    if (!group) {
      group = { schema: column.schema, table: column.table, kind: kinds.get(key), columns: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.columns.push(column);
  }
  return groups;
}

/** A table's name as the list shows it: the schema only when it isn't `public`. */
export const tableLabel = (schema: string, table: string) => (schema === "public" ? table : `${schema}.${table}`);

/** One column's level counted once: visible to everyone, hidden from everyone, or anything between. */
export function countedLevel(column: { default: "visible" | "hidden"; audiences: Readonly<Record<string, Level>> }, audienceIds: readonly string[]): Level {
  const levels = [column.default, ...audienceIds.map((id) => column.audiences[id] ?? "hidden")];
  if (levels.every((level) => level === "visible")) return "visible";
  if (levels.every((level) => level === "hidden")) return "hidden";
  return "masked";
}

// The admin's changes to the dry run ------------------------------------------------------

/** Changes by column key, merged onto each column's recommendation and sent as `overrides`. */
export type Overrides = RulesDraft;

/** A recommended column with the admin's change applied. */
export function withOverride(column: RecommendedColumn, override: ColumnDraft | undefined): RecommendedColumn {
  if (!override) return column;
  return {
    ...column,
    audiences: { ...column.audiences, ...override.audiences },
    default: override.default ?? column.default,
    mask: override.mask ?? column.mask,
    overridden: true,
  };
}

const keyOf = (column: { schema: string; table: string; column: string }) => columnKey(column);

/** Sets one audience's level (`null`: the default audience, visible or hidden only) on a column. */
export function overrideLevel(overrides: Overrides, column: { schema: string; table: string; column: string }, audienceId: string | null, level: Level): Overrides {
  const key = keyOf(column);
  const current = overrides[key] ?? {};
  const next: ColumnDraft =
    audienceId === null
      ? { ...current, default: level === "visible" ? "visible" : "hidden" }
      : { ...current, audiences: { ...current.audiences, [audienceId]: level } };
  return { ...overrides, [key]: next };
}

export function overrideMask(overrides: Overrides, column: { schema: string; table: string; column: string }, mask: Mask): Overrides {
  const key = keyOf(column);
  return { ...overrides, [key]: { ...(overrides[key] ?? {}), mask } };
}

/** Takes a column's change back: it gets the recommendation again. */
export function resetOverride(overrides: Overrides, column: { schema: string; table: string; column: string }): Overrides {
  const { [keyOf(column)]: _, ...rest } = overrides;
  return rest;
}

/** The changes as the API's `overrides`. */
export const overridesInput = (overrides: Overrides): RulesPatchColumn[] => toPatch(overrides);

/**
 * The rows the dialog lists: the dry run's columns (masked or hidden for someone), plus columns the
 * admin changed that the dry run no longer lists because they are now visible to everyone, so a
 * changed row never jumps out of the list. Each with the admin's change on top.
 */
export function listedColumns(
  shown: readonly RecommendedColumn[],
  seen: ReadonlyMap<string, RecommendedColumn>,
  overrides: Overrides,
): Array<RecommendedColumn & { key: string }> {
  const rows = shown.map((column) => ({ ...withOverride(column, overrides[keyOf(column)]), key: keyOf(column) }));
  const listed = new Set(rows.map((row) => row.key));
  for (const key of Object.keys(overrides)) {
    if (listed.has(key)) continue;
    const before = seen.get(key);
    if (before) rows.push({ ...withOverride(before, overrides[key]), key });
  }
  const order = new Map<string, number>();
  for (const column of seen.values()) order.set(keyOf(column), order.size);
  return rows.sort((a, b) => (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0));
}

// Bulk rules -------------------------------------------------------------------------------

/** A level to set, or `keep` to leave an audience as it is. */
export type BulkChoice = Level | "keep";

export interface BulkForm {
  schema: string;
  /** Null: every table of the schema. */
  table: string | null;
  /** By audience id; `default` is the default audience (visible or hidden only). */
  levels: Readonly<Record<string, BulkChoice>>;
  mask: Mask | "keep";
  includeSecrets: boolean;
}

/** The form as `POST …/rules/bulk` takes it, or null while it changes nothing. */
export function bulkInput(form: BulkForm): Omit<BulkInput, "dryRun"> | null {
  const audiences: Record<string, Level> = {};
  let defaultLevel: "visible" | "hidden" | undefined;
  for (const [id, choice] of Object.entries(form.levels)) {
    if (choice === "keep") continue;
    if (id === "default") defaultLevel = choice === "visible" ? "visible" : "hidden";
    else audiences[id] = choice;
  }
  const hasAudiences = Object.keys(audiences).length > 0;
  if (!hasAudiences && defaultLevel === undefined && form.mask === "keep") return null;
  return {
    schema: form.schema,
    ...(form.table ? { table: form.table } : {}),
    ...(defaultLevel ? { default: defaultLevel } : {}),
    ...(hasAudiences ? { audiences } : {}),
    ...(form.mask !== "keep" ? { mask: form.mask } : {}),
    ...(form.includeSecrets ? { includeSecrets: true } : {}),
  };
}

/** "Sets 24 columns · 2 secret-looking columns left out". */
export function bulkText(result: Pick<BulkResult, "columns" | "skipped">): string {
  const sets = `Sets ${number(result.columns)} ${result.columns === 1 ? "column" : "columns"}`;
  const skipped = result.skipped.length;
  return skipped ? `${sets} · ${number(skipped)} secret-looking ${skipped === 1 ? "column" : "columns"} left out` : sets;
}
