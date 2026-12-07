// A source's passage (contracts/search.md, "Sources: who sees what"): the window of its readable
// text with the most of the question's words, which the model reads and the web app highlights.
// Framework-free.

/** A passage is at most this many characters, the `…` marks included. */
export const PASSAGE_CHARS = 800;
/** Characters kept before the first hit of the window, so a sentence reads from its start. */
const LEAD = 120;
/** Marks where a passage leaves out the rest of its text, at either end. */
export const ELLIPSIS = '…';

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff;

/** Moves an offset off the second half of a surrogate pair. */
function safeOffset(text: string, offset: number): number {
  return offset > 0 && offset < text.length && isHighSurrogate(text.charCodeAt(offset - 1)) ? offset - 1 : offset;
}

/** Where `pattern` matches in `text`: each hit's start. */
function hitStarts(text: string, pattern: RegExp): number[] {
  const re = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
  const starts: number[] = [];
  for (let match = re.exec(text); match; match = re.exec(text)) {
    if (match[0].length === 0) {
      re.lastIndex++;
      continue;
    }
    starts.push(match.index);
  }
  return starts;
}

/** Spaces and tabs as one space, and blank lines as one line break. */
const tidy = (text: string) =>
  text
    .replace(/[ \t\f\v ]+/g, ' ')
    .replace(/ ?\n[\s]*/g, '\n')
    .trim();

/**
 * About `max` characters of `text` with the most hits of `pattern` (the earliest such window),
 * starting at a word and ending after one, `…` where it was cut. The start of the text when
 * nothing matches.
 */
export function bestPassage(text: string, pattern: RegExp, max = PASSAGE_CHARS): string {
  if (!text) return '';
  const budget = max - 2;
  if (text.length <= budget) return tidy(text);
  const starts = hitStarts(text, pattern);
  let from = 0;
  if (starts.length) {
    let best = -1;
    for (let i = 0; i < starts.length; i++) {
      const windowStart = Math.max(0, starts[i]! - LEAD);
      let count = 0;
      for (let j = i; j < starts.length && starts[j]! < windowStart + budget; j++) count++;
      if (count > best) {
        best = count;
        from = windowStart;
      }
    }
  }
  // Start at a word: after the first whitespace near the start, when the window isn't the text's start.
  if (from > 0) {
    const space = text.slice(from, from + 40).search(/\s/);
    if (space !== -1) from += space + 1;
  }
  from = safeOffset(text, Math.min(from, Math.max(0, text.length - budget)));
  let to = Math.min(text.length, from + budget);
  if (to < text.length) {
    const back = text.slice(from, to).search(/\s\S*$/);
    if (back > budget / 2) to = from + back;
  }
  to = safeOffset(text, to);
  return `${from > 0 ? ELLIPSIS : ''}${tidy(text.slice(from, to))}${to < text.length ? ELLIPSIS : ''}`;
}

/** Whether a passage is part of a longer text: `bestPassage` marks each end it cut with `…`. */
export const isExcerpt = (passage: string) => passage.startsWith(ELLIPSIS) || passage.endsWith(ELLIPSIS);
