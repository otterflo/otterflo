// YAML front matter in Markdown files (task files and project.md). Framework-free.
//
// Reading is forgiving (contracts/tasks-api.md, "Files that don't read cleanly"), because people
// edit these files by hand: front matter that isn't valid YAML is read line by line, and front
// matter missing its opening or closing "---" line is found anyway. Such front matter is
// `recovered`. Reading never changes the file.
//
// Changing a field edits only that field's value in the YAML text, so comments, alignment,
// key order and keys this API doesn't know stay as they were, and the body after the closing
// "---" is never touched. Values that span lines fall back to re-printing the YAML. Recovered
// front matter can't be edited in place, so a change rewrites it whole, cleanly.
import { Document, isCollection, isMap, isScalar, isSeq, type Node, type Pair, parseDocument } from 'yaml';

export interface FrontMatterParts {
  /** The opening line ("---\n"), with a byte order mark if the file has one. Empty when the file has none. */
  open: string;
  /** The front matter's lines, or null when the file has no front matter Otterflo could find. */
  yaml: string | null;
  /** The closing line ("---\n"). Empty when the file has none. */
  close: string;
  /** Everything after the front matter, exactly as in the file. */
  body: string;
}

const PRINT_OPTIONS = { lineWidth: 0, flowCollectionPadding: false } as const;
const BOM = '﻿';

const linesOf = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
const isDelimiter = (line: string) => line.replace(/^﻿/, '').trimEnd() === '---';
const isEnd = (line: string) => {
  const trimmed = line.trimEnd();
  return trimmed === '---' || trimmed === '...';
};
const isBlank = (line: string) => line.trim() === '';

/** "key: value", split at the first colon. The key is a word; a URL ("https://…") is not a key. */
const KEY_VALUE = /^([A-Za-z_][\w-]*)[ \t]*:(?!\/\/)(.*)$/;
/** A list item under a key with no value of its own ("labels:" then "  - email"). */
const LIST_ITEM = /^-(?:[ \t]+(.*))?$/;

const content = (line: string) => line.replace(/^﻿/, '').replace(/\r?\n$/, '');

/** Splits a file into strict front matter (between two "---" lines) and body. */
export function splitFrontMatter(text: string): FrontMatterParts {
  const lines = linesOf(text);
  const first = lines[0] ?? '';
  if (!isDelimiter(first)) return { open: '', yaml: null, close: '', body: text };
  for (let i = 1; i < lines.length; i++) {
    if (isEnd(lines[i]!)) {
      return { open: first, yaml: lines.slice(1, i).join(''), close: lines[i]!, body: lines.slice(i + 1).join('') };
    }
  }
  return { open: '', yaml: null, close: '', body: text };
}

export function joinFrontMatter(parts: FrontMatterParts): string {
  if (parts.yaml === null) return parts.body;
  return parts.open + parts.yaml + parts.close + parts.body;
}

export interface FrontMatter {
  parts: FrontMatterParts;
  /** The front matter as plain values; empty when there is none. */
  data: Record<string, unknown>;
  /** The keys of `data`, in file order. */
  keys: string[];
  /**
   * The front matter read only with recovery: it isn't valid YAML (read line by line), or an
   * opening or closing "---" line is missing. It can't be edited in place.
   */
  recovered: boolean;
  /** Lines of front matter read line by line that aren't "key: value", trimmed. */
  strays: string[];
}

export interface ReadOptions {
  /**
   * Whether a run of "key: value" lines at the top of a file without an opening "---" is its
   * front matter, by the keys it has. Task files need `id` and `title` or `status`.
   */
  unopened?: (keys: Set<string>) => boolean;
}

const TASK_KEYS = (keys: Set<string>) => keys.has('id') && (keys.has('title') || keys.has('status'));

/**
 * Reads a file's front matter, forgivingly. YAML 1.2, so `due: 2026-12-04` stays a string.
 * Never throws, and never fails: what can't be read is left out of `data` (or kept in `strays`).
 */
