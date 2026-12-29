import type { ReactNode } from "react";
import type { CommandEntry, PaletteFilters } from "@/shell/commands";
import { isSearchable, isSearchKind, type SearchKind, type SearchResult } from "./api";
import { readsLikeQuestion } from "./question";
import { highlight, KIND_LABELS, resultTitle } from "./search-state";

/*
 * Search in the ⌘K palette without React (./palette.tsx draws it): which row a result is, when
 * the Ask row shows, what the filter chips allow, when the preview shows and when a query is kept
 * as a recent search. What a row says at its right is in ./row-facts.ts. Plain functions, so the
 * tests need no DOM.
 */

/** The window is this wide or wider: the palette has room for a preview beside its rows. */
export const PREVIEW_MIN_WIDTH = 960;

/** How long typing rests before the API is asked. */
export const SEARCH_DEBOUNCE_MS = 150;

/**
 * A result's row id. It matches the palette's own rows (`file:<node>`, `chat:<id>`, `task:MKT-12`),
 * so a result the palette lists already keeps its place. A task file without an ID is its file.
 */
export function resultEntryId(result: Pick<SearchResult, "kind" | "nodeId" | "chatId" | "taskId">): string {
  if (result.kind === "chat") return `chat:${result.chatId}`;
  if (result.kind === "task" && result.taskId) return `task:${result.taskId}`;
  return `file:${result.nodeId}`;
}

/** The words of a title that start with a query word, as the palette's semibold ranges. */
export function titleRanges(title: string, words: readonly string[]): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  let at = 0;
  for (const part of highlight(title, words)) {
    if (part.hit) ranges.push([at, at + part.text.length]);
    at += part.text.length;
  }
  return ranges;
}

/**
 * Whether a result found for what was typed a moment ago can still be meant by what is typed now: one of
 * the words begins one of its own. The others go at once, before the new ones come, so ↵ never opens
 * something that has nothing to do with the words in the field.
 */
export function stillFits(result: Pick<SearchResult, "kind" | "title" | "path" | "taskId" | "snippet">, words: readonly string[]): boolean {
  const text = [resultTitle(result), result.title, result.path, result.taskId, ...result.snippet.map((part) => part.text)].filter(Boolean).join(" ");
  return highlight(text, words).some((part) => part.hit);
}

/**
 * The Ask row at the top ("Ask Otterflo about export", ⇧↵): while the query can be searched and the
 * answer showing, if any, is for another one. It takes ↵ (the first highlight) only when the query
 * reads like a question; otherwise ↵ still opens the first result, and ↑ or ⇧↵ reaches the row.
 */
export function askRow(query: string, answeredQuery: string | null): { label: string; question: string; passive: boolean } | null {
  const question = query.trim();
  if (!isSearchable(question) || question === answeredQuery) return null;
  const asks = readsLikeQuestion(question);
  return { label: `${asks ? "Ask Otterflo:" : "Ask Otterflo about"} ${question}`, question, passive: !asks };
}

/** The Ask row as the palette lists it: ⇧↵ from anywhere in the palette, and it runs in place. */
export function askEntry(query: string, answeredQuery: string | null, ask: (question: string) => void, icon?: ReactNode): CommandEntry | null {
  const row = askRow(query, answeredQuery);
  if (!row) return null;
  return {
    id: "search:ask",
    label: row.label,
    highlight: [[row.label.length - row.question.length, row.label.length]],
    icon,
    meta: "Answer with sources",
    shortcut: "shift+enter",
    tall: true,
    offer: true,
    keepOpen: true,
    passive: row.passive,
    run: () => ask(row.question),
  };
}

/** Whether a question is asked on its own once typing rests: it reads like one, and wasn't asked already. */
export function asksOnItsOwn(question: string, asked: string | null): boolean {
  const trimmed = question.trim();
  return isSearchable(trimmed) && readsLikeQuestion(trimmed) && trimmed !== asked;
}

/** A kind chip picked: Chats leave the teamspace (no chat is in one). Picking the one that's on turns it off. */
export function withKind(filters: PaletteFilters, kind: SearchKind | null): PaletteFilters {
  const next = filters.kind === kind ? null : kind;
  return { kind: next, team: next === "chat" ? null : filters.team };
}

/** A teamspace picked: chats aren't in one, so the Chats chip goes off. */
export function withTeam(filters: PaletteFilters, team: string | null): PaletteFilters {
  return { kind: team && filters.kind === "chat" ? null : filters.kind, team };
}

/** The kind the filters name, when it's one search knows. */
export function filterKind(filters: PaletteFilters): SearchKind | null {
  return isSearchKind(filters.kind) ? filters.kind : null;
}

/** What the palette says when nothing matches with a filter on, or before anything is typed. */
export function emptyLine(query: string, kind: SearchKind | null, teamName: string | null): string {
  const what = kind ? KIND_LABELS[kind].toLowerCase() : "files, tasks and chats";
  const where = teamName ? ` in ${teamName}` : "";
  const q = query.trim();
  if (!q) return `Type to search ${what}${where}`;
  if (!isSearchable(q)) return "Type a word or a number: punctuation on its own finds nothing.";
  const nothing = `No ${kind ? what : "files, tasks or chats"}${where} match “${q}”`;
  // Their own words may stand in one of them (contracts/search.md: what is Private isn't read for search).
  return teamName || (kind && kind !== "file") ? nothing : `${nothing}. Private files are found by their name only.`;
}

/**
 * Whether the preview shows beside the rows: the window is wide enough, something is typed, and
 * it's wanted (the person's toggle, on from the start when the palette opened to search; until
 * they choose, on while an answer shows).
 */
export function previewShows(input: { wide: boolean; query: string; wanted: boolean }): boolean {
  return input.wide && input.query.trim().length > 0 && input.wanted;
}

/** Opening a row keeps the query as a recent search when the row opened something and the query is one. */
export function remembersQuery(entry: Pick<CommandEntry, "opens" | "keepOpen">, query: string): boolean {
  return Boolean(entry.opens) && !entry.keepOpen && isSearchable(query);
}
