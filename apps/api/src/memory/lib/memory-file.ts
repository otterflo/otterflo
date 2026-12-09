// The MEMORY.md format (contracts/memory.md, "The MEMORY.md file"): one fact per line, with its
// metadata in an HTML comment at the line's end, current facts and a `## Past` section. The reader
// is forgiving, as people edit these files by hand; a write changes only the lines it is about and
// keeps every other byte (a byte order mark, CRLF line endings, the final newline, headings, notes,
// blank lines and list markers), except that facts read without an id get one (adopting).
// Framework-free.
import { normalizeFact } from './fingerprint.js';
import { derivedId, isMemoryId, newMemoryId } from './memory-ids.js';
import { type FactKind, HEADER_COMMENT, HEADER_TITLE, isFactKind, MAX_PAST } from './memory-limits.js';

/** A fact's metadata, as its comment says. */
export interface FactMeta {
  /** A valid `m_…` id in the comment, else null. */
  id: string | null;
  since: string | null;
  until: string | null;
  source: string | null;
  confirmedBy: string[];
  /** A known kind, else null (read as `fact`). */
  kind: FactKind | null;
  replaces: string | null;
  shareTo: string | null;
  hidden: boolean;
  /** Every `key=value` pair as found, in order, unknown keys included. */
  pairs: Array<[string, string]>;
}

/** One fact as read. */
export interface ParsedFact {
  /** Its place among the file's facts, from 0. */
  ordinal: number;
  section: 'current' | 'past';
  /** The line without its marker and its metadata comment, trimmed; continuation lines joined with a space. */
  text: string;
  meta: FactMeta;
  hasComment: boolean;
  /**
   * Its id: the comment's `m_…` id when it is the first line holding it, else `derivedId(text, nth)`
   * where `nth` counts earlier facts of the file read without an id that have the same text.
   */
  id: string;
  /** The id came from the comment. */
  adopted: boolean;
  /** Its lines, from 0 (after a byte order mark), end exclusive: continuation lines included. */
  startLine: number;
  endLine: number;
}

export interface ParsedMemoryFile {
  facts: ParsedFact[];
  /** The line of the first Past heading, or null. */
  pastLine: number | null;
}

/** A fact Otterflo writes. */
export interface NewFact {
  id: string;
  text: string;
  since: string;
  source?: string | null;
  confirmedBy?: string[];
  kind?: FactKind | null;
  replaces?: string | null;
  shareTo?: string | null;
  hidden?: boolean;
  until?: string | null;
}

/** A change to a file, by fact id (`m_…`, or `h_…` for a line read without one). */
export type MemoryEdit =
  /** A new fact at the end of the current facts (before Past). */
  | { op: 'add'; fact: NewFact }
  /** In place, same id; unknown keys kept. */
  | { op: 'edit'; id: string; text?: string; kind?: FactKind; since?: string; addConfirmedBy?: string }
  /** A current fact to the top of Past, with `until`. */
  | { op: 'toPast'; id: string; until: string }
  /** A Past fact to the end of the current facts, without `until`. */
  | { op: 'toCurrent'; id: string }
  /** Takes the fact's line (and its continuation lines) out. */
  | { op: 'remove'; id: string }
  /** An exact line put back (a forgotten fact restored): current at the end of the current facts, past at the top of Past. */
  | { op: 'insertLine'; line: string; section: 'current' | 'past' }
  /** Forget everything: every fact's lines out; headings, notes and the header kept. */
  | { op: 'removeAllFacts' };

/** What the index gave a fact read without an id, written into its comment when Otterflo writes the file. */
export interface AdoptInfo {
  id: string;
  since: string;
  source: string | null;
  confirmedBy: string[];
}

export interface WriteOptions {
  /** `YYYY-MM-DD` (UTC). */
  today: string;
  /** The index's id, `since`, `source` and `confirmedBy` for a fact read without an id; null leaves it as it is. */
  adopt: (fact: ParsedFact) => AdoptInfo | null;
  /** Past facts kept: the oldest beyond it are dropped (default MAX_PAST). */
  maxPast?: number;
}

export class MemoryEditError extends Error {
  constructor(
    readonly code: 'not_found' | 'not_current' | 'not_past',
    message: string,
  ) {
    super(message);
    this.name = 'MemoryEditError';
  }
}

