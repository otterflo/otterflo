/*
 * A text that goes out, in the pieces a person reads it in and can point at: its paragraphs, and each
 * line of a list. The pieces are the text letter for letter, the empty lines between them counted, so
 * what a card shows is what is sent.
 */

export interface Paragraph {
  text: string;
  /** The empty lines before it. */
  gap: number;
}

const LIST_LINE = /^\s*(?:[-*+•‣◦–]|\d{1,3}[.)])\s/;

export function paragraphs(text: string): Paragraph[] {
  const pieces: Paragraph[] = [];
  let gap = 0;
  let open = false;
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (!line.trim()) {
      gap += 1;
      open = false;
    } else if (open && !LIST_LINE.test(line)) {
      pieces[pieces.length - 1]!.text += `\n${line}`;
    } else {
      pieces.push({ text: line, gap });
      gap = 0;
      open = true;
    }
  }
  return pieces;
}

/** The first words of a text, for a chip: "When you exported your…". */
export function firstWords(text: string, most = 32): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= most) return line;
  const cut = line.slice(0, most + 1);
  const space = cut.lastIndexOf(" ");
  // One long word, a link say, is cut where it is. Never through half of an emoji.
  const words = space > most / 2 ? cut.slice(0, space) : cut.slice(0, most).replace(/[\uD800-\uDBFF]$/, "");
  return `${words.replace(/[\s,;:.–-]+$/, "")}…`;
}

/** What a piece is called: by where it stands, else by its first words. */
export const pieceLabel = (pieces: readonly Paragraph[], at: number): string => (pieces.length > 1 && at === pieces.length - 1 ? "The last line" : firstWords(pieces[at]?.text ?? ""));
