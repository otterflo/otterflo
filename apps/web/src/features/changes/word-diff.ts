import type { Marked } from "./line-diff";
import { editsOf, type Edit } from "./merge-units";

/*
 * Which words differ between two versions of one line, in pieces a person can read: whole words,
 * without the punctuation around them, and no more pieces than it takes. Spaces and line ends are
 * no difference, and each run of them comes out as one space.
 */

/** A word, or the punctuation beside one, and where it stands in its line. */
export interface Word {
  text: string;
  start: number;
  end: number;
  /** Compared in place of the text, for a page that also shows how a word is set. */
  key?: string;
}

/** What stands around a word and isn't part of it: quotes, brackets, the marks that end a sentence, Markdown's. */
const MARKS = new Set("\"'“”‘’«»‹›„(){}[]<>.,;:!?…*_~`|");
/** Writing that puts no spaces between its words. */
const WITHOUT_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

const segmenters = new Map<"word" | "grapheme", Intl.Segmenter>();

/** A text as its words (for writing without spaces), or as its letters. An old browser that can't tell gives one character at a time. */
function segments(text: string, granularity: "word" | "grapheme"): string[] {
  if (typeof Intl.Segmenter !== "function") return Array.from(text);
  const segmenter = segmenters.get(granularity) ?? new Intl.Segmenter(undefined, { granularity });
  segmenters.set(granularity, segmenter);
  return Array.from(segmenter.segment(text), ({ segment }) => segment);
}

/** A line's words, in order. */
export function wordsOf(line: string): Word[] {
  const words: Word[] = [];
  let at = 0;
  const add = (text: string) => {
    if (text) words.push({ text, start: at, end: at + text.length });
    at += text.length;
  };
  // A dash between two words with no space around it doesn't make them one.
  for (const { 0: chunk, index } of line.matchAll(/—|[^\s—]+/gu)) {
    at = index;
    let start = 0;
    while (start < chunk.length && MARKS.has(chunk[start]!)) start++;
    let end = chunk.length;
    while (end > start && MARKS.has(chunk[end - 1]!)) end--;
    const word = chunk.slice(start, end);
    // One by one, so a sentence that got longer still ends with the same period.
    for (const mark of chunk.slice(0, start)) add(mark);
    if (WITHOUT_SPACES.test(word)) for (const part of segments(word, "word")) add(part);
    else add(word);
    for (const mark of chunk.slice(end)) add(mark);
  }
  return words;
}

const keyOf = ({ key, text }: Word) => key ?? text;
const replaces = (edit: Edit) => edit.from < edit.to && edit.start < edit.end;
const saysSomething = ({ text }: Word) => /[\p{L}\p{N}]/u.test(text);

/** Words that stayed between two replaced ones say little when they are this few: "at", "the", a comma. */
const isSmall = (words: readonly Word[]) => !words.some(saysSomething) || (words.length === 1 && words[0]!.text.length <= 3);

/** Of the shorter line's letters and of its words: with less than both of these still there, the line was written anew. */
const SAME_LETTERS = 0.3;
const SAME_WORDS = 0.5;

const lettersOf = (words: readonly Word[]) => words.reduce((sum, word) => sum + word.text.length, 0);

function isAnew(was: readonly Word[], now: readonly Word[], edits: readonly Edit[]): boolean {
  if (edits.length === 0 || was.length === 0 || now.length === 0) return false;
  let at = 0;
  const kept = [...edits, { from: was.length, to: was.length }].flatMap(({ from, to }) => {
    const words = was.slice(at, from);
    at = to;
    return words;
  });
  const share = (size: (words: readonly Word[]) => number) => size(kept.filter(saysSomething)) / Math.min(size(was.filter(saysSomething)), size(now.filter(saysSomething)));
  return share(lettersOf) < SAME_LETTERS && share((words) => words.length) < SAME_WORDS;
}

/** More words than this that differ are shown as one piece, and nobody waits for more. */
const MAX_WORDS = 10_000;

/** Which words went and which came, as few pieces as it takes. One piece over all of both: the line was written anew. */
export function editsBetween(was: readonly Word[], now: readonly Word[]): Edit[] {
  const isSame = (a: Word, b: Word) => keyOf(a) === keyOf(b);
  let head = 0;
  while (head < was.length && head < now.length && isSame(was[head]!, now[head]!)) head++;
  let tail = 0;
  while (tail < was.length - head && tail < now.length - head && isSame(was[was.length - 1 - tail]!, now[now.length - 1 - tail]!)) tail++;
  const middle = { from: head, to: was.length - tail, start: head, end: now.length - tail };
  if (middle.to - middle.from + middle.end - middle.start > MAX_WORDS) return [middle];

  const edits: Edit[] = [];
  for (const edit of editsOf(was.map(keyOf), now.map(keyOf))) {
    const last = edits[edits.length - 1];
    if (last && replaces(last) && replaces(edit) && isSmall(was.slice(last.to, edit.from))) {
      last.to = edit.to;
      last.end = edit.end;
    } else edits.push({ ...edit });
  }
  return isAnew(was, now, edits) ? [{ from: 0, to: was.length, start: 0, end: now.length }] : edits;
}