/** The order Otterflo writes its keys in. */
const KEY_ORDER = ['id', 'since', 'until', 'source', 'confirmedBy', 'kind', 'replaces', 'shareTo', 'hidden'] as const;
type MetaKey = (typeof KEY_ORDER)[number];
const keyRank = (key: string): number => (KEY_ORDER as readonly string[]).indexOf(key);

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Whether `value` is a real `YYYY-MM-DD` date. */
export function isDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = DATE.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// --- lines ---------------------------------------------------------------------------------------

interface LineRec {
  text: string;
  /** `\n`, `\r\n`, `\r`, or '' for a last line without one. */
  eol: string;
}

function splitLines(text: string): LineRec[] {
  const out: LineRec[] = [];
  const pattern = /\r\n|\n|\r/g;
  let start = 0;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    out.push({ text: text.slice(start, match.index), eol: match[0] });
    start = match.index + match[0].length;
  }
  if (start < text.length) out.push({ text: text.slice(start), eol: '' });
  return out;
}

// --- metadata ------------------------------------------------------------------------------------

const EMPTY_META: FactMeta = { id: null, since: null, until: null, source: null, confirmedBy: [], kind: null, replaces: null, shareTo: null, hidden: false, pairs: [] };

/** The `key=value` pairs of a comment's body; tokens without `=` are left out. Values end at a space. */
function pairsOf(body: string): Array<[string, string]> {
  const pairs: Array<[string, string]> = [];
  for (const token of body.trim().split(/\s+/)) {
    const at = token.indexOf('=');
    if (at <= 0) continue;
    pairs.push([token.slice(0, at), token.slice(at + 1)]);
  }
  return pairs;
}

function metaOf(pairs: Array<[string, string]>): FactMeta {
  const first = (key: MetaKey): string | null => {
    const found = pairs.find(([name]) => name === key);
    return found && found[1] !== '' ? found[1] : null;
  };
  const id = first('id');
  const since = first('since');
  const until = first('until');
  const kind = first('kind');
  const hidden = first('hidden');
  return {
    id: id && isMemoryId(id) ? id : null,
    since: isDate(since) ? since : null,
    until: isDate(until) ? until : null,
    source: first('source'),
    confirmedBy: (first('confirmedBy') ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
    kind: isFactKind(kind) ? kind : null,
    replaces: first('replaces'),
    shareTo: first('shareTo'),
    hidden: hidden === '1' || hidden === 'true',
    pairs,
  };
}

/** A pair's value as written: no spaces. */
const cleanValue = (value: string) => value.replace(/\s+/g, '');

/**
 * The pairs with `updates` applied: known keys changed where they are (an empty value takes the
 * pair out, and a repeated key goes), unknown keys kept in place, and new keys put after the
 * known key that comes before them in Otterflo's order.
 */
function updatedPairs(pairs: Array<[string, string]>, updates: Partial<Record<MetaKey, string | null>>): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const seen = new Set<string>();
  for (const [key, value] of pairs) {
    if (keyRank(key) < 0) {
      out.push([key, value]);
      continue;
    }
    if (seen.has(key)) continue;
    seen.add(key);
    const next = Object.hasOwn(updates, key) ? updates[key as MetaKey] : value;
    if (next) out.push([key, cleanValue(next)]);
  }
  for (const key of KEY_ORDER) {
    const value = updates[key];
    if (seen.has(key) || !value) continue;
    let at = 0;
    for (let i = out.length - 1; i >= 0; i--) {
      const rank = keyRank(out[i]![0]);
      if (rank >= 0 && rank < keyRank(key)) {
        at = i + 1;
        break;
      }
    }
    out.splice(at, 0, [key, cleanValue(value)]);
    seen.add(key);
  }
  return out;
}

const commentOf = (pairs: Array<[string, string]>) => (pairs.length ? `<!-- ${pairs.map(([key, value]) => `${key}=${value}`).join(' ')} -->` : '');

/** The updates a NewFact makes, in Otterflo's order. */
function factUpdates(fact: NewFact): Partial<Record<MetaKey, string | null>> {
  return {
    id: fact.id,
    since: fact.since,
    until: fact.until ?? null,
    source: fact.source ?? null,
    confirmedBy: fact.confirmedBy?.length ? fact.confirmedBy.join(',') : null,
    kind: fact.kind ?? null,
    replaces: fact.replaces ?? null,
    shareTo: fact.shareTo ?? null,
    hidden: fact.hidden ? '1' : null,
  };
}

