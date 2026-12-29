/**
 * Browsing a table (W39) and showing a query's answer (W40): the SQL for a page of rows, the
 * labels around the grid, and values as text. Everything runs as the person's audience, so the
 * columns are the ones their schema lists: hidden ones never appear.
 */
import type { Enforcement, QueryColumn, SchemaTable } from "./api";
import { sqlName } from "./connect";

export const PAGE_SIZE = 50;

export interface BrowseOptions {
  page: number;
  pageSize?: number;
  /** The source's schemas, in search order. */
  schemas: readonly string[];
  enforcement: Enforcement;
}

/**
 * A page of a table, every column the person can see by name (the check refuses `*`). Ordered by
 * the visible primary key: masked columns can't be sorted on.
 */
export function browseSql(table: SchemaTable, options: BrowseOptions): string {
  const size = options.pageSize ?? PAGE_SIZE;
  const columns = table.columns.map((column) => sqlName(column.name));
  // Under database roles the views live in the audience's schema, which the runner puts on the
  // search path: a schema in the name is refused. Otherwise only a later schema needs one.
  const qualify = options.enforcement === "checker" && options.schemas[0] !== table.schema;
  const from = qualify ? `${sqlName(table.schema)}.${sqlName(table.name)}` : sqlName(table.name);
  const keys = table.columns.filter((column) => column.primaryKey && column.access === "visible").map((column) => sqlName(column.name));
  const lines = [`SELECT ${columns.join(", ")}`, `FROM ${from}`];
  if (keys.length) lines.push(`ORDER BY ${keys.join(", ")}`);
  lines.push(`LIMIT ${size}${options.page > 0 ? ` OFFSET ${options.page * size}` : ""}`);
  return lines.join("\n");
}

const count = (n: number) => n.toLocaleString("en-US");

/** "Rows 1–50 of 3,912". `total` is the introspection's estimate, so a page can pass it. */
export function pageLabel(page: number, pageSize: number, rowCount: number, total: number | null): string {
  if (rowCount === 0) return page === 0 ? "No rows" : "No more rows";
  const first = page * pageSize + 1;
  const last = page * pageSize + rowCount;
  const known = total !== null && total >= last ? ` of ${total < 1000 ? count(total) : `about ${count(total)}`}` : "";
  return `Rows ${count(first)}–${count(last)}${known}`;
}

/** "3,912 rows" from the estimate, or nothing when there isn't one. */
export function rowsLabel(rows: number | undefined): string | null {
  if (rows === undefined || rows < 0) return null;
  return `${count(rows)} ${rows === 1 ? "row" : "rows"}`;
}

/** A value as the grid shows it. Null comes back as null, for a muted "null". */
export function cellText(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

const NUMERIC = new Set(["int2", "int4", "int8", "float4", "float8", "numeric", "oid", "smallint", "integer", "bigint", "real", "double precision"]);

/** Numbers sit at the right of their column. */
export function isNumeric(type: string | null | undefined): boolean {
  if (!type) return false;
  return NUMERIC.has(type.toLowerCase()) || /^numeric\(/.test(type.toLowerCase());
}

/**
 * The chip over an answer: which columns came back masked for this person. `forWho` names whom
 * they were masked for when that isn't the reader (an agent's query in a shared chat: "for Rowan").
 */
export function maskedSummary(columns: readonly QueryColumn[], forWho = "you"): { masked: boolean; label: string } {
  const masked = columns.filter((column) => column.masked);
  if (masked.length === 0) return { masked: false, label: `Nothing masked for ${forWho}` };
  if (masked.length === 1) return { masked: true, label: `${masked[0]!.name ?? "1 column"} masked for ${forWho}` };
  if (masked.length <= 3) return { masked: true, label: `${masked.map((column) => column.name).join(", ")} masked for ${forWho}` };
  return { masked: true, label: `${masked.length} columns masked for ${forWho}` };
}

/** "4 rows · 38 ms", or "100 rows, more not shown · 38 ms". */
export function answerLabel(rowCount: number, truncated: boolean, elapsedMs: number): string {
  const rows = `${count(rowCount)} ${rowCount === 1 ? "row" : "rows"}${truncated ? ", more not shown" : ""}`;
  return `${rows} · ${count(Math.round(elapsedMs))} ms`;
}

/** A table's place in the URL: `public.contacts`. */
export const tableId = (table: { schema: string; name: string }) => `${table.schema}.${table.name}`;

export function findTable<T extends { schema: string; name: string }>(tables: readonly T[], id: string | undefined): T | undefined {
  if (!id) return undefined;
  return tables.find((table) => tableId(table) === id) ?? tables.find((table) => table.name === id);
}

// A row ----------------------------------------------------------------------------------------

/**
 * What a row is called: its table and its key, "contacts 4821". Where the table has no single key, or this
 * person sees it masked, it goes by its place: "Row 14 of contacts". `place` counts from 1, over all pages.
 */
export function rowName(table: Pick<SchemaTable, "name" | "columns">, columns: readonly QueryColumn[], row: readonly unknown[], place: number): { name: string; key: string | null } {
  const keys = table.columns.filter((column) => column.primaryKey);
  const at = keys.length === 1 && keys[0]!.access === "visible" ? columns.findIndex((column) => column.name === keys[0]!.name && !column.masked) : -1;
  const key = at === -1 ? null : cellText(row[at]);
  return key ? { name: `${table.name} ${key}`, key } : { name: `Row ${count(place)} of ${table.name}`, key: null };
}

/** A row as lines, "company: Morrow & Co", for a question about one that has no key to find it by. Only what the person sees of it. */
export function rowText(columns: readonly QueryColumn[], row: readonly unknown[]): string {
  return columns.map((column, index) => `${column.name ?? "?column?"}: ${cellText(row[index]) ?? "null"}`).join("\n");
}
