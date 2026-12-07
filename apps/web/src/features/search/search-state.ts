import { displayNameAt } from "@/features/files/display-name";
import { isSearchKind, type SearchKind, type SearchResult, type TextPart } from "./api";

/*
 * The Search page's logic without React (W45): its address, how results group by kind, how the
 * keys move through them, and how titles and places read.
 */

/** The search box's id: ⌘⇧F puts the cursor back in it. */
export const SEARCH_INPUT_ID = "search-input";

/** Search from anywhere. */
export const SEARCH_HOTKEY = "mod+shift+f";

/** `/search?q=&kind=&team=`, and `ask=1` from ⌘K's "Ask about …": answer the query once it opens. */
export interface SearchAddress {
  q?: string;
  kind?: SearchKind;
  team?: string;
  ask?: boolean;
}

export function validateSearchAddress(search: Record<string, unknown>): SearchAddress {
  const q = typeof search.q === "string" ? search.q.slice(0, 200) : "";
  return {
    q: q.trim() ? q : undefined,
    kind: isSearchKind(search.kind) ? search.kind : undefined,
    team: typeof search.team === "string" && search.team ? search.team : undefined,
    ask: search.ask === true || search.ask === 1 || search.ask === "1" || search.ask === "true" ? true : undefined,
  };
}

/** The groups of Everything, in the board's order. A team leaves chats out: no chat is in a team. */
export function groupKinds(team: string | null | undefined): SearchKind[] {
  return team ? ["file", "task"] : ["file", "chat", "task"];
}

export const KIND_LABELS: Record<SearchKind, string> = { file: "Files", chat: "Chats", task: "Tasks" };

/** "Show all" keys: ⌘1 files, ⌘2 chats, ⌘3 tasks, as on the board. */
export const KIND_SHORTCUTS: Record<SearchKind, string> = { file: "mod+1", chat: "mod+2", task: "mod+3" };

/** How many results each group of Everything shows. */
export const PER_GROUP = 5;

export interface ResultGroup {
  kind: SearchKind;
  results: SearchResult[];
  /** More than the group shows: "Show all" opens the kind on its own. */
  more: boolean;
}

/**
 * Everything's groups from one page per kind (each asked for one more than it shows). Empty
 * groups are left out.
 */
export function buildGroups(pages: ReadonlyArray<{ kind: SearchKind; results: readonly SearchResult[]; nextCursor: string | null } | null>): ResultGroup[] {
  const groups: ResultGroup[] = [];
  for (const page of pages) {
    if (!page || page.results.length === 0) continue;
    groups.push({
      kind: page.kind,
      results: page.results.slice(0, PER_GROUP),
      more: page.results.length > PER_GROUP || page.nextCursor !== null,
    });
  }
  return groups;
}

/** A stable key for a result, for selection and React. */
export function resultKey(result: Pick<SearchResult, "kind" | "nodeId" | "chatId">): string {
  return result.kind === "chat" ? `chat:${result.chatId}` : `${result.kind}:${result.nodeId}`;
}

/**
 * The pages of one kind, in order, as one list. A thing that changed between two pages can come
 * twice: it keeps its first place.
 */
export function mergePages(pages: ReadonlyArray<{ results: readonly SearchResult[] }>): SearchResult[] {
  const results: SearchResult[] = [];
  const seen = new Set<string>();
  for (const page of pages) {
    for (const result of page.results) {
      const key = resultKey(result);
      if (seen.has(key)) continue;
      seen.add(key);
      results.push(result);
    }
  }
  return results;
}

/** The rows in the order the keys move through them, with the group each starts. */
export function flattenGroups(groups: readonly ResultGroup[]): { rows: SearchResult[]; groupStarts: number[] } {
  const rows: SearchResult[] = [];
  const groupStarts: number[] = [];
  for (const group of groups) {
    groupStarts.push(rows.length);
    rows.push(...group.results);
  }
  return { rows, groupStarts };
}

/** ↑ and ↓: one row, stopping at the ends. -1 means nothing is selected yet. */
export function moveSelection(index: number, delta: number, count: number): number {
  if (count === 0) return -1;
  if (index < 0) return delta > 0 ? 0 : count - 1;
  return Math.min(count - 1, Math.max(0, index + delta));
}

