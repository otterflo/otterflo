// What grep reads of a file, beside the text the search index stores of it (contracts/search.md,
// "grep_files and the index"). Framework-free.
//
// The storage service's grep reads a file's bytes as UTF-8 (invalid bytes as U+FFFD), skips one
// with NUL in its first 8 KiB, and matches one line at a time. The index stores cleaned text in
// parts. A file row is `exact` only when grep would read exactly `grep_before || body ||
// grep_after` across its parts, so the trigram index can rule the file out; otherwise it is
// `check` (grep must read it) or `skip` (grep never reads it).
import type { GrepState } from '../entities/search-document.entity.js';
import { cleanText } from './text.js';

/** Bytes grep looks at to tell text from binary (storage: grep::SNIFF_BYTES). */
export const GREP_SNIFF_BYTES = 8 * 1024;
/**
 * The longest literal a plan holds is 256 characters (storage: grep_literals::MAX_LITERAL), so a
 * literal that runs across a cut between parts starts at most this many characters before it.
 */
export const GREP_WINDOW = 255;
/** At most this much text before the first part (a task file's front matter), in UTF-16 units. */
export const MAX_GREP_LEAD = 16_384;
/** At most this much after the last part (a task file's trailing space). */
export const MAX_GREP_TRAIL = 4_096;

// Unlike decodeText (src/mcp/lib/paths.ts), keeps a byte order mark, as grep does.
const strictUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** What grep reads of a file: nothing, text the index can't vouch for, or this text. */
export type GrepRead = { kind: 'skip' } | { kind: 'check' } | { kind: 'text'; text: string };

/** A file's bytes as grep reads them. */
export function grepReadOf(bytes: Uint8Array): GrepRead {
  if (bytes.subarray(0, GREP_SNIFF_BYTES).includes(0)) return { kind: 'skip' };
  try {
    return { kind: 'text', text: strictUtf8.decode(bytes) };
  } catch {
    // grep reads invalid UTF-8 as U+FFFD; the index doesn't read it at all.
    return { kind: 'check' };
  }
}

/** A file row's grep columns, for the whole text: the text before the first part and after the last. */
export interface GrepColumns {
  state: GrepState;
  before: string;
  after: string;
}

export const GREP_SKIP: GrepColumns = { state: 'skip', before: '', after: '' };
export const GREP_CHECK: GrepColumns = { state: 'check', before: '', after: '' };

/**
 * How the index's text of a file stands for grep. `read` is what grep reads (null: grep never
 * reads the file, being too large or binary by its media type); `body` is the text the index
 * stores of it before cleaning: the whole text of a file, the description of a task file, a
 * document's extracted text.
 */
export function grepColumns(read: GrepRead | null, body: string): GrepColumns {
  if (!read || read.kind === 'skip') return GREP_SKIP;
  if (read.kind === 'check') return GREP_CHECK;
  // The index stores cleaned text (NUL removed, NFC): only text that cleaning leaves alone is exact.
  if (cleanText(body) !== body) return GREP_CHECK;
  const { text } = read;
  let before: string;
  let after = '';
  if (text.endsWith(body)) {
    before = text.slice(0, text.length - body.length);
  } else {
    // A task's description is cut before its trailing space.
    const trimmed = text.trimEnd();
    if (!trimmed.endsWith(body)) return GREP_CHECK;
    before = trimmed.slice(0, trimmed.length - body.length);
    after = text.slice(trimmed.length);
  }
  if (before.length > MAX_GREP_LEAD || after.length > MAX_GREP_TRAIL) return GREP_CHECK;
  if (before.includes('\0') || after.includes('\0')) return GREP_CHECK;
  return { state: 'exact', before, after };
}

/** The last `count` code points of `pieces` joined, without joining more than it needs. */
function tail(pieces: string[], count: number): string {
  let out = '';
  let points = 0;
  for (let i = pieces.length - 1; i >= 0 && points < count; i--) {
    const chars = Array.from(pieces[i]!.slice(-2 * count));
    const take = chars.slice(Math.max(0, chars.length - (count - points)));
    out = take.join('') + out;
    points += take.length;
    // A piece longer than what was looked at already gave enough.
    if (pieces[i]!.length > 2 * count) break;
  }
  return out;
}

/**
 * Each part's `grep_before` and `grep_after`: the first part takes the text before the body, every
 * other part the last GREP_WINDOW code points before it, and the last part the text after the
 * body. So every literal of a plan that is in the text is inside one part's
 * `grep_before || body || grep_after`.
 */
export function partWindows(parts: string[], columns: Pick<GrepColumns, 'before' | 'after'>): Array<{ before: string; after: string }> {
  return parts.map((_, i) => ({
    before: i === 0 ? columns.before : tail([columns.before, ...parts.slice(0, i)], GREP_WINDOW),
    after: i === parts.length - 1 ? columns.after : '',
  }));
}
