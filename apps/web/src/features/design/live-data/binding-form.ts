/*
 * Binding a layer to a new query (W108): the draft the dialog edits, its checks, and the
 * binding it saves into design.json (contracts/design.md, "Live data").
 */
import type { Binding } from "@otterflo/design";
import { needsLabel, type Refresh, type Shape } from "./labels";

export type FormatStyle = NonNullable<Binding["format"]>["style"];

export interface BindingDraft {
  source: string | null;
  sql: string;
  shape: Shape;
  /** Column names, once the query is checked. */
  label: string | null;
  value: string | null;
  style: FormatStyle;
  /** For `currency`. */
  currency: string;
  compact: boolean;
  refresh: Refresh;
  title: string;
}

/** What checking the query found: its columns, in order, and how many rows came back. */
export interface CheckedQuery {
  /** The draft's source and SQL when it was checked: a change makes it stale. */
  source: string;
  sql: string;
  columns: { name: string; type: string | null; masked: boolean }[];
  rows: number;
}

export type DraftField = "source" | "sql" | "check" | "label" | "value" | "title" | "currency";

/** The longest query the column check takes (contracts/data-sources.md, "Limits"). */
export const MAX_SQL = 20_000;
export const MAX_TITLE = 80;

export function emptyDraft(source: string | null = null): BindingDraft {
  return { source, sql: "", shape: "value", label: null, value: null, style: "number", currency: "USD", compact: false, refresh: "hourly", title: "" };
}

export function draftFromBinding(binding: Binding): BindingDraft {
  return {
    source: binding.source,
    sql: binding.sql,
    shape: binding.shape,
    label: binding.fields.label ?? null,
    value: binding.fields.value,
    style: binding.format?.style ?? "number",
    currency: binding.format?.currency ?? "USD",
    compact: Boolean(binding.format?.compact),
    refresh: binding.refresh ?? "manual",
    title: binding.title ?? "",
  };
}

/** Why the SQL can't be sent, in plain words, or null. The runner's column check has the last word. */
export function sqlProblem(sql: string): string | null {
  const text = sql.trim();
  if (!text) return "Write a query.";
  if (text.length > MAX_SQL) return `Keep the query under ${MAX_SQL.toLocaleString("en-US")} characters.`;
  if (!/^(select|with)\b/i.test(text)) return "Start with SELECT or WITH. Live data only reads.";
  if (/;\s*\S/.test(text.replace(/'(?:[^']|'')*'/g, "''"))) return "Use one statement.";
  return null;
}

/** Whether the check still describes the draft. */
export function checkIsCurrent(draft: BindingDraft, checked: CheckedQuery | null): checked is CheckedQuery {
  return Boolean(checked && checked.source === draft.source && checked.sql.trim() === draft.sql.trim());
}

/** Each field's problem, in plain words. Empty when the draft can be saved. */
export function validateDraft(draft: BindingDraft, checked: CheckedQuery | null): Partial<Record<DraftField, string>> {
  const errors: Partial<Record<DraftField, string>> = {};
  if (!draft.source) errors.source = "Pick a source.";
  const sql = sqlProblem(draft.sql);
  if (sql) errors.sql = sql;
  if (!errors.source && !errors.sql && !checkIsCurrent(draft, checked)) errors.check = "Check the query before saving.";
  const columns = checkIsCurrent(draft, checked) ? new Set(checked.columns.map((column) => column.name)) : null;
  if (!draft.value) errors.value = "Pick the column with the value.";
  else if (columns && !columns.has(draft.value)) errors.value = `The query has no column ${draft.value}.`;
  if (needsLabel(draft.shape)) {
    if (!draft.label) errors.label = "Pick the column with the labels.";
    else if (columns && !columns.has(draft.label)) errors.label = `The query has no column ${draft.label}.`;
  } else if (draft.label && columns && !columns.has(draft.label)) {
    errors.label = `The query has no column ${draft.label}.`;
  }
  if (draft.title.trim().length > MAX_TITLE) errors.title = `Keep the title under ${MAX_TITLE} characters.`;
  if (draft.style === "currency" && !/^[A-Z]{3}$/.test(draft.currency.trim().toUpperCase())) errors.currency = "Use a three-letter currency code, such as USD.";
  return errors;
}

export function hasErrors(errors: Partial<Record<DraftField, string>>): boolean {
  return Object.keys(errors).length > 0;
}

const NUMERIC = /^(int|integer|smallint|bigint|numeric|decimal|real|double|float|money|int2|int4|int8|float4|float8)/i;

/** Guesses fields from the checked columns: the first number for the value, the first other column for labels. */
export function guessFields(shape: Shape, columns: CheckedQuery["columns"]): { label: string | null; value: string | null } {
  const usable = columns.filter((column) => column.name);
  const numeric = usable.find((column) => column.type && NUMERIC.test(column.type));
  const value = (numeric ?? usable[usable.length - 1])?.name ?? null;
  const label = shape === "value" ? null : (usable.find((column) => column.name !== value)?.name ?? null);
  return { label, value };
}

/** The binding the draft saves. Call it on a draft without errors. */
export function bindingFromDraft(draft: BindingDraft): Binding {
  const fields: Binding["fields"] = draft.label ? { label: draft.label, value: draft.value! } : { value: draft.value! };
  const format: NonNullable<Binding["format"]> = { style: draft.style };
  if (draft.style === "currency") format.currency = draft.currency.trim().toUpperCase();
  if (draft.compact) format.compact = true;
  const title = draft.title.trim();
  return {
    source: draft.source!,
    sql: draft.sql.trim(),
    shape: draft.shape,
    fields,
    format,
    refresh: draft.refresh,
    ...(title ? { title } : {}),
  } as Binding;
}

/** A source a person can query now (contracts/data-sources.md, "Connection test"). */
export function isQueryable(source: { status: string }): boolean {
  return source.status === "ready" || source.status === "warning";
}