export function readFrontMatter(text: string, options: ReadOptions = {}): FrontMatter {
  const lines = linesOf(text);
  const first = lines[0] ?? '';
  if (isDelimiter(first)) {
    const close = lines.findIndex((line, i) => i > 0 && isEnd(line));
    if (close > 0) {
      const block = lines.slice(1, close);
      const strict = readYaml(block.join(''));
      if (strict) {
        const parts = { open: first, yaml: block.join(''), close: lines[close]!, body: lines.slice(close + 1).join('') };
        return { parts, ...strict, recovered: false, strays: [] };
      }
      // Not valid YAML. A blank line followed by text that isn't "key: value" means the closing
      // "---" went missing, and the one found is a rule in the description.
      const end = earlyEnd(block);
      if (end !== null) return recover(first, block.slice(0, end), '', lines.slice(1 + end).join(''));
      return recover(first, block, lines[close]!, lines.slice(close + 1).join(''), { invalid: true });
    }
    // No closing "---": the front matter ends at the first blank line or line that isn't "key: value".
    // An opening line with no such lines after it is a rule in the text, not front matter.
    const end = runEnd(lines, 1);
    if (end > 1) return recover(first, lines.slice(1, end), '', lines.slice(end).join(''));
    return none(text);
  }

  // No opening "---": a run of "key: value" lines at the top, with the keys a front matter has.
  let start = 0;
  while (start < lines.length && isBlank(lines[start]!)) start++;
  const end = runEnd(lines, start);
  if (end > start) {
    const block = lines.slice(start, end);
    const keys = new Set(block.flatMap((line) => KEY_VALUE.exec(content(line).trim())?.[1] ?? []));
    if ((options.unopened ?? TASK_KEYS)(keys)) {
      const closed = end < lines.length && isEnd(lines[end]!);
      const open = first.startsWith(BOM) ? BOM : '';
      return recover(open, block, closed ? lines[end]! : '', lines.slice(closed ? end + 1 : end).join(''));
    }
  }
  return none(text);
}

const none = (text: string): FrontMatter => ({
  parts: { open: '', yaml: null, close: '', body: text },
  data: {},
  keys: [],
  recovered: false,
  strays: [],
});

/** Valid YAML front matter: a mapping, or nothing. Null when it isn't. */
function readYaml(yaml: string): { data: Record<string, unknown>; keys: string[] } | null {
  const doc = parseDocument(yaml);
  if (doc.errors.length) return null;
  if (doc.contents === null) return { data: {}, keys: [] };
  if (!isMap(doc.contents)) return null;
  const data = doc.toJS({ maxAliasCount: 50 }) as Record<string, unknown> | null;
  if (!data || typeof data !== 'object') return { data: {}, keys: [] };
  const keys = (doc.contents.items as Pair[]).flatMap((pair) => (isScalar(pair.key) ? [String(pair.key.value)] : []));
  return { data, keys: keys.filter((key) => key in data) };
}

/** Front matter found with recovery: read as YAML when it is valid (`invalid`: known not to be), else line by line. */
function recover(open: string, block: string[], close: string, body: string, known: { invalid?: boolean } = {}): FrontMatter {
  const yaml = block.join('');
  const parts = { open, yaml, close, body };
  const strict = known.invalid ? null : readYaml(yaml);
  if (strict) return { parts, ...strict, recovered: true, strays: [] };
  return { parts, ...readLines(block), recovered: true };
}

/** Where a run of front matter lines starting at `from` ends: a blank line, or a line that isn't "key: value". */
function runEnd(lines: string[], from: number): number {
  let list = false;
  for (let i = from; i < lines.length; i++) {
    const line = content(lines[i]!).trim();
    if (!line) return i;
    if (list && LIST_ITEM.test(line)) continue;
    const pair = KEY_VALUE.exec(line);
    if (!pair) return i;
    list = pair[2]!.trim() === '';
  }
  return lines.length;
}

/**
 * In front matter that isn't valid YAML: the blank line after which the block holds text that
 * isn't front matter (the closing "---" is missing), or null.
 */
function earlyEnd(block: string[]): number | null {
  const blank = block.findIndex(isBlank);
  if (blank === -1) return null;
  const after = block.slice(blank + 1).map((line) => content(line).trim());
  const foreign = after.some((line) => line && !line.startsWith('#') && !KEY_VALUE.test(line) && !LIST_ITEM.test(line));
  return foreign && runEnd(block, 0) === blank ? blank : null;
}

/**
 * Front matter read line by line, each line as "key: value" split at the first colon. A value
 * reads as YAML when it is valid on its own line (so `labels: [a, b]` is a list and quotes come
 * off), else as text, without matching quotes around it or a comment after it. A later line
 * with the same key wins. Comments and blank lines are skipped; other lines are `strays`.
 */
function readLines(block: string[]): { data: Record<string, unknown>; keys: string[]; strays: string[] } {
  // No prototype: a key such as "__proto__" is only a key.
  const data = Object.create(null) as Record<string, unknown>;
  const keys: string[] = [];
  const strays: string[] = [];
  const looseValue = valueReader();
  let list: string | null = null;
  for (const raw of block) {
    const line = content(raw).trim();
    if (!line) {
      list = null;
      continue;
    }
    if (line.startsWith('#')) continue;
    const item = list ? LIST_ITEM.exec(line) : null;
    if (item && list) {
      const items = Array.isArray(data[list]) ? (data[list] as unknown[]) : [];
      items.push(looseValue(item[1] ?? ''));
      data[list] = items;
      continue;
    }
    const pair = KEY_VALUE.exec(line);
    if (!pair) {
      strays.push(line);
      list = null;
      continue;
    }
    const key = pair[1]!;
    const value = pair[2]!.trim();
    if (!(key in data)) keys.push(key);
    data[key] = value === '' ? null : looseValue(value);
    list = value === '' ? key : null;
  }
  return { data, keys, strays };
}

