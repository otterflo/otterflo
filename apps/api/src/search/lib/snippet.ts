// Snippets: a short window of a text around its first hit, cut into parts with the hits marked
// (contracts/search.md). Built from one visible part of one result only, so nothing hidden from
// the reader can reach a snippet. Framework-free.

export interface SnippetPart {
  text: string;
  hit?: true;
}

/** A snippet is about this many characters. */
export const SNIPPET_CHARS = 200;
/** Characters kept before the first hit. */
const LEAD = 60;
const ELLIPSIS = '…';

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;
const collapse = (text: string) => text.replace(/\s+/g, ' ');

/** Moves an offset off the second half of a surrogate pair. */
function safeOffset(text: string, offset: number): number {
  return offset > 0 && offset < text.length && isHighSurrogate(text.charCodeAt(offset - 1)) ? offset - 1 : offset;
}

/** The hits of `pattern` in `text`, as [start, end) offsets. */
function hitsIn(text: string, pattern: RegExp, from = 0, to = text.length): Array<[number, number]> {
  const hits: Array<[number, number]> = [];
  const re = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
  re.lastIndex = from;
  for (let match = re.exec(text); match && match.index < to; match = re.exec(text)) {
    if (match[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    hits.push([match.index, Math.min(match.index + match[0].length, to)]);
  }
  return hits;
}

/** Whether `pattern` finds anything in `text`. */
export function hasHit(text: string | null | undefined, pattern: RegExp): boolean {
  return !!text && hitsIn(text, pattern).length > 0;
}

/**
 * About SNIPPET_CHARS characters of `text` around its first hit, with every hit in the window
 * marked; null when the pattern finds nothing. Whitespace runs read as one space.
 */
export function snippetOf(text: string, pattern: RegExp, max = SNIPPET_CHARS): SnippetPart[] | null {
  const first = hitsIn(text, pattern)[0];
  if (!first) return null;
  let start = Math.max(0, first[0] - LEAD);
  // Start at a word: just after a space close to the window's start, when there is one.
  if (start > 0) {
    const space = text.slice(start, first[0]).search(/\s/);
    if (space !== -1 && space < 20) start += space + 1;
  }
  start = safeOffset(text, start);
  const end = safeOffset(text, Math.min(text.length, Math.max(start + max, first[1])));
  const parts: SnippetPart[] = [];
  let at = start;
  for (const [hitStart, hitEnd] of hitsIn(text, pattern, start, end)) {
    if (hitStart < at) continue;
    if (hitStart > at) parts.push({ text: collapse(text.slice(at, hitStart)) });
    parts.push({ text: collapse(text.slice(hitStart, hitEnd)), hit: true });
    at = hitEnd;
  }
  if (at < end) parts.push({ text: collapse(text.slice(at, end)) });
  if (start > 0) parts.unshift({ text: ELLIPSIS });
  if (end < text.length) parts.push({ text: ELLIPSIS });
  return merge(parts);
}

/** The start of a text, with no hit: for a result whose hit is somewhere a snippet can't show. */
export function plainSnippet(text: string, max = SNIPPET_CHARS): SnippetPart[] {
  const end = safeOffset(text, Math.min(text.length, max));
  const shown = collapse(text.slice(0, end)).trim();
  if (!shown) return [];
  return end < text.length ? [{ text: shown }, { text: ELLIPSIS }] : [{ text: shown }];
}

/** Neighbouring plain parts as one. */
function merge(parts: SnippetPart[]): SnippetPart[] {
  const merged: SnippetPart[] = [];
  for (const part of parts) {
    if (!part.text) continue;
    const last = merged.at(-1);
    if (last && !last.hit && !part.hit) last.text += part.text;
    else merged.push({ ...part });
  }
  return merged;
}

/** A snippet as plain text, for agents. */
export function snippetText(parts: SnippetPart[]): string {
  return parts.map((part) => part.text).join('');
}