/**
 * The words of both lines, in order: those that stayed without a mark, and at one place what was
 * taken out before what was put in. No two pieces of a kind stand side by side.
 */
export function wordDiff(before: string, after: string): Marked[] {
  const was = wordsOf(before);
  const now = wordsOf(after);
  const parts: Marked[] = [];
  const add = (text: string, mark?: Marked["mark"]) => {
    const words = text.replace(/\s+/g, " ");
    if (!words) return;
    const last = parts[parts.length - 1];
    if (last && last.mark === mark) last.text += words;
    else if (words !== " ") parts.push(mark ? { text: words, mark } : { text: words });
  };

  /** The text around words `from` to `to`, with the spaces on both sides of them. */
  const around = (line: string, words: readonly Word[], from: number, to: number) => line.slice(words[from - 1]?.end ?? words[0]?.start ?? 0, words[to]?.start ?? words[words.length - 1]?.end ?? 0);

  let at = 0;
  for (const { from, to, start, end } of editsBetween(was, now)) {
    if (start > at) add(after.slice(now[at]!.start, now[start - 1]!.end));
    let removed = around(before, was, from, to);
    let added = around(after, now, start, end);
    // A space both of them have there stayed, so it goes with the words beside them.
    if (/^\s/.test(removed) && /^\s/.test(added)) {
      add(" ");
      removed = removed.trimStart();
      added = added.trimStart();
    }
    const behind = /\s$/.test(removed) && /\s$/.test(added);
    add(behind ? removed.trimEnd() : removed, "removed");
    add(behind ? added.trimEnd() : added, "added");
    at = end;
    if (behind) parts.push({ text: " " });
  }
  if (at < now.length) add(after.slice(now[at]!.start, now[now.length - 1]!.end));
  return parts;
}

/** Whether nothing of the old line is left. */
export const isRewritten = (parts: readonly Marked[]) => parts.some((part) => part.mark === "removed") && parts.every((part) => part.mark);

/** A letter can take this many characters: a family of emoji. */
const LETTER = 32;
/** A cut goes back to a space when one is this near, so it stands between two words. */
const NEAR = 24;

/** The start of a text, cut to `room`. */
function head(text: string, room: number): string {
  if (text.length <= room) return text;
  const space = text.slice(0, room + 1).search(/\s\S*$/);
  if (space > room - NEAR) return `${text.slice(0, space).trimEnd()} …`;
  let cut = "";
  for (const letter of segments(text.slice(0, room + LETTER), "grapheme")) {
    if (cut.length + letter.length > room) break;
    cut += letter;
  }
  return `${cut}…`;
}

/** The end of a text, cut to `room`. */
function tail(text: string, room: number): string {
  if (text.length <= room) return text;
  const end = text.slice(-room);
  const space = end.search(/\s/);
  if (space >= 0 && space < NEAR) return `…${end.slice(space)}`;
  let cut = "";
  for (const letter of segments(text.slice(-room - LETTER), "grapheme").reverse()) {
    if (cut.length + letter.length > room) break;
    cut = letter + cut;
  }
  return `…${cut}`;
}

/** What is shown at one place: this much of the new words alone, or half of it for the old ones and half for the new. */
const PLACE = 240;

/** The changed pieces at one place, from the first of them. */
const placeAt = (parts: readonly Marked[], index: number) => (parts[index + 1]?.mark ? parts.slice(index, index + 2) : parts.slice(index, index + 1));
const cutPlace = (place: readonly Marked[]): Marked[] => place.map((part) => ({ ...part, text: head(part.text, PLACE / place.length) }));
const textLength = (parts: readonly Marked[]) => parts.reduce((sum, part) => sum + part.text.length, 0);

/**
 * A long line cut to its changes, with a few words on each side of them and "…" for what is left
 * out. `more` is how many changes there was no room for; the first one is always there.
 */
export function aroundChange(parts: readonly Marked[], { context = 60, room = 320 }: { context?: number; room?: number } = {}): { parts: Marked[]; more: number } {
  if (textLength(parts) <= room) return { parts: [...parts], more: 0 };
  const first = parts.findIndex((part) => part.mark);
  if (first < 0) return { parts: parts.map((part) => ({ text: head(part.text, room) })), more: 0 };
  const shown: Marked[] = first > 0 ? [{ text: tail(parts[0]!.text, context) }] : [];
  for (let index = first; index < parts.length; ) {
    const place = placeAt(parts, index);
    shown.push(...cutPlace(place));
    index += place.length;
    const after = parts[index]?.text;
    if (after === undefined) break;
    const next = placeAt(parts, index + 1);
    const between = after.length <= context * 2 ? after : `${head(after, context)}${tail(after, context).slice(1)}`;
    if (next.length === 0 || textLength(shown) + between.length + textLength(cutPlace(next)) > room) {
      shown.push({ text: head(after, context) });
      return { parts: shown, more: parts.slice(index).filter((part, at, rest) => part.mark && !rest[at - 1]?.mark).length };
    }
    shown.push({ text: between });
    index++;
  }
  return { parts: shown, more: 0 };
}
