/*
 * Where a transcript goes in the composer's text (contracts/product-api.md, "Dictation"): at the
 * caret, in place of a selection, with a space before it when it would run into a word and one
 * after when a word follows. The composer (stream A) calls this from `onText`.
 */

const WORD = /[\p{L}\p{N}]/u;
/** A transcript that starts with these needs no space before it: "word," not "word ,". */
const JOINS_BEFORE = /^[\s.,;:!?)\]}'"’”…-]/u;
/** After these the transcript needs no space either: "(word", "@name". Straight quotes open and close, so they get the space. */
const OPENS = /[([{‘“/@#]/u;

export function insertDictation(value: string, selectionStart: number, selectionEnd: number, text: string): { value: string; caret: number } {
  const start = clamp(Math.min(selectionStart, selectionEnd), value.length);
  const end = clamp(Math.max(selectionStart, selectionEnd), value.length);
  const transcript = text.replace(/\s+/g, " ").trim();
  if (!transcript) return { value, caret: end };
  const before = value.slice(0, start);
  const after = value.slice(end);
  const previous = before.slice(-1);
  const next = after.charAt(0);
  const spaceBefore = before.length > 0 && !/\s/.test(previous) && !OPENS.test(previous) && !JOINS_BEFORE.test(transcript) ? " " : "";
  const spaceAfter = next && WORD.test(next) ? " " : "";
  const inserted = `${spaceBefore}${transcript}${spaceAfter}`;
  return { value: `${before}${inserted}${after}`, caret: before.length + inserted.length };
}

const clamp = (index: number, length: number) => (Number.isFinite(index) ? Math.min(Math.max(0, Math.floor(index)), length) : length);
