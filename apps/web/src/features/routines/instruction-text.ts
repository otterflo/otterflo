import { joinPieces, linePieces, mergeUnits } from "@/features/changes/merge-units";

/*
 * A routine's instructions as text: the blocks its page draws, one for each line, and what becomes of
 * them when two people write in them at once. Plain functions, tested on their own.
 */

export interface TextBlock {
  /** Its Markdown, without the space in front. */
  text: string;
  /** Its lines, by their number from 1. */
  from: number;
  to: number;
  /** Where it begins in the whole text. */
  start: number;
  /** How many characters stand in front of it: a list in a list. */
  indent: number;
  /** It goes on right under the one before it, where the text has paragraphs too. */
  joined: boolean;
}

const LINE_END = /\r\n|\n|\r/g;
const FENCE = /^(`{3,}|~{3,})/;

/** One block a line. A block of code and a table stay in one piece, or they wouldn't be one. */
export function textBlocks(text: string): TextBlock[] {
  const lines = text.split(LINE_END);
  const ends = [0, ...[...text.matchAll(LINE_END)].map((end) => end.index + end[0].length)];
  const blocks: TextBlock[] = [];
  let blank = false;
  let isMixed = { apart: false, joined: false };
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at]!;
    const words = line.trimStart();
    if (!words.trim()) {
      blank = true;
      continue;
    }
    let end = at;
    const fence = FENCE.exec(words)?.[1];
    if (fence) {
      while (end + 1 < lines.length && !(end > at && lines[end]!.trim().startsWith(fence))) end++;
    } else if (words.startsWith("|")) {
      while (lines[end + 1]?.trimStart().startsWith("|")) end++;
    }
    const joined = blocks.length > 0 && !blank;
    if (blocks.length > 0) isMixed = { apart: isMixed.apart || blank, joined: isMixed.joined || joined };
    const indent = line.length - words.length;
    blocks.push({ text: [words, ...lines.slice(at + 1, end + 1)].join("\n").trimEnd(), from: at + 1, to: end + 1, start: ends[at]! + indent, indent, joined });
    blank = false;
    at = end;
  }
  // Where every line stands the same way from the next, they are all paragraphs.
  return isMixed.apart && isMixed.joined ? blocks : blocks.map((block) => ({ ...block, joined: false }));
}

/**
 * Where a place in a block as it is drawn lies in its Markdown, whose marks aren't drawn: how many of the
 * drawn characters stand before it, and how many of the Markdown's. Null when what is drawn isn't all in it.
 */
export function placeInText(text: string, drawn: string, place: number): number | null {
  const isSpace = (letter: string | undefined) => letter !== undefined && /\s/.test(letter);
  let at = 0;
  let found = 0;
  for (let index = 0; index < drawn.length; index++) {
    if (isSpace(drawn[index])) {
      if (index >= place) continue;
      while (isSpace(text[at])) at++;
      found = at;
      continue;
    }
    at = text.indexOf(drawn[index]!, at) + 1;
    if (at === 0) return null;
    if (index < place) found = at;
  }
  return found;
}

/** Its first words, for naming a line where only its name fits. */
export function firstWords(text: string, most = 40): string {
  const words = text
    .replace(/^(?:#{1,6}|[-*+]|\d+[.)]|>)\s+/, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (words.length <= most) return words;
  const cut = words.slice(0, most + 1);
  const end = cut.lastIndexOf(" ");
  return `${cut.slice(0, end > most / 2 ? end : most).replace(/[\s.,;:!?]+$/, "")}…`;
}

/**
 * What someone wrote, on top of what others wrote in the same text meanwhile. Null when both changed the
 * same lines: only a person can say which stay.
 */
export function mergedText(base: string, mine: string, theirs: string): string | null {
  if (theirs === base || mine === theirs) return mine;
  if (mine === base) return theirs;
  const merged = mergeUnits(linePieces(base), linePieces(mine), linePieces(theirs), { between: () => "\n" });
  return merged && joinPieces(merged);
}
