/**
 * What a chat run's `query_source` and `describe_source` steps answered (contracts/agent-runs.md,
 * "Events": `step.finished`'s `answer`). The API sends it only to readers who may see the step, with
 * the rows masked as the run's person got them; anyone else gets the step hidden instead. Plain
 * data and words, so the rules are tested without a browser.
 */
import type { AudienceRef, QueryResult } from "./api";
import { answerLabel } from "./table-query";

export interface QueryStepAnswer {
  tool: "query_source";
  source: { id: string; name: string };
  sql: string;
  /** The rows kept with the step: the first `shown` of `result.rowCount`. */
  result: QueryResult;
  shown: number;
}

export interface DescribedColumn {
  name: string;
  masked: boolean;
  /** Only when the call named a table. */
  type?: string;
}

export interface DescribeStepAnswer {
  tool: "describe_source";
  source: { id: string; name: string };
  audience: AudienceRef;
  /** The table the call asked for, or null for every table. */
  table: string | null;
  tables: Array<{ name: string; rows: number | null; columns: DescribedColumn[] }>;
  /** How many tables the call returned: more than `tables` when the API cut the answer. */
  tableCount: number;
}

export type StepAnswer = QueryStepAnswer | DescribeStepAnswer;

type Data = Record<string, unknown>;

const isObject = (value: unknown): value is Data => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0);

function sourceOf(value: unknown): { id: string; name: string } | null {
  if (!isObject(value)) return null;
  const id = str(value.id);
  const name = str(value.name);
  return id && name !== null ? { id, name } : null;
}

function audienceOf(value: unknown): AudienceRef {
  const data = isObject(value) ? value : {};
  return { id: str(data.id), name: str(data.name) ?? "" };
}

/** A step's answer as the API sends it, or null when there is none or it isn't what the contract says. */
export function parseStepAnswer(value: unknown): StepAnswer | null {
  if (!isObject(value)) return null;
  const source = sourceOf(value.source);
  if (!source) return null;
  if (value.tool === "query_source") {
    const sql = str(value.sql);
    if (sql === null || !Array.isArray(value.columns) || !Array.isArray(value.rows)) return null;
    const columns = value.columns.filter(isObject).map((column) => ({ name: str(column.name), type: str(column.type), masked: column.masked === true }));
    const rows = value.rows.filter((row): row is unknown[] => Array.isArray(row));
    return {
      tool: "query_source",
      source,
      sql,
      result: {
        columns,
        rows,
        rowCount: Math.max(count(value.rowCount), rows.length),
        truncated: value.truncated === true,
        audience: audienceOf(value.audience),
        elapsedMs: count(value.elapsedMs),
      },
      shown: rows.length,
    };
  }
  if (value.tool === "describe_source") {
    if (!Array.isArray(value.tables)) return null;
    const tables = value.tables.filter(isObject).map((table) => ({
      name: str(table.name) ?? "",
      rows: typeof table.rows === "number" && Number.isFinite(table.rows) ? table.rows : null,
      columns: (Array.isArray(table.columns) ? table.columns : []).filter(isObject).map((column) => ({
        name: str(column.name) ?? "",
        masked: column.masked === true,
        ...(str(column.type) ? { type: str(column.type)! } : {}),
      })),
    }));
    return {
      tool: "describe_source",
      source,
      audience: audienceOf(value.audience),
      table: str(value.table),
      tables,
      tableCount: Math.max(count(value.tableCount), tables.length),
    };
  }
  return null;
}

const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

/**
 * What the step's row says at its right (W40, W47): "4 rows · 38 ms" for a query, "contacts: 6
 * columns" or "3 tables" for a description.
 */
export function answerMeta(answer: StepAnswer): string {
  if (answer.tool === "query_source") return answerLabel(answer.result.rowCount, answer.result.truncated, answer.result.elapsedMs);
  if (answer.table !== null && answer.tables.length === 1) {
    const [table] = answer.tables;
    return `${table!.name}: ${plural(table!.columns.length, "column")}`;
  }
  return plural(answer.tableCount, "table");
}

/** "First 200 of 250 rows" when the API kept fewer rows than the query returned; else null. */
export function cutNote(answer: QueryStepAnswer): string | null {
  if (answer.shown >= answer.result.rowCount) return null;
  return `First ${answer.shown.toLocaleString("en-US")} of ${plural(answer.result.rowCount, "row")} shown`;
}

/** Whom the answer was masked for, as the reader reads it: "you", or the run's person's first name. */
export function maskedFor(person: { userId: string; name: string } | null | undefined, viewerId: string): string {
  if (!person || person.userId === viewerId) return "you";
  return person.name.trim().split(/\s+/)[0] || "them";
}