/** A fact's text on one line. */
const oneLine = (text: string) => text.replace(/\s*[\r\n]+\s*/g, ' ').trim();

/** `- text <!-- id=… since=… … -->`, its keys in Otterflo's order and empty ones left out. */
export function renderFactLine(fact: NewFact): string {
  const comment = commentOf(updatedPairs([], factUpdates(fact)));
  return `- ${oneLine(fact.text)}${comment ? ` ${comment}` : ''}`;
}

// --- the document --------------------------------------------------------------------------------

interface Heading {
  level: number;
  past: boolean;
}

interface NoteEntry {
  kind: 'note';
  line: LineRec;
  heading: Heading | null;
  blank: boolean;
}

/** Where a fact's metadata comment is: a line of the fact, and the span in that line's text. */
interface CommentLoc {
  line: number;
  start: number;
  end: number;
}

interface FactEntry {
  kind: 'fact';
  lines: LineRec[];
  /** Leading spaces, the list marker and the spaces after it; '' for a paragraph line. */
  prefix: string;
  listItem: boolean;
  text: string;
  meta: FactMeta;
  hasComment: boolean;
  comment: CommentLoc | null;
  id: string;
  adopted: boolean;
}

type Entry = NoteEntry | FactEntry;

const LIST_MARKER = /^(\s*)(?:[-*+]|\d{1,9}[.)])(?:\s+\[[ xX]\])?(?:\s+|$)/;
/** A heading's hashes, then a space or the line's end; the title is read by headingTitle. */
const HEADING = /^ {0,3}(#{1,6})(?=[ \t]|$)/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const SETEXT = /^ {0,3}=+[ \t]*$/;

/**
 * A heading's title from what follows its hashes: without the spaces around it, and without a
 * closing run of `#`s after a space (`## Past ##`); only `#`s is no title. A scan, not a regular
 * expression, so a line of many spaces or tabs takes no longer than its length.
 */
function headingTitle(rest: string): string {
  const title = rest.trim();
  let end = title.length;
  while (end > 0 && title[end - 1] === '#') end--;
  if (end === 0) return '';
  if (end < title.length && (title[end - 1] === ' ' || title[end - 1] === '\t')) return title.slice(0, end).trim();
  return title;
}

/** A fact's text, metadata and comment from its lines. */
function readFact(lines: LineRec[], prefix: string): Pick<FactEntry, 'text' | 'meta' | 'hasComment' | 'comment'> {
  let loc: CommentLoc | null = null;
  let closed = false;
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i]!.text;
    const at = text.lastIndexOf('<!--');
    if (at < 0 || at < (i === 0 ? prefix.length : 0)) continue;
    const close = text.indexOf('-->', at + 4);
    closed = close >= 0;
    loc = { line: i, start: at, end: close >= 0 ? close + 3 : text.length };
  }
  const pieces: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.text;
    const offset = i === 0 ? prefix.length : 0;
    if (loc && loc.line === i) {
      const before = line.slice(offset, loc.start).trimEnd();
      const after = line.slice(loc.end).trimStart();
      pieces.push(`${before}${before && after ? ' ' : ''}${after}`.trim());
    } else {
      pieces.push(line.slice(offset).trim());
    }
  }
  const text = pieces.filter(Boolean).join(' ');
  if (!loc) return { text, meta: { ...EMPTY_META, confirmedBy: [], pairs: [] }, hasComment: false, comment: null };
  const raw = lines[loc.line]!.text.slice(loc.start + 4, closed ? loc.end - 3 : loc.end);
  return { text, meta: metaOf(pairsOf(raw)), hasComment: true, comment: loc };
}

