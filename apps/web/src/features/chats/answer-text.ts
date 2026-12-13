import { Lexer, type Token, type Tokens } from "marked";
import type { Message } from "@/lib/api/types";
import type { RunState } from "./run-state";

/*
 * What the actions under an agent's answer act on (First Light, "Conversation"): the answer's
 * Markdown for Copy, the same as plain text for the menu's Copy as plain text, and the message
 * Good answer and Bad answer rate. Plain data, so the rules are tested without a browser.
 */

/** A finished answer: its Markdown, its chat, and its message when the chat has it (only then can it be rated). */
export interface Answer {
  text: string;
  chatId: string | null;
  message: Message | null;
}

/**
 * A run's answer, once the run is done: everything the agent wrote that the reader sees, its
 * messages one after another, and its last message. None while it works, for a run that failed
 * (its error card has no actions), when it wrote nothing, or when its last words are hidden from
 * the reader.
 */
export function runAnswer(state: RunState, replies: readonly Message[]): Answer | null {
  if (state.hidden || (state.status !== "finished" && state.status !== "stopped")) return null;
  if (state.lastSeq > 0) {
    const texts = state.blocks.filter((block): block is Extract<RunState["blocks"][number], { kind: "text" }> => block.kind === "text" && (Boolean(block.hidden) || Boolean(block.text.trim())));
    const last = texts.at(-1);
    if (!last || last.hidden) return null;
    const text = texts.flatMap((block) => (block.hidden ? [] : [block.text.trim()])).join("\n\n");
    const message = (last.messageId && replies.find((reply) => reply.id === last.messageId)) || null;
    return { text, chatId: state.run?.chatId ?? message?.chatId ?? null, message };
  }
  // Before its events load, or when they can't be read: its saved messages.
  const saved = replies.filter((reply) => reply.role === "assistant" && (reply.hidden || reply.content.trim()));
  const last = saved.at(-1);
  if (!last || last.hidden) return null;
  return { text: saved.flatMap((reply) => (reply.hidden ? [] : [reply.content.trim()])).join("\n\n"), chatId: last.chatId, message: last };
}

/** An agent's message with no run (an older server's): its own answer, unless it is hidden. */
export function messageAnswer(message: Message): Answer | null {
  if (message.hidden || !message.content.trim()) return null;
  return { text: message.content.trim(), chatId: message.chatId, message };
}

/**
 * Markdown as plain text, for pasting where Markdown would show its marks: emphasis and links
 * keep their words, code its text, lists their bullets and numbers, tables a tab between cells.
 */
export function plainText(markdown: string): string {
  return blocks(Lexer.lex(markdown, { gfm: true }), "\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function blocks(tokens: readonly Token[], between: string): string {
  const parts: string[] = [];
  for (const token of tokens) {
    switch (token.type) {
      case "space":
      case "hr":
        break;
      case "heading":
      case "paragraph":
        parts.push(inline((token as Tokens.Heading | Tokens.Paragraph).tokens));
        break;
      case "text": {
        const text = token as Tokens.Text;
        parts.push(text.tokens ? inline(text.tokens) : text.text);
        break;
      }
      case "code":
        parts.push((token as Tokens.Code).text);
        break;
      case "blockquote":
        parts.push(blocks((token as Tokens.Blockquote).tokens, "\n\n"));
        break;
      case "list": {
        const list = token as Tokens.List;
        const first = Number(list.start) || 1;
        parts.push(
          list.items
            .map((item, index) => `${list.ordered ? `${first + index}.` : "-"} ${blocks(item.tokens, "\n").replace(/\n/g, "\n  ")}`)
            .join("\n"),
        );
        break;
      }
      case "table": {
        const table = token as Tokens.Table;
        const row = (cells: readonly Tokens.TableCell[]) => cells.map((cell) => inline(cell.tokens)).join("\t");
        parts.push([row(table.header), ...table.rows.map(row)].join("\n"));
        break;
      }
      case "html":
        parts.push(stripTags((token as Tokens.HTML).text));
        break;
      default:
        parts.push(token.raw.trim());
    }
  }
  return parts.filter(Boolean).join(between);
}

function inline(tokens: readonly Token[] | undefined): string {
  return (tokens ?? [])
    .map((token) => {
      switch (token.type) {
        case "strong":
        case "em":
        case "del":
        case "link":
          return inline((token as Tokens.Strong).tokens);
        case "text": {
          const text = token as Tokens.Text;
          return text.tokens ? inline(text.tokens) : text.text;
        }
        case "image":
        case "codespan":
        case "escape":
          return (token as Tokens.Codespan).text;
        case "br":
          return "\n";
        case "html":
          return stripTags((token as Tokens.HTML).text);
        default:
          return token.raw;
      }
    })
    .join("");
}

const stripTags = (html: string) => html.replace(/<[^>]*>/g, "");
