/*
 * Records an agent read from a plugin or a connection (an email, a CRM deal, an invoice, a
 * calendar event, an issue, database rows…), written in its answer as a fenced code block whose
 * info string is `record`, holding JSON (docs/guide/files-and-chats.md, "Records from plugins"):
 *
 *   ```record
 *   {"source":{"plugin":"Mail","account":"sam@acme.example","url":"https://…"},
 *    "kind":"email","title":"Renewal terms for next year","subtitle":"Dana Brooks",
 *    "when":"2026-12-14T09:12:00Z","person":{"name":"Dana Brooks"},"amount":null,
 *    "meta":"To Sam Taylor · Cc Alex Morgan","fields":[{"label":"Stage","value":"Negotiation","tone":"warning"}],
 *    "body":"Markdown text","attachments":[{"name":"Order form 2027.pdf","size":"220 KB","url":"https://…"}],
 *    "note":"one or two sentences from the agent"}
 *   ```
 *
 * and for many records of one kind, `columns` and `rows` instead of the single record's parts:
 *
 *   {"source":{…},"kind":"rfi","title":"Open RFIs","columns":["RFI","Subject","Ball in court","Due"],
 *    "rows":[{"cells":["#142","Ceiling height…","Architect","Overdue"],"tones":[null,null,null,"destructive"],
 *             "body":"full text","url":"https://…"}],"note":"…"}
 *
 * Everything in it is untrusted data: the plugin's and the agent's. This parser keeps only what
 * the cards draw, as plain strings: unknown keys are ignored, every string is capped, links are
 * http(s) only (anything else is dropped), tones are one of three words. A block that isn't JSON,
 * or misses a plugin or a title, is null, and the answer shows it as the code block it is.
 */

export const RECORD_LANGUAGE = "record";

/** How a value stands out: a warning is a step heavier, the other two are red and green. */
export type RecordTone = "warning" | "destructive" | "success";

export interface RecordSource {
  /** The plugin or connection's name, as people know it: "Mail", "CRM". */
  plugin: string;
  /** The account or place in it: "sam@acme.example", "Sales pipeline". */
  account: string | null;
  /** The record (or the list) in the plugin itself, http(s) only. */
  url: string | null;
}

export interface RecordField {
  label: string;
  value: string;
  tone: RecordTone | null;
}

export interface RecordAttachment {
  name: string;
  /** As the agent wrote it: "220 KB". */
  size: string | null;
  url: string | null;
}

/** One record, open with all its parts. */
export interface SingleRecord {
  shape: "one";
  source: RecordSource;
  /** What it is, in a word ("email", "deal"): picks the source's icon. */
  kind: string | null;
  title: string;
  subtitle: string | null;
  /** An ISO time or a day ("2026-12-14") when the agent gave one that reads as a date, else its words ("Dec 14"). */
  when: string | null;
  /** Who it is from or about: a face at the right of its name. */
  person: { name: string } | null;
  amount: string | null;
  /** A muted line over the body: "To Sam Taylor · Cc Alex Morgan". */
  meta: string | null;
  fields: RecordField[];
  /** Markdown, drawn by the app's renderer. */
  body: string | null;
  attachments: RecordAttachment[];
  /** The agent's own words about it. */
  note: string | null;
}

export interface RecordRow {
  /** One per column, "" where the agent gave none. */
  cells: string[];
  tones: (RecordTone | null)[];
  /** The row's full text, Markdown: opens beneath the row. */
  body: string | null;
  url: string | null;
}

/** Many records of one kind: a table, every row shown. */
export interface RecordSet {
  shape: "many";
  source: RecordSource;
  kind: string | null;
  title: string;
  columns: string[];
  /** At most ROWS_KEPT. */
  rows: RecordRow[];
  /** How many rows the agent wrote; more than `rows.length` when some were left out. */
  total: number;
  note: string | null;
}

export type PluginRecord = SingleRecord | RecordSet;

/** The caps on what a block may hold. */
export const RECORD_LIMITS = {
  /** A block longer than this isn't read at all. */
  block: 200_000,
  plugin: 40,
  account: 120,
  kind: 32,
  title: 200,
  subtitle: 120,
  when: 40,
  name: 80,
  amount: 40,
  meta: 300,
  fields: 24,
  label: 60,
  value: 300,
  body: 20_000,
  attachments: 20,
  attachmentName: 200,
  size: 20,
  note: 600,
  columns: 8,
  column: 60,
  cell: 300,
  rowBody: 8_000,
  url: 2_000,
} as const;

/** Rows a table shows before "Show N more". */
export const ROWS_SHOWN = 50;
/** Rows kept from a block; the rest are only counted. */
export const ROWS_KEPT = 200;

const TONES: readonly RecordTone[] = ["warning", "destructive", "success"];

/** Whether a text ends inside a `record` block: an answer being written, whose record isn't all there yet. */
export function endsInRecord(text: string): boolean {
  let open: { mark: string; language: string } | null = null;
  for (const line of text.split("\n")) {
    const [, mark, rest] = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (!mark) continue;
    if (!open) open = { mark, language: rest!.trim().split(/\s/)[0]! };
    else if (mark.startsWith(open.mark) && !rest!.trim()) open = null;
  }
  return open?.language === RECORD_LANGUAGE;
}

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