/** The entries of a file's lines (without its byte order mark). Ids aren't given here. */
function parseEntries(lines: LineRec[]): Entry[] {
  const entries: Entry[] = [];
  let fence: { char: string; length: number } | null = null;
  let inComment = false;
  let last: FactEntry | null = null;
  const note = (line: LineRec, heading: Heading | null = null) => {
    entries.push({ kind: 'note', line, heading, blank: line.text.trim() === '' });
    last = null;
  };
  for (const line of lines) {
    const text = line.text;
    if (fence) {
      const close = FENCE.exec(text);
      note(line);
      if (close && close[1]![0] === fence.char && close[1]!.length >= fence.length && text.trim() === close[1]) fence = null;
      continue;
    }
    const open = FENCE.exec(text);
    if (open) {
      fence = { char: open[1]![0]!, length: open[1]!.length };
      note(line);
      continue;
    }
    if (inComment) {
      note(line);
      if (text.includes('-->')) inComment = false;
      continue;
    }
    const trimmed = text.trim();
    if (trimmed === '') {
      note(line);
      continue;
    }
    const heading = HEADING.exec(text);
    if (heading) {
      const level = heading[1]!.length;
      const title = headingTitle(text.slice(heading[0].length));
      note(line, { level, past: level <= 3 && title.toLowerCase() === 'past' });
      continue;
    }
    if (trimmed.startsWith('<!--')) {
      if (trimmed.endsWith('-->')) {
        note(line);
        continue;
      }
      if (!trimmed.includes('-->')) {
        inComment = true;
        note(line);
        continue;
      }
    }
    if (trimmed.startsWith('|') || RULE.test(text) || SETEXT.test(text)) {
      note(line);
      continue;
    }
    const marker = LIST_MARKER.exec(text);
    const current = last as FactEntry | null;
    if (current?.listItem && !marker && /^\s/.test(text)) {
      current.lines.push(line);
      Object.assign(current, readFact(current.lines, current.prefix));
      continue;
    }
    const prefix = marker ? marker[0] : text.slice(0, text.length - text.trimStart().length);
    const fact: FactEntry = { kind: 'fact', lines: [line], prefix, listItem: !!marker, ...readFact([line], prefix), id: '', adopted: false };
    if (!fact.text) {
      note(line);
      continue;
    }
    entries.push(fact);
    last = fact;
  }
  return entries;
}

class MemoryDoc {
  private constructor(
    private entries: Entry[],
    private readonly bom: boolean,
    private readonly eol: string,
    private readonly finalNewline: boolean,
  ) {}

  static parse(text: string): MemoryDoc {
    const bom = text.startsWith('﻿');
    const body = bom ? text.slice(1) : text;
    const lines = splitLines(body);
    const eol = lines.find((line) => line.eol)?.eol ?? '\n';
    const finalNewline = body.length > 0 && /[\r\n]$/.test(body);
    const doc = new MemoryDoc(parseEntries(lines), bom, eol, finalNewline);
    doc.assignIds();
    return doc;
  }

  /** The first line holding an `m_` id keeps it; every other fact gets its derived id. */
  private assignIds(): void {
    const seen = new Set<string>();
    const counts = new Map<string, number>();
    for (const fact of this.facts()) {
      if (fact.meta.id && !seen.has(fact.meta.id)) {
        seen.add(fact.meta.id);
        fact.id = fact.meta.id;
        fact.adopted = true;
        continue;
      }
      const key = normalizeFact(fact.text);
      const nth = counts.get(key) ?? 0;
      counts.set(key, nth + 1);
      fact.id = derivedId(fact.text, nth);
      fact.adopted = false;
    }
  }

  facts(): FactEntry[] {
    return this.entries.filter((entry): entry is FactEntry => entry.kind === 'fact');
  }

  /** Each fact's section, and the first Past heading's entry index. */
  private layout(): { sections: Map<FactEntry, 'current' | 'past'>; pastAt: number | null } {
    const sections = new Map<FactEntry, 'current' | 'past'>();
    let pastLevel: number | null = null;
    let pastAt: number | null = null;
    this.entries.forEach((entry, i) => {
      if (entry.kind === 'note') {
        if (!entry.heading) return;
        if (pastLevel !== null && entry.heading.level <= pastLevel) pastLevel = null;
        if (entry.heading.past) {
          pastLevel = entry.heading.level;
          pastAt ??= i;
        }
        return;
      }
      sections.set(entry, pastLevel === null ? 'current' : 'past');
    });
    return { sections, pastAt };
  }

  parsed(): ParsedMemoryFile {
    const { sections, pastAt } = this.layout();
    const facts: ParsedFact[] = [];
    let line = 0;
    let pastLine: number | null = null;
    this.entries.forEach((entry, i) => {
      if (i === pastAt) pastLine = line;
      if (entry.kind === 'note') {
        line += 1;
        return;
      }
      facts.push(this.view(entry, facts.length, sections.get(entry)!, line));
      line += entry.lines.length;
    });
    return { facts, pastLine };
  }

