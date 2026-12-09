/*
 * An answer's text as it shows (contracts/search.md, "The stream"): words, and a chip wherever
 * the model cited sources by number, `[1]`, `[1, 3]` or `[1][3]`. The API reads markers the same
 * way (apps/api/src/search-answers/lib/citations.ts). A number with no source shows nothing.
 * While the answer streams, a marker still being written waits, so "[1" never flashes.
 */

/** Words, or the sources a marker cites. */
export type AnswerPiece = { text: string } | { cites: number[] };

const MARKER = /\[(\d{1,3}(?:\s*,\s*\d{1,3}){0,9})\]/g;
/** A marker the stream hasn't finished: `[`, `[1`, `[1, ` at the very end. */
const OPEN_MARKER = /\[[\d,\s]{0,40}$/;
/** A list item's `- ` or `* ` at the start of a line. */
const BULLET = /(^|\n)[ \t]*[-*][ \t]+(?=\S)/g;

/** The answer in pieces. `streaming`: hold back a marker still being written at the end. */
export function answerPieces(text: string, count: number, streaming = false): AnswerPiece[] {
  // Asked for plain sentences, a model may still answer in a list: its items read as bullets, not dashes.
  const shown = (streaming ? text.replace(OPEN_MARKER, "") : text).replace(BULLET, "$1• ");
  const pieces: AnswerPiece[] = [];
  let at = 0;
  for (const match of shown.matchAll(MARKER)) {
    const cites = [...new Set(match[1]!.split(",").map((value) => Number(value.trim())))].filter((n) => Number.isInteger(n) && n >= 1 && n <= count);
    pushText(pieces, shown.slice(at, match.index));
    if (cites.length) {
      const last = pieces.at(-1);
      // `[1][3]` is one place citing two sources.
      if (last && "cites" in last) last.cites.push(...cites.filter((n) => !last.cites.includes(n)));
      else pieces.push({ cites });
    }
    at = match.index + match[0].length;
  }
  pushText(pieces, shown.slice(at));
  return pieces;
}

/** Text, without Markdown's bold marks (the answer is asked for plain sentences) and no space before a chip's punctuation. */
function pushText(pieces: AnswerPiece[], text: string) {
  const clean = text.replace(/\*\*|__/g, "");
  if (!clean) return;
  const last = pieces.at(-1);
  // A dropped marker leaves no space before the punctuation after it.
  if (last && "text" in last) last.text = /^[.,;:!?]/.test(clean) ? last.text.replace(/[ \t]+$/, "") + clean : last.text + clean;
  else pieces.push({ text: clean });
}

/** The sources an answer cites, each once, in the order it first cites them. */
export function citedSources(text: string, count: number): number[] {
  const cited: number[] = [];
  for (const piece of answerPieces(text, count)) {
    if ("cites" in piece) for (const n of piece.cites) if (!cited.includes(n)) cited.push(n);
  }
  return cited;
}

/** "Read 3 files and 1 task": what an answer read, by kind, in the order they come. */
export function readSummary(kinds: readonly string[], done: boolean): string {
  const names: Record<string, [string, string]> = { file: ["file", "files"], task: ["task", "tasks"], chat: ["chat", "chats"], person: ["person", "people"] };
  const counts = new Map<string, number>();
  for (const kind of kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  const parts = [...counts].map(([kind, count]) => `${count} ${(names[kind] ?? ["source", "sources"])[count === 1 ? 0 : 1]}`);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : (parts[0] ?? "nothing");
  return `${done ? "Read" : "Reading"} ${list}`;
}