/** Values read as YAML at most, per file: past it, values are text (a file is anyone's input). */
const MAX_VALUE_PARSES = 200;
/** A value that may read as something other than its own text in YAML: quoted, a list, a number. */
const YAML_LOOKING = /^[[{"'|>&*!%@`?~-]|^(?:[-+]?(?:\.?\d|\.inf|\.nan)[\w.+-]*|null|true|false)$/i;

/**
 * Reads values on their own: YAML when it reads as a plain value or a [list] there, else text,
 * without matching quotes around it or a comment after it.
 */
function valueReader(): (raw: string) => unknown {
  let parses = 0;
  return (raw) => {
    const value = raw.trim();
    if (!value) return null;
    const text = value.replace(/[ \t]+#.*$/, '').trim();
    if (!YAML_LOOKING.test(text) || parses >= MAX_VALUE_PARSES) return unquote(text);
    parses++;
    const doc = parseDocument(value);
    if (!doc.errors.length && doc.contents && (isScalar(doc.contents) || (isCollection(doc.contents) && doc.contents.flow))) {
      return doc.toJS({ maxAliasCount: 0 });
    }
    return unquote(text);
  };
}

/** A value without matching quotes around it, or without an opening quote that was never closed. */
export function unquote(value: string): string {
  const quote = value[0];
  if (quote !== '"' && quote !== "'") return value;
  if (value.length > 1 && value.endsWith(quote)) return value.slice(1, -1);
  return value.includes(quote, 1) ? value : value.slice(1).trim();
}

/** A value as YAML in "key: value" position, on one line when it can be. */
export function yamlValue(value: unknown): string {
  const doc = new Document({});
  (doc.contents as unknown as { set(key: string, node: Node): void }).set('k', doc.createNode(value, { flow: true }));
  return doc.toString(PRINT_OPTIONS).replace(/^k:[ ]?/, '').replace(/\n$/, '');
}

const lineEnding = (text: string) => (text.includes('\r\n') ? '\r\n' : '\n');

/** The top-level pair for `key`, from a parsed YAML text. */
function findPair(yaml: string, key: string): { pairs: Pair[]; pair: Pair | undefined } | null {
  const doc = parseDocument(yaml);
  if (doc.errors.length) return null;
  if (doc.contents === null) return { pairs: [], pair: undefined };
  if (!isMap(doc.contents)) return null;
  const pairs = doc.contents.items as Pair[];
  const pair = pairs.find((p) => isScalar(p.key) && String(p.key.value) === key);
  return { pairs, pair };
}

/** Sets (or, for null, removes) one top-level key by editing the YAML text. Null when it can't. */
function editInPlace(yaml: string, key: string, value: unknown): string | null {
  const found = findPair(yaml, key);
  if (!found) return null;
  const { pair } = found;
  const eol = lineEnding(yaml);

  if (value === null) {
    if (!pair) return yaml;
    const keyNode = pair.key as Node;
    const valueNode = pair.value as Node | null;
    if (!keyNode.range) return null;
    const start = yaml.lastIndexOf('\n', keyNode.range[0] - 1) + 1;
    const end = (valueNode?.range ?? keyNode.range)[2];
    const newline = yaml.indexOf('\n', Math.max(end - 1, start));
    return yaml.slice(0, start) + (newline === -1 ? '' : yaml.slice(newline + 1));
  }

  const text = yamlValue(value);
  if (text.includes('\n')) return null;
  if (!pair) {
    const base = yaml === '' || yaml.endsWith('\n') ? yaml : yaml + eol;
    return `${base}${key}: ${text}${eol}`;
  }
  const valueNode = pair.value as Node | null;
  if (!valueNode?.range) return null;
  const [start, end] = valueNode.range;
  const source = yaml.slice(start, end);
  // Block collections and multi-line scalars are re-printed instead.
  if (source.includes('\n') || (isCollection(valueNode) && !valueNode.flow)) return null;
  const gap = start === end && yaml[start - 1] === ':' ? ' ' : '';
  return yaml.slice(0, start) + gap + text + yaml.slice(end);
}

/** Re-prints the whole YAML with the change, keeping comments and unknown keys. */
function reprint(yaml: string, key: string, value: unknown): string {
  const doc = parseDocument(yaml);
  if (doc.contents === null || !isMap(doc.contents)) doc.contents = doc.createNode({}) as never;
  if (value === null) {
    doc.delete(key);
  } else {
    const existing = doc.get(key, true) as Node | undefined;
    const node = doc.createNode(value, { flow: true }) as Node;
    if (existing && (isScalar(existing) || isSeq(existing) || isMap(existing)) && existing.comment) {
      (node as { comment?: string | null }).comment = existing.comment;
    }
    doc.set(key, node);
  }
  return doc.toString(PRINT_OPTIONS);
}

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

export interface SetOptions extends ReadOptions {
  /** Keys written first, in this order, when the front matter is rewritten whole. */
  order?: readonly string[];
}

/**
 * Sets front matter keys in a file and returns the new text. `undefined` leaves a key alone and
 * null removes it. Adds a front matter block when the file has none. Front matter that read
 * only with recovery is rewritten whole (rebuildFrontMatter). The body is kept as is.
 */
export function setFrontMatter(text: string, changes: Record<string, unknown>, options: SetOptions = {}): string {
  const read = readFrontMatter(text, options);
  if (read.recovered) return rebuildFrontMatter(read, changes, options.order);
  const { parts } = read;
  const entries = Object.entries(changes).filter(([, value]) => value !== undefined);
  if (parts.yaml === null) {
    if (!entries.some(([, value]) => value !== null)) return text;
    const yaml = entries
      .filter(([, value]) => value !== null)
      .map(([key, value]) => `${key}: ${yamlValue(value)}\n`)
      .join('');
    const body = parts.body === '' || parts.body.startsWith('\n') ? parts.body : `\n${parts.body}`;
    return joinFrontMatter({ open: '---\n', yaml, close: '---\n', body });
  }

  let yaml = parts.yaml;
  for (const [key, value] of entries) {
    const before = readValue(yaml, key);
    if (before.ok && sameValue(before.value, value)) continue;
    const edited = editInPlace(yaml, key, value);
    const after = edited === null ? null : readValue(edited, key);
    yaml = edited !== null && after?.ok && sameValue(after.value, value) ? edited : reprint(yaml, key, value);
  }
  return joinFrontMatter({ ...parts, yaml });
}

/**
 * Writes front matter whole, cleanly, between two "---" lines: the keys in `order` first, then
 * the other keys as they were read, in file order. `changes` set values (undefined leaves a key
 * as read, null leaves it out). Lines that weren't "key: value" are kept as comments, so
 * nothing written by hand is lost. The body after the front matter is kept as it is; a file
 * without front matter keeps all of its text as the body.
 */
export function rebuildFrontMatter(read: FrontMatter, changes: Record<string, unknown>, order: readonly string[] = []): string {
  const eol = lineEnding(read.parts.yaml ?? read.parts.body);
  const value = (key: string) => (changes[key] !== undefined ? changes[key] : read.data[key]);
  const keys = [
    ...order.filter((key) => key in read.data || (changes[key] !== undefined && changes[key] !== null)),
    ...read.keys.filter((key) => !order.includes(key)),
    ...Object.keys(changes).filter((key) => !order.includes(key) && !(key in read.data) && changes[key] !== undefined && changes[key] !== null),
  ];
  const lines = keys.flatMap((key) => {
    if (changes[key] === null) return [];
    const v = value(key);
    return v === null || v === undefined ? [`${key}:`] : [`${key}: ${yamlValue(v)}`];
  });
  for (const stray of read.strays) lines.push(`# ${stray}`);
  const yaml = lines.map((line) => line + eol).join('');
  const open = `${read.parts.open.startsWith(BOM) ? BOM : ''}---${eol}`;
  // Text that followed the front matter with no "---" line in between gets a blank line before it.
  const joined = read.parts.close === '' && read.parts.body !== '' && !/^\r?\n/.test(read.parts.body);
  return `${open}${yaml}---${eol}${joined ? eol : ''}${read.parts.body}`;
}

function readValue(yaml: string, key: string): { ok: boolean; value: unknown } {
  const doc = parseDocument(yaml);
  if (doc.errors.length) return { ok: false, value: undefined };
  if (doc.contents === null) return { ok: true, value: null };
  if (!isMap(doc.contents)) return { ok: false, value: undefined };
  const value = (doc.toJS() as Record<string, unknown>)[key];
  return { ok: true, value: value === undefined ? null : value };
}

/** A new file: front matter with `fields` in order (null and undefined left out), then `body`. */
export function buildFrontMatterFile(fields: Array<[string, unknown]>, body: string): string {
  const yaml = fields
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([key, value]) => `${key}: ${yamlValue(value)}\n`)
    .join('');
  return joinFrontMatter({ open: '---\n', yaml, close: '---\n', body });
}
