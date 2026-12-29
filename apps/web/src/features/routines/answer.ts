import { Lexer, type Token, type Tokens } from "marked";
import type { Message } from "@/lib/api/types";
import { plainText } from "@/features/chats/answer-text";
import { firstWords } from "./instruction-text";

/*
 * What a run wrote, in the pieces its routine's page shows and a person can point at: each paragraph,
 * each item of a list, each row of a table. Plain functions over its Markdown, tested on their own.
 */

export interface AnswerBlock {
  /** Its place among all the pieces. */
  id: string;
  /** Its Markdown. A table's row: its cells. */
  text: string;
  /** What to call it: the bold words it starts with, else its first ones. */
  label: string;
}

export type AnswerPiece =
  /** `isRow`: it is an item of a list. `number`: its own, in a list that has them. */
  | ({ kind: "text"; isHeading: boolean; isRow: boolean; number: string | null } & AnswerBlock)
  | { kind: "table"; head: string[]; rows: Array<AnswerBlock & { cells: string[] }> };

/** The words a run ended with, among its messages: the last thing it said itself. Null when it said nothing. */
export function lastWords(messages: readonly Message[]): Message | null {
  return messages.findLast((message) => message.role === "assistant" && message.source !== "report" && (message.hidden || message.content.trim())) ?? null;
}

export function answerPieces(markdown: string): AnswerPiece[] {
  const tokens = Lexer.lex(markdown, { gfm: true });
  // What `[a link][1]` leads to stands somewhere else in the text.
  const places = tokens.flatMap((token) => (token.type === "def" ? [token.raw.trim()] : [])).join("\n");
  const drawn = (text: string) => (places && /\]\s?\[|\[[^\]]+\](?!\()/.test(text) ? `${text}\n\n${places}` : text);
  const pieces: AnswerPiece[] = [];
  let count = 0;
  const block = (text: string, label: string): AnswerBlock => ({ id: String(count++), text: drawn(text), label });

  for (const token of tokens) {
    switch (token.type) {
      case "space":
      case "hr":
      case "html":
      case "def":
        break;
      case "list": {
        const { items, ordered, start } = token as Tokens.List;
        items.forEach((item, index) => {
          // A box to tick is drawn by its item.
          const text = item.task ? item.raw.trim() : item.text.trim();
          if (!text) return;
          pieces.push({ kind: "text", isHeading: false, isRow: true, number: ordered && !item.task ? `${(Number(start) || 1) + index}.` : null, ...block(text, labelOf(item.tokens, item.text)) });
        });
        break;
      }
      case "table": {
        const { header, rows } = token as Tokens.Table;
        pieces.push({
          kind: "table",
          head: header.map((cell) => drawn(cell.text)),
          rows: rows.map((row) => {
            const cells = row.map((cell) => cell.text);
            return { ...block(cells.filter(Boolean).join(" | "), firstWords(plainText(cells.find((cell) => cell.trim()) ?? "")) || "A row"), cells: cells.map(drawn) };
          }),
        });
        break;
      }
      case "code": {
        const { lang, text } = token as Tokens.Code;
        // An app's record is drawn as a card, and its text is data.
        pieces.push({ kind: "text", isHeading: false, isRow: false, number: null, ...block(token.raw.trim(), /^record\b/.test(lang ?? "") ? "A record" : firstWords(text) || "Code") });
        break;
      }
      default: {
        const text = token.raw.trim();
        if (text) pieces.push({ kind: "text", isHeading: token.type === "heading", isRow: false, number: null, ...block(text, labelOf([token], text)) });
      }
    }
  }
  return pieces;
}

/** "**Kestrel**: the list is slow" is "Kestrel". */
function labelOf(tokens: readonly Token[], text: string): string {
  const bold = boldStart(tokens);
  const words = bold && plainText(bold).replace(/[\s:.,;–-]+$/, "");
  return firstWords(words || plainText(text)) || "This part";
}

function boldStart(tokens: readonly Token[]): string | null {
  const first = tokens.find((token) => token.type !== "checkbox" && token.raw.trim());
  if (!first) return null;
  if (first.type === "strong") return first.raw;
  return first.type === "paragraph" || first.type === "text" ? boldStart((first as Tokens.Paragraph).tokens ?? []) : null;
}
