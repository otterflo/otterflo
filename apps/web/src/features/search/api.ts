import { api } from "@/lib/api";

/*
 * Search (contracts/search.md): `GET /v1/workspaces/:id/search`. One result per file, task or
 * chat the person may open, best match first. The API never says how many there are, or how
 * many were left out, so nothing here counts them.
 */

export const SEARCH_KINDS = ["file", "chat", "task"] as const;
export type SearchKind = (typeof SEARCH_KINDS)[number];

/** A piece of a snippet or a title: `hit` marks the words that matched. Rendered as text, never as HTML. */
export interface TextPart {
  text: string;
  hit?: boolean;
}

export interface SearchResult {
  kind: SearchKind;
  /**
   * Set here, not by the API: a file result that stands for its design or its skill, a project.md
   * for its project, a memory file for its place's memory (./result-items.ts).
   */
  item?: "design" | "skill" | "project" | "memory";
  /** Set with `item`: the node whose icon it shows (a project's folder). */
  iconNode?: string;
  /** A file's name, a task's or chat's title; null for a chat without one ("New chat"). */
  title: string | null;
  /** Files and tasks: `/Marketing/plan.md`. */
  path: string | null;
  /** Files and tasks: the file's node. */
  nodeId: string | null;
  /** Tasks: `MKT-12`, or null for a task file without an ID. */
  taskId: string | null;
  chatId: string | null;
  /** Chats: the message the best hit is in. */
  messageId: string | null;
  /** Tasks: the comment the best hit is in. */
  commentId: string | null;
  /** Files and tasks: the team whose folder holds it. */
  teamId: string | null;
  /** Tasks: the status on the board. */
  status: string | null;
  /** Where the best hit is: `name`, `path`, `content`, `title`, `description`, `comment` or `message`. */
  matchedIn: string;
  snippet: TextPart[];
  updatedAt: string;
}

export interface SearchPage {
  results: SearchResult[];
  nextCursor: string | null;
}

export interface SearchParams {
  q: string;
  kind?: SearchKind | readonly SearchKind[];
  team?: string;
  limit?: number;
  cursor?: string;
}

type Data = Record<string, unknown>;
const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

export const isSearchKind = (value: unknown): value is SearchKind => typeof value === "string" && (SEARCH_KINDS as readonly string[]).includes(value);

function parseParts(value: unknown): TextPart[] {
  if (!Array.isArray(value)) return [];
  const parts: TextPart[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const text = (item as Data).text;
    if (typeof text !== "string" || !text) continue;
    parts.push((item as Data).hit === true ? { text, hit: true } : { text });
  }
  return parts;
}

/** One result as the API sends it, or null when it isn't one the app can open. */
export function parseSearchResult(value: unknown): SearchResult | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Data;
  if (!isSearchKind(data.kind)) return null;
  const result: SearchResult = {
    kind: data.kind,
    title: str(data.title),
    path: str(data.path),
    nodeId: str(data.nodeId),
    taskId: str(data.taskId),
    chatId: str(data.chatId),
    messageId: str(data.messageId),
    commentId: str(data.commentId),
    teamId: str(data.teamId),
    status: str(data.status),
    matchedIn: str(data.matchedIn) ?? "",
    snippet: parseParts(data.snippet),
    updatedAt: str(data.updatedAt) ?? "",
  };
  // Nothing to open: a chat needs its id, a file or task its node.
  if (result.kind === "chat" ? !result.chatId : !result.nodeId) return null;
  return result;
}

export function parseSearchPage(value: unknown): SearchPage {
  const data = value && typeof value === "object" ? (value as Data) : {};
  const results = Array.isArray(data.results) ? data.results.map(parseSearchResult).filter((item): item is SearchResult => item !== null) : [];
  return { results, nextCursor: str(data.nextCursor) };
}

/**
 * Whether the API can search this text: it needs a letter or a digit (anything else is
 * punctuation, and the API answers 400), and at most 200 characters.
 */
export function isSearchable(q: string): boolean {
  const trimmed = q.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_QUERY_CHARS && /[\p{L}\p{N}]/u.test(trimmed);
}

export const MAX_QUERY_CHARS = 200;

/** The query string for a search. Exported for tests. */
export function searchQueryString(params: SearchParams): string {
  const query = new URLSearchParams({ q: params.q.trim() });
  const kinds = params.kind === undefined ? [] : typeof params.kind === "string" ? [params.kind] : [...params.kind];
  if (kinds.length && kinds.length < SEARCH_KINDS.length) query.set("kind", kinds.join(","));
  if (params.team) query.set("team", params.team);
  if (params.limit) query.set("limit", String(Math.min(Math.max(Math.round(params.limit), 1), 50)));
  if (params.cursor) query.set("cursor", params.cursor);
  return query.toString();
}

export const searchApi = {
  search: async (workspaceId: string, params: SearchParams): Promise<SearchPage> =>
    parseSearchPage(await api.request<unknown>("GET", `/v1/workspaces/${encodeURIComponent(workspaceId)}/search?${searchQueryString(params)}`)),
};

export const searchKeys = {
  all: (workspaceId: string) => ["workspaces", workspaceId, "search"] as const,
  group: (workspaceId: string, q: string, kind: SearchKind, team: string | null) => ["workspaces", workspaceId, "search", "group", q, kind, team ?? "all"] as const,
  list: (workspaceId: string, q: string, kind: SearchKind, team: string | null) => ["workspaces", workspaceId, "search", "list", q, kind, team ?? "all"] as const,
};