  private view(entry: FactEntry, ordinal: number, section: 'current' | 'past', startLine: number): ParsedFact {
    return {
      ordinal,
      section,
      text: entry.text,
      meta: { ...entry.meta, confirmedBy: [...entry.meta.confirmedBy], pairs: entry.meta.pairs.map(([key, value]) => [key, value] as [string, string]) },
      hasComment: entry.hasComment,
      id: entry.id,
      adopted: entry.adopted,
      startLine,
      endLine: startLine + entry.lines.length,
    };
  }

  toString(): string {
    const lines = this.entries.flatMap((entry) => (entry.kind === 'note' ? [entry.line] : entry.lines));
    const out = lines.map((line, i) => {
      const lastLine = i === lines.length - 1;
      const eol = lastLine ? (this.finalNewline ? line.eol || this.eol : '') : line.eol || this.eol;
      return line.text + eol;
    });
    return (this.bom ? '﻿' : '') + out.join('');
  }

  // --- finding and placing ---------------------------------------------------------------------

  private find(id: string): FactEntry {
    const found = this.facts().find((fact) => fact.id === id);
    if (!found) throw new MemoryEditError('not_found', `There is no fact ${id} in this file.`);
    return found;
  }

  private sectionOf(fact: FactEntry): 'current' | 'past' {
    return this.layout().sections.get(fact)!;
  }

  private take(fact: FactEntry): void {
    this.entries = this.entries.filter((entry) => entry !== fact);
  }

  private blankNote(): NoteEntry {
    return { kind: 'note', line: { text: '', eol: '' }, heading: null, blank: true };
  }

  private isBlank(i: number): boolean {
    const entry = this.entries[i];
    return !!entry && entry.kind === 'note' && entry.blank;
  }

  private lastNonBlank(before: number): number {
    for (let i = before - 1; i >= 0; i--) if (!this.isBlank(i)) return i;
    return -1;
  }

  /** Puts `facts` at the end of the current facts (before Past). */
  private placeCurrent(facts: Entry[]): void {
    const { sections, pastAt } = this.layout();
    let lastCurrent = -1;
    this.entries.forEach((entry, i) => {
      if (entry.kind === 'fact' && sections.get(entry) === 'current') lastCurrent = i;
    });
    if (lastCurrent >= 0) {
      this.entries.splice(lastCurrent + 1, 0, ...facts);
      return;
    }
    if (pastAt !== null) {
      const k = this.lastNonBlank(pastAt);
      if (k + 1 < pastAt) {
        const at = k + 2;
        this.entries.splice(at, 0, ...facts, ...(at === pastAt ? [this.blankNote()] : []));
      } else {
        this.entries.splice(pastAt, 0, ...(k >= 0 ? [this.blankNote()] : []), ...facts, this.blankNote());
      }
      return;
    }
    const k = this.lastNonBlank(this.entries.length);
    if (k < 0) {
      this.entries.splice(0, 0, ...facts);
    } else if (k + 1 < this.entries.length) {
      this.entries.splice(k + 2, 0, ...facts);
    } else {
      this.entries.push(this.blankNote(), ...facts);
    }
  }

  /** Puts `facts` at the top of Past, making `## Past` at the end of the file when there is none. */
  private placePast(facts: Entry[]): void {
    const { sections, pastAt } = this.layout();
    if (pastAt === null) {
      const k = this.lastNonBlank(this.entries.length);
      const heading: NoteEntry = { kind: 'note', line: { text: '## Past', eol: '' }, heading: { level: 2, past: true }, blank: false };
      this.entries.splice(k + 1, 0, ...(k >= 0 ? [this.blankNote()] : []), heading, this.blankNote(), ...facts);
      return;
    }
    const first = this.entries.findIndex((entry) => entry.kind === 'fact' && sections.get(entry) === 'past');
    if (first >= 0) {
      this.entries.splice(first, 0, ...facts);
      return;
    }
    const at = this.isBlank(pastAt + 1) ? pastAt + 2 : pastAt + 1;
    const blankBefore = at === pastAt + 1;
    const blankAfter = at < this.entries.length && !this.isBlank(at);
    this.entries.splice(at, 0, ...(blankBefore ? [this.blankNote()] : []), ...facts, ...(blankAfter ? [this.blankNote()] : []));
  }