/** A string cut to `max` characters, with an ellipsis when cut. */
function cap(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** One line of text: spaces collapsed, capped; null when empty or not text. Numbers read as text. */
function line(value: unknown, max: number): string | null {
  if (typeof value === "number" && Number.isFinite(value)) value = String(value);
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/g, " ").trim();
  return text ? cap(text, max) : null;
}

/** Text with its line breaks (Markdown), capped; null when empty. */
function block(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/\r\n?/g, "\n").trim();
  return text ? cap(text, max) : null;
}

/** An http(s) URL, normalized; anything else (javascript:, data:, relative, too long) is null. */
export function safeUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > RECORD_LIMITS.url) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    return url.href;
  } catch {
    return null;
  }
}

function tone(value: unknown): RecordTone | null {
  return typeof value === "string" && (TONES as readonly string[]).includes(value) ? (value as RecordTone) : null;
}

/**
 * A date the agent wrote as ISO with a time as an ISO time; other words as they are. A day alone stays a
 * day: as a time it would be midnight in London, which is the day before in New York.
 */
function when(value: unknown): string | null {
  const text = line(value, RECORD_LIMITS.when);
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
    const time = Date.parse(text);
    if (Number.isNaN(time)) return null;
    return text.length === 10 ? text : new Date(time).toISOString();
  }
  return text;
}

function amount(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return cap(value.toLocaleString("en-US"), RECORD_LIMITS.amount);
  return line(value, RECORD_LIMITS.amount);
}

function source(value: unknown): RecordSource | null {
  if (!isObject(value)) return null;
  const plugin = line(value.plugin, RECORD_LIMITS.plugin);
  if (!plugin) return null;
  return { plugin, account: line(value.account, RECORD_LIMITS.account), url: safeUrl(value.url) };
}

function fields(value: unknown): RecordField[] {
  if (!Array.isArray(value)) return [];
  const out: RecordField[] = [];
  for (const item of value) {
    if (out.length >= RECORD_LIMITS.fields) break;
    if (!isObject(item)) continue;
    const label = line(item.label, RECORD_LIMITS.label);
    const text = line(item.value, RECORD_LIMITS.value);
    if (label && text) out.push({ label, value: text, tone: tone(item.tone) });
  }
  return out;
}

function attachments(value: unknown): RecordAttachment[] {
  if (!Array.isArray(value)) return [];
  const out: RecordAttachment[] = [];
  for (const item of value) {
    if (out.length >= RECORD_LIMITS.attachments) break;
    if (!isObject(item)) continue;
    const name = line(item.name, RECORD_LIMITS.attachmentName);
    if (name) out.push({ name, size: line(item.size, RECORD_LIMITS.size), url: safeUrl(item.url) });
  }
  return out;
}

function row(value: unknown, width: number): RecordRow | null {
  if (!isObject(value) || !Array.isArray(value.cells)) return null;
  const cells: string[] = [];
  const tones: (RecordTone | null)[] = [];
  const given = Array.isArray(value.tones) ? value.tones : [];
  for (let index = 0; index < width; index++) {
    cells.push(line(value.cells[index], RECORD_LIMITS.cell) ?? "");
    tones.push(tone(given[index]));
  }
  if (cells.every((cell) => cell === "")) return null;
  return { cells, tones, body: block(value.body, RECORD_LIMITS.rowBody), url: safeUrl(value.url) };
}

function many(json: Json, base: Pick<RecordSet, "source" | "kind" | "title" | "note">): RecordSet | null {
  if (!Array.isArray(json.columns) || !Array.isArray(json.rows)) return null;
  const columns = json.columns.slice(0, RECORD_LIMITS.columns).map((column) => line(column, RECORD_LIMITS.column) ?? "");
  if (columns.length === 0 || columns.every((column) => column === "")) return null;
  const rows: RecordRow[] = [];
  let total = 0;
  for (const item of json.rows) {
    const read = row(item, columns.length);
    if (!read) continue;
    total += 1;
    if (rows.length < ROWS_KEPT) rows.push(read);
  }
  if (rows.length === 0) return null;
  return { shape: "many", ...base, columns, rows, total };
}

/**
 * A `record` block's text as a record, or null when it isn't one (not JSON, no plugin or title,
 * a table without columns or rows). Never throws.
 */
export function parseRecord(text: string): PluginRecord | null {
  if (typeof text !== "string" || text.length > RECORD_LIMITS.block) return null;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(json)) return null;
  const from = source(json.source);
  const title = line(json.title, RECORD_LIMITS.title);
  if (!from || !title) return null;
  const base = { source: from, kind: line(json.kind, RECORD_LIMITS.kind)?.toLowerCase() ?? null, title, note: block(json.note, RECORD_LIMITS.note) };
  if (json.rows !== undefined || json.columns !== undefined) return many(json, base);
  const person = isObject(json.person) ? line(json.person.name, RECORD_LIMITS.name) : null;
  return {
    shape: "one",
    ...base,
    subtitle: line(json.subtitle, RECORD_LIMITS.subtitle),
    when: when(json.when),
    person: person ? { name: person } : null,
    amount: amount(json.amount),
    meta: line(json.meta, RECORD_LIMITS.meta),
    fields: fields(json.fields),
    body: block(json.body, RECORD_LIMITS.body),
    attachments: attachments(json.attachments),
  };
}
