/*
 * "@" in the composer: the name typed after it finds files, and picking one turns the text into
 * a file chip on the message (Paper board 05, Composer: "Files ride along as chips").
 */

export interface Mention {
  /** Where the "@" is. */
  start: number;
  /** The caret: the end of what was typed after the "@". */
  end: number;
  query: string;
}

const MAX_QUERY = 80;

/**
 * The mention being typed at the caret: an "@" at the start of the text or after a space, then
 * the characters up to the caret, with no space among them.
 */
export function mentionAt(text: string, caret: number): Mention | null {
  if (caret < 1 || caret > text.length) return null;
  for (let index = caret - 1; index >= 0 && caret - index <= MAX_QUERY + 1; index--) {
    const char = text[index]!;
    if (char === "@") {
      const before = index === 0 ? "" : text[index - 1]!;
      if (before && !/\s/.test(before)) return null;
      return { start: index, end: caret, query: text.slice(index + 1, caret) };
    }
    if (/\s/.test(char)) return null;
  }
  return null;
}

/** Takes the "@query" out of the text once a file is picked; the caret goes where it was. */
export function removeMention(text: string, mention: Mention): { text: string; caret: number } {
  const before = text.slice(0, mention.start);
  let after = text.slice(mention.end);
  // Don't leave two spaces where the mention was.
  if (before.endsWith(" ") && after.startsWith(" ")) after = after.slice(1);
  return { text: before + after, caret: before.length };
}
