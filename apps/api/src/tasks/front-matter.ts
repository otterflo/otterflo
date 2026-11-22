// YAML front matter in Markdown files (task files and project.md). Framework-free.
//
// Changing a field edits only that field's value in the YAML text, so comments, alignment,
// key order and keys this API doesn't know stay as they were, and the body after the closing
// "---" is never touched. Values that span lines fall back to re-printing the YAML.
import { Document, isCollection, isMap, isScalar, isSeq, type Node, type Pair, parseDocument } from 'yaml';

export interface FrontMatterParts {
  /** The opening line ("---\n"), with a byte order mark if the file has one. Empty without front matter. */
  open: string;
  /** The YAML between the delimiters, or null when the file has no front matter. */
  yaml: string | null;
  /** The closing line ("---\n"). */
  close: string;
  /** Everything after the closing line, exactly as in the file. */
  body: string;
}

const PRINT_OPTIONS = { lineWidth: 0, flowCollectionPadding: false } as const;

/** Splits a file into front matter and body. A file that doesn't start with "---" has no front matter. */
export function splitFrontMatter(text: string): FrontMatterParts {
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const first = lines[0] ?? '';
  if (first.replace(/^﻿/, '').trimEnd() !== '---') return { open: '', yaml: null, close: '', body: text };
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i]!.trimEnd();
    if (line === '---' || line === '...') {
      return {
        open: first,
        yaml: lines.slice(1, i).join(''),
        close: lines[i]!,
        body: lines.slice(i + 1).join(''),
      };
    }
  }
  // An opening line without a closing one: not front matter.
  return { open: '', yaml: null, close: '', body: text };
}

export function joinFrontMatter(parts: FrontMatterParts): string {
  if (parts.yaml === null) return parts.body;
  return parts.open + parts.yaml + parts.close + parts.body;
}

export interface FrontMatter {
  parts: FrontMatterParts;
  /** The front matter as plain values; empty when there is none or it doesn't parse. */
  data: Record<string, unknown>;
  /** Why the front matter couldn't be read, or null. A file without front matter is not an error here. */
  error: string | null;
}

/** Reads a file's front matter. YAML 1.2, so `due: 2026-12-04` stays a string. */
export function readFrontMatter(text: string): FrontMatter {
  const parts = splitFrontMatter(text);
  if (parts.yaml === null) return { parts, data: {}, error: null };
  const doc = parseDocument(parts.yaml, { prettyErrors: true });
  if (doc.errors.length) {
    const message = doc.errors[0]!.message.split('\n')[0]!.trim();
    return { parts, data: {}, error: `The front matter is not valid YAML: ${message}` };
  }
  if (doc.contents === null) return { parts, data: {}, error: null };
  if (!isMap(doc.contents)) return { parts, data: {}, error: 'The front matter must be "key: value" lines.' };
  const data = doc.toJS({ maxAliasCount: 50 }) as Record<string, unknown>;
  return { parts, data: data && typeof data === 'object' ? data : {}, error: null };
}

/** A value as YAML in "key: value" position, on one line when it can be. */
export function yamlValue(value: unknown): string {
  const doc = new Document({});
  (doc.contents as unknown as { set(key: string, node: Node): void }).set('k', doc.createNode(value, { flow: true }));
  return doc.toString(PRINT_OPTIONS).replace(/^k:[ ]?/, '').replace(/\n$/, '');
}

const lineEnding = (yaml: string) => (yaml.includes('\r\n') ? '\r\n' : '\n');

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

/**
 * Sets front matter keys in a file and returns the new text. `undefined` leaves a key alone and
 * null removes it. Adds a front matter block when the file has none. The body is kept as is.
 */
export function setFrontMatter(text: string, changes: Record<string, unknown>): string {
  const parts = splitFrontMatter(text);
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
