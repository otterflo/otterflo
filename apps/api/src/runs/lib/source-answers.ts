// What a chat run's `query_source` and `describe_source` steps answered, so the chat can show it
// with the step (contracts/agent-runs.md, "Events"; contracts/chat-sharing.md, "Data sources").
// The MCP server records what it returned to the agent, already masked for the run's person, cut
// to ANSWER_MAX_ROWS rows and ANSWER_MAX_BYTES; the run's `step.finished` then carries it, and is
// stored with the run's events. A step and its call are matched by a key made from the tool and the
// call's own words (source, SQL or table), which both the runner's `input` and the MCP server see.
// Framework-free.
import { createHash } from 'node:crypto';
import { clipText, safeText } from '../../common/lib/safe-text.js';

/** The most rows an answer keeps. */
export const ANSWER_MAX_ROWS = 200;
/** The most an answer keeps, as JSON in UTF-8. */
export const ANSWER_MAX_BYTES = 256 * 1024;
/** A value longer than this is cut, with "…". */
const CELL_MAX_CHARS = 4096;
/** The key reads this much of each argument: less than the runner keeps of one (4,096 characters). */
const KEY_CHARS = 4000;

export const QUERY_TOOL = 'query_source';
export const DESCRIBE_TOOL = 'describe_source';

export interface AnswerSource {
  id: string;
  name: string;
}

export interface AnswerAudience {
  id: string | null;
  name: string;
}

export interface QueryAnswer {
  tool: typeof QUERY_TOOL;
  source: AnswerSource;
  sql: string;
  columns: Array<{ name: string | null; type: string | null; masked: boolean }>;
  /** The first `shown` rows of what the query returned. */
  rows: unknown[][];
  /** How many rows the query returned. */
  rowCount: number;
  /** How many of them are kept here: fewer than `rowCount` when the answer was cut. */
  shown: number;
  /** The query itself stopped at its row or byte limit. */
  truncated: boolean;
  audience: AnswerAudience;
  elapsedMs: number;
}

export interface DescribedColumn {
  name: string;
  masked: boolean;
  /** Only when the call named a table: the agent was told types then. */
  type?: string;
}

export interface DescribeAnswer {
  tool: typeof DESCRIBE_TOOL;
  source: AnswerSource;
  audience: AnswerAudience;
  /** The table the call asked for, or null for every table. */
  table: string | null;
  tables: Array<{ name: string; rows: number | null; columns: DescribedColumn[] }>;
  /** How many tables the call returned: more than `tables` when the answer was cut. */
  tableCount: number;
}

export type StepAnswer = QueryAnswer | DescribeAnswer;

const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

const prefix = (value: string) => Array.from(safeText(value)).slice(0, KEY_CHARS).join('');

/**
 * The key that matches a source tool's step with its call: the tool, the source as the call names
 * it, and the SQL (`query_source`) or the table (`describe_source`, empty for every table). Null
 * when the input can't tell: no source, no SQL for a query, or an input the agent cut. A step
 * without a key gets no answer.
 */
export function answerKey(tool: string, input: unknown): string | null {
  if (tool !== QUERY_TOOL && tool !== DESCRIBE_TOOL) return null;
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const args = input as Record<string, unknown>;
  if (args.inputTruncated === true || typeof args.source !== 'string' || !args.source) return null;
  const what = tool === QUERY_TOOL ? args.sql : args.table;
  if (tool === QUERY_TOOL && (typeof what !== 'string' || !what)) return null;
  if (what !== undefined && typeof what !== 'string') return null;
  return createHash('sha256')
    .update([tool, prefix(args.source), prefix(what ?? '')].join('\n'))
    .digest('hex')
    .slice(0, 32);
}

/** A value as an answer keeps it: long text and large JSON cut to CELL_MAX_CHARS. */
function cell(value: unknown): unknown {
  if (typeof value === 'string') return clipText(value, CELL_MAX_CHARS);
  if (value && typeof value === 'object') {
    const text = JSON.stringify(value);
    return text.length > CELL_MAX_CHARS ? clipText(text, CELL_MAX_CHARS) : value;
  }
  return value;
}

/** A query's result as its step keeps it: at most ANSWER_MAX_ROWS rows and ANSWER_MAX_BYTES. */
export function queryAnswer(
  source: AnswerSource,
  sql: string,
  result: {
    columns: Array<{ name: string | null; type: string | null; masked: boolean }>;
    rows: unknown[][];
    rowCount: number;
    truncated: boolean;
    audience: AnswerAudience;
    elapsedMs: number;
  },
): QueryAnswer {
  const answer: QueryAnswer = {
    tool: QUERY_TOOL,
    source,
    sql: clipText(sql, 20_000),
    columns: result.columns.map((column) => ({ name: column.name, type: column.type, masked: column.masked === true })),
    rows: [],
    rowCount: result.rowCount,
    shown: 0,
    truncated: result.truncated,
    audience: result.audience,
    elapsedMs: result.elapsedMs,
  };
  let size = bytes(answer);
  for (const row of result.rows) {
    if (answer.rows.length >= ANSWER_MAX_ROWS) break;
    const kept = row.map(cell);
    const more = bytes(kept) + 1;
    if (size + more > ANSWER_MAX_BYTES) break;
    answer.rows.push(kept);
    size += more;
  }
  answer.shown = answer.rows.length;
  return answer;
}

/** A described table, as the MCP server describes it to the audience. */
export interface DescribedTable {
  schema: string;
  name: string;
  rows: number | null;
  columns: Array<{ name: string; type: string; access: string }>;
}

/**
 * A description as its step keeps it: what the call returned (the tables' columns, masked marked,
 * and their types when it named a table), as many tables as fit in ANSWER_MAX_BYTES.
 * `firstSchema` is the source's first schema: tables in it go by their name alone, as the agent saw.
 */
export function describeAnswer(
  source: AnswerSource,
  audience: AnswerAudience,
  table: string | null,
  tables: readonly DescribedTable[],
  firstSchema: string | undefined,
): DescribeAnswer {
  const answer: DescribeAnswer = { tool: DESCRIBE_TOOL, source, audience, table, tables: [], tableCount: tables.length };
  let size = bytes(answer);
  for (const described of tables) {
    const kept = {
      name: table !== null || described.schema === firstSchema ? described.name : `${described.schema}.${described.name}`,
      rows: Number.isFinite(described.rows) ? described.rows : null,
      columns: described.columns.map((column) => ({
        name: column.name,
        masked: column.access === 'masked',
        ...(table !== null ? { type: column.type } : {}),
      })),
    };
    const more = bytes(kept) + 1;
    if (size + more > ANSWER_MAX_BYTES) break;
    answer.tables.push(kept);
    size += more;
  }
  return answer;
}