  // --- changing facts --------------------------------------------------------------------------

  /** Writes new metadata into a fact's comment, where the comment is (or at the end of its last line). */
  private setMeta(fact: FactEntry, updates: Partial<Record<MetaKey, string | null>>): void {
    const comment = commentOf(updatedPairs(fact.meta.pairs, updates));
    const lines = fact.lines.map((line) => ({ ...line }));
    if (fact.comment) {
      const line = lines[fact.comment.line]!;
      const before = line.text.slice(0, fact.comment.start);
      const after = line.text.slice(fact.comment.end);
      line.text = comment ? `${before}${comment}${after}` : `${before.trimEnd()}${after ? ` ${after.trimStart()}` : ''}`.trimEnd();
    } else if (comment) {
      const line = lines[lines.length - 1]!;
      line.text = `${line.text.trimEnd()} ${comment}`;
    }
    fact.lines = lines;
    Object.assign(fact, readFact(fact.lines, fact.prefix));
  }

  /** New words: the fact becomes one line, its marker and comment kept. */
  private setText(fact: FactEntry, text: string): void {
    const comment = fact.comment ? commentOf(fact.meta.pairs) : '';
    const eol = fact.lines[fact.lines.length - 1]!.eol;
    fact.lines = [{ text: `${fact.prefix}${oneLine(text)}${comment ? ` ${comment}` : ''}`, eol }];
    Object.assign(fact, readFact(fact.lines, fact.prefix));
  }

  private entriesOfLine(line: string): Entry[] {
    const entries = parseEntries(splitLines(line));
    const taken = new Set(this.facts().map((fact) => fact.id));
    for (const entry of entries) {
      if (entry.kind !== 'fact') continue;
      if (entry.meta.id && !taken.has(entry.meta.id)) {
        entry.id = entry.meta.id;
        entry.adopted = true;
        taken.add(entry.id);
      } else {
        entry.id = derivedId(entry.text, 0);
        entry.adopted = false;
      }
    }
    return entries;
  }

  apply(edit: MemoryEdit): void {
    switch (edit.op) {
      case 'add': {
        const [entry] = parseEntries([{ text: renderFactLine(edit.fact), eol: '' }]);
        if (entry?.kind !== 'fact') throw new MemoryEditError('not_found', 'A fact needs words.');
        entry.id = edit.fact.id;
        entry.adopted = isMemoryId(edit.fact.id);
        this.placeCurrent([entry]);
        return;
      }
      case 'edit': {
        const fact = this.find(edit.id);
        if (edit.text !== undefined && oneLine(edit.text) !== fact.text) this.setText(fact, edit.text);
        const updates: Partial<Record<MetaKey, string | null>> = {};
        if (edit.kind !== undefined) updates.kind = edit.kind;
        if (edit.since !== undefined) updates.since = edit.since;
        if (edit.addConfirmedBy && !fact.meta.confirmedBy.includes(edit.addConfirmedBy)) updates.confirmedBy = [...fact.meta.confirmedBy, edit.addConfirmedBy].join(',');
        if (Object.keys(updates).length) this.setMeta(fact, updates);
        return;
      }
      case 'toPast': {
        const fact = this.find(edit.id);
        if (this.sectionOf(fact) !== 'current') throw new MemoryEditError('not_current', `${edit.id} isn't a current fact.`);
        this.setMeta(fact, { until: edit.until });
        this.take(fact);
        this.placePast([fact]);
        return;
      }
      case 'toCurrent': {
        const fact = this.find(edit.id);
        if (this.sectionOf(fact) !== 'past') throw new MemoryEditError('not_past', `${edit.id} isn't in Past.`);
        this.setMeta(fact, { until: null });
        this.take(fact);
        this.placeCurrent([fact]);
        return;
      }
      case 'remove':
        this.take(this.find(edit.id));
        return;
      case 'insertLine': {
        const entries = this.entriesOfLine(edit.line);
        if (!entries.length) return;
        if (edit.section === 'past') this.placePast(entries);
        else this.placeCurrent(entries);
        return;
      }
      case 'removeAllFacts':
        this.entries = this.entries.filter((entry) => entry.kind === 'note');
        return;
    }
  }

  // --- what every write does -------------------------------------------------------------------

