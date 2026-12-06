import { env } from "@/env";
import { api } from "@/lib/api";
import { ApiError, errorFromResponse, networkError } from "@/lib/http/errors";
import { SseParser } from "@/features/chats/sse";

/*
 * Answers in Search (contracts/search.md, "Answers"): `POST /v1/workspaces/:id/search/answers`,
 * read as server-sent events over `fetch`, as the run stream is. Refusals come back as errors
 * before any event (no model, a spent budget); closing the stream (aborting) cancels the answer.
 */

export const ANSWER_SOURCE_KINDS = ["file", "task", "chat", "person"] as const;
export type AnswerSourceKind = (typeof ANSWER_SOURCE_KINDS)[number];

/** Something the answer read, by the number it cites it with. */
export interface AnswerSource {
  n: number;
  kind: AnswerSourceKind;
  title: string;
  path: string | null;
  nodeId: string | null;
  taskId: string | null;
  chatId: string | null;
  messageId: string | null;
  commentId: string | null;
  userId: string | null;
  teamId: string | null;
  status: string | null;
  /** The passage the model read: readable text, at most 800 characters. */
  passage: string;
  updatedAt: string | null;
}

export type AnswerEvent =
  | { type: "answer.started"; answerId: string; parentId: string | null; sources: AnswerSource[] }
  | { type: "answer.delta"; text: string }
  | { type: "answer.completed"; answerId: string; text: string; citations: number[] }
  | { type: "answer.failed"; code: string; message: string }
  | { type: "answer.none"; message: string };

type Data = Record<string, unknown>;
const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

/** A source as the stream sends it, or null when it isn't one the app can show. */
export function parseAnswerSource(value: unknown): AnswerSource | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Data;
  const kind = data.kind;
  const n = data.n;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 1) return null;
  if (typeof kind !== "string" || !(ANSWER_SOURCE_KINDS as readonly string[]).includes(kind)) return null;
  const source: AnswerSource = {
    n,
    kind: kind as AnswerSourceKind,
    title: str(data.title) ?? "Untitled",
    path: str(data.path),
    nodeId: str(data.nodeId),
    taskId: str(data.taskId),
    chatId: str(data.chatId),
    messageId: str(data.messageId),
    commentId: str(data.commentId),
    userId: str(data.userId),
    teamId: str(data.teamId),
    status: str(data.status),
    passage: typeof data.passage === "string" ? data.passage : "",
    updatedAt: str(data.updatedAt),
  };
  // Something to open: a chat its id, a file or task its node, a person their id.
  const opens = source.kind === "chat" ? source.chatId : source.kind === "person" ? source.userId : source.nodeId;
  return opens ? source : null;
}

/** One server-sent event of an answer, or null for one the app doesn't know. */
export function parseAnswerEvent(event: string, raw: string): AnswerEvent | null {
  let data: Data;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return null;
    data = parsed as Data;
  } catch {
    return null;
  }
  switch (event) {
    case "answer.started":
      return str(data.answerId)
        ? {
            type: event,
            answerId: data.answerId as string,
            parentId: str(data.parentId),
            sources: (Array.isArray(data.sources) ? data.sources : []).map(parseAnswerSource).filter((source): source is AnswerSource => source !== null),
          }
        : null;
    case "answer.delta":
      return typeof data.text === "string" ? { type: event, text: data.text } : null;
    case "answer.completed":
      return str(data.answerId)
        ? {
            type: event,
            answerId: data.answerId as string,
            text: typeof data.text === "string" ? data.text : "",
            citations: Array.isArray(data.citations) ? data.citations.filter((n): n is number => typeof n === "number") : [],
          }
        : null;
    case "answer.failed":
      return { type: event, code: str(data.code) ?? "model_error", message: str(data.message) ?? "The answer stopped. Ask again." };
    case "answer.none":
      return { type: event, message: str(data.message) ?? "Nothing you can open answers this." };
    default:
      return null;
  }
}

export interface AskInput {
  workspaceId: string;
  q: string;
  kind?: string | null;
  team?: string | null;
  parentId?: string | null;
}

/**
 * Asks, and hands each event over as it comes. Throws `ApiError` for a refusal (its `code` and
 * `message` say why) or a network failure; resolves when the stream ends. Aborting `signal`
 * cancels the answer.
 */
export async function streamAnswer(input: AskInput, onEvent: (event: AnswerEvent) => void, signal: AbortSignal, fetchImpl: typeof fetch = (url, init) => globalThis.fetch(url, init)): Promise<void> {
  let response: Response;
  try {
    response = await fetchImpl(`${env.apiUrl.replace(/\/+$/, "")}/v1/workspaces/${encodeURIComponent(input.workspaceId)}/search/answers`, {
      method: "POST",
      credentials: "include",
      headers: { Accept: "text/event-stream", "Content-Type": "application/json" },
      body: JSON.stringify({
        q: input.q.trim(),
        ...(input.kind ? { kind: input.kind } : {}),
        ...(input.team ? { team: input.team } : {}),
        ...(input.parentId ? { parentId: input.parentId } : {}),
      }),
      signal,
    });
  } catch (cause) {
    if (signal.aborted) return;
    throw networkError("api", cause);
  }
  if (!response.ok) throw await errorFromResponse("api", response);
  if (!response.body) throw new ApiError("api", response.status, "network_error", "The answer didn't come. Ask again.");
  const parser = new SseParser();
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      for (const message of parser.push(value)) {
        const event = parseAnswerEvent(message.event, message.data);
        if (event) onEvent(event);
      }
    }
  } catch (cause) {
    if (signal.aborted) return;
    throw networkError("api", cause);
  } finally {
    reader.releaseLock();
  }
}

export const answersApi = {
  /** Open as chat: the answer's thread as a chat of the person's (201 made, 200 made before). */
  openAsChat: (workspaceId: string, answerId: string) =>
    api.request<{ chatId: string }>("POST", `/v1/workspaces/${encodeURIComponent(workspaceId)}/search/answers/${encodeURIComponent(answerId)}/chat`),
};