/** Tab and ⇧Tab: the first row of the next (or previous) group, round to the first (or last). */
export function nextGroupStart(index: number, groupStarts: readonly number[], count: number, backwards = false): number {
  if (count === 0 || groupStarts.length === 0) return -1;
  const current = Math.max(0, groupStarts.filter((start) => start <= Math.max(index, 0)).length - 1);
  const next = backwards ? (current - 1 + groupStarts.length) % groupStarts.length : (current + 1) % groupStarts.length;
  return groupStarts[next]!;
}

/** The query's words, as the API reads them: runs of letters, digits and marks, in lower case. */
export function queryWords(q: string): string[] {
  return [...new Set((q.toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) ?? []).map((word) => word.slice(0, 64)))];
}

/**
 * A title cut into parts, the words that start with one of the query's words marked as hits,
 * as the API marks them in snippets: `churn-report.md` for "churn" is `churn` (hit) and
 * `-report.md`.
 */
export function highlight(text: string, words: readonly string[]): TextPart[] {
  if (!text) return [];
  if (words.length === 0) return [{ text }];
  const parts: TextPart[] = [];
  const push = (piece: string, hit: boolean) => {
    const last = parts[parts.length - 1];
    if (last && Boolean(last.hit) === hit) last.text += piece;
    else parts.push(hit ? { text: piece, hit: true } : { text: piece });
  };
  const pattern = /[\p{L}\p{N}\p{M}]+/gu;
  let at = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index;
    if (start > at) push(text.slice(at, start), false);
    const word = match[0];
    const lower = word.toLowerCase();
    push(word, words.some((query) => lower.startsWith(query)));
    at = start + word.length;
  }
  if (at < text.length) push(text.slice(at), false);
  return parts;
}

/** Where a file sits, without its own name: `/Customer data/Reports/churn.md` is "Customer data / Reports". */
export function folderLabel(path: string | null): string {
  if (!path) return "";
  const parts = path.split("/").filter(Boolean);
  return parts.slice(0, -1).join(" / ");
}

/**
 * A title to show: a chat without one is "New chat"; a file falls back to the last part of its
 * path. Files read as Files shows them (W74): pages without ".md", a project.md as its project.
 */
export function resultTitle(result: Pick<SearchResult, "kind" | "title" | "path">): string {
  if (result.kind === "file") {
    const name = result.title ?? result.path?.split("/").filter(Boolean).pop();
    return name ? displayNameAt(name, result.path) : "Untitled";
  }
  if (result.title) return result.title;
  if (result.kind === "chat") return "New chat";
  return result.path?.split("/").filter(Boolean).pop() ?? "Untitled";
}

/**
 * Whether the result's second line shows its snippet. A hit only in a file's name or a title
 * is in the title already.
 */
export function showsSnippet(result: Pick<SearchResult, "matchedIn" | "snippet">): boolean {
  return result.snippet.length > 0 && result.matchedIn !== "name" && result.matchedIn !== "title";
}

const TIME = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
const MONTH_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const MONTH_DAY_YEAR = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

/** When it last changed, at a row's right edge: "9:45" today, "Nov 19", "Nov 19, 2025" in another year. */
export function changedLabel(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  if (date.toDateString() === now.toDateString()) return TIME.format(date);
  return date.getFullYear() === now.getFullYear() ? MONTH_DAY.format(date) : MONTH_DAY_YEAR.format(date);
}

/** Recent searches: the newest first, without repeats (in any letter case), at most `max`. */
export function addRecent(list: readonly string[], query: string, max = 5): string[] {
  const trimmed = query.trim();
  if (!trimmed) return [...list].slice(0, max);
  const key = trimmed.toLowerCase();
  return [trimmed, ...list.filter((item) => item.trim().toLowerCase() !== key)].slice(0, max);
}

/** Where a result opens: a task on its page, a file in the workbench, a chat in Chats. */
export type ResultTarget = { to: "task"; taskId: string } | { to: "file"; nodeId: string } | { to: "chat"; chatId: string } | null;

export function resultTarget(result: Pick<SearchResult, "kind" | "taskId" | "nodeId" | "chatId">): ResultTarget {
  if (result.kind === "chat") return result.chatId ? { to: "chat", chatId: result.chatId } : null;
  // A task file without an ID opens as the file it is.
  if (result.kind === "task" && result.taskId) return { to: "task", taskId: result.taskId };
  return result.nodeId ? { to: "file", nodeId: result.nodeId } : null;
}