  /** Facts read without an id get a comment with what the index gave them. */
  adopt(adopt: WriteOptions['adopt']): void {
    const parsed = this.parsed().facts;
    const facts = this.facts();
    const taken = new Set(facts.filter((fact) => fact.adopted).map((fact) => fact.id));
    facts.forEach((fact, i) => {
      if (fact.adopted) return;
      const info = adopt(parsed[i]!);
      if (!info) return;
      let id = isMemoryId(info.id) && !taken.has(info.id) ? info.id : newMemoryId();
      while (taken.has(id)) id = newMemoryId();
      taken.add(id);
      const updates: Partial<Record<MetaKey, string | null>> = { id };
      if (!fact.meta.since && isDate(info.since)) updates.since = info.since;
      if (!fact.meta.source && info.source) updates.source = info.source;
      if (!fact.meta.confirmedBy.length && info.confirmedBy.length) updates.confirmedBy = info.confirmedBy.join(',');
      this.setMeta(fact, updates);
      fact.id = id;
      fact.adopted = true;
    });
  }

  /** Current facts whose `until` has come move to Past; Past facts without one get today. */
  settlePast(today: string): void {
    const { sections } = this.layout();
    const passed = this.facts().filter((fact) => sections.get(fact) === 'current' && fact.meta.until !== null && fact.meta.until <= today);
    for (const fact of passed) {
      this.take(fact);
      this.placePast([fact]);
    }
    const after = this.layout().sections;
    for (const fact of this.facts()) {
      if (after.get(fact) === 'past' && !fact.meta.until) this.setMeta(fact, { until: today });
    }
  }

  /** Drops the oldest Past facts beyond `max` (the earliest `until`, then the lowest in the file); returns how many. */
  dropPast(max: number): number {
    const { sections } = this.layout();
    const past = this.facts()
      .map((fact, position) => ({ fact, position }))
      .filter(({ fact }) => sections.get(fact) === 'past');
    if (past.length <= max) return 0;
    const oldestFirst = [...past].sort((a, b) => (a.fact.meta.until ?? '').localeCompare(b.fact.meta.until ?? '') || b.position - a.position);
    const drop = new Set(oldestFirst.slice(0, past.length - Math.max(0, max)).map(({ fact }) => fact));
    this.entries = this.entries.filter((entry) => !(entry.kind === 'fact' && drop.has(entry)));
    return drop.size;
  }

  /** A fact's exact lines, joined as the file joins them. */
  sourceOf(id: string): { line: string; section: 'current' | 'past' } | null {
    const fact = this.facts().find((candidate) => candidate.id === id);
    if (!fact) return null;
    const line = fact.lines.map((rec, i) => rec.text + (i < fact.lines.length - 1 ? rec.eol || this.eol : '')).join('');
    return { line, section: this.sectionOf(fact) };
  }
}

// --- the API -------------------------------------------------------------------------------------

/** A file's facts. Reading never writes. */
export function parseMemoryFile(text: string): ParsedMemoryFile {
  return MemoryDoc.parse(text).parsed();
}

/** A new file: the title, a blank line, the header comment. */
export function newMemoryFileText(eol = '\n'): string {
  return `${HEADER_TITLE}${eol}${eol}${HEADER_COMMENT}${eol}`;
}

/**
 * Applies `edits` in order, then what every write does: facts read without an id are adopted,
 * current facts whose `until` has come move to Past, Past facts without one get today, and the
 * oldest Past facts beyond `maxPast` are dropped. Every other line stays byte for byte. An empty
 * file starts as a new one. Throws MemoryEditError for an id that isn't there or isn't where the
 * edit needs it.
 */
export function applyMemoryEdits(text: string, edits: MemoryEdit[], options: WriteOptions): { text: string; droppedPast: number } {
  const doc = MemoryDoc.parse(text === '' ? newMemoryFileText() : text);
  for (const edit of edits) doc.apply(edit);
  doc.adopt(options.adopt);
  doc.settlePast(options.today);
  const droppedPast = doc.dropPast(options.maxPast ?? MAX_PAST);
  return { text: doc.toString(), droppedPast };
}

/** A fact's exact line(s) by id (`m_…` or `h_…`), and its section: what a tombstone or a restore keeps. */
export function factLine(text: string, id: string): { line: string; section: 'current' | 'past' } | null {
  return MemoryDoc.parse(text).sourceOf(id);
}
