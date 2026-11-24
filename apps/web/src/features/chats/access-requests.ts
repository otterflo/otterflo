import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";
import type { ChatAccess } from "./api";

/*
 * Asking for access to a chat (contracts/chat-sharing.md, "Requesting access"; W35 and W46): what
 * the `403` says about whom to ask, and the request endpoints. A request goes to the Inbox of
 * whoever answers for the chat: its creator, or its owners and admins once the creator has left.
 * Requests expire after 7 days, and an API key can't ask, answer or withdraw.
 */

export type AccessRequestStatus = "open" | "approved" | "denied" | "withdrawn" | "expired";

export interface AccessRequest {
  id: string;
  chatId: string;
  requester: { userId: string; name: string; image: string | null };
  access: ChatAccess;
  note: string | null;
  status: AccessRequestStatus;
  createdAt: string;
  expiresAt: string;
  answeredBy: { userId: string; name: string } | null;
  answeredAt: string | null;
  grantedAccess: ChatAccess | null;
  answerNote: string | null;
}

/** What a `403` from a chat endpoint says about asking for access. */
export interface AccessDetails {
  creator: { userId: string; name: string };
  /** `creator`, or `admins` once the creator has left the workspace. */
  askFrom: "creator" | "admins";
  /** Signed in, no open request here, and someone other than them can answer. */
  canRequestAccess: boolean;
  /** Their open request on this chat, if any. */
  request: AccessRequest | null;
}

/** Notes are one line of at most 280 characters (contracts/chat-sharing.md, "Notes"). */
export const NOTE_MAX_LENGTH = 280;

type Data = Record<string, unknown>;
const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
const access = (value: unknown): ChatAccess | null => (value === "view" || value === "reply" ? value : null);
const STATUSES: readonly AccessRequestStatus[] = ["open", "approved", "denied", "withdrawn", "expired"];

/** An AccessRequest as the API sends it, or null when it has no id or chat. */
export function parseAccessRequest(value: unknown): AccessRequest | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Data;
  const id = str(data.id);
  const chatId = str(data.chatId);
  if (!id || !chatId) return null;
  const requester = (data.requester && typeof data.requester === "object" ? data.requester : {}) as Data;
  const answeredBy = data.answeredBy && typeof data.answeredBy === "object" ? (data.answeredBy as Data) : null;
  const status = str(data.status) as AccessRequestStatus | null;
  return {
    id,
    chatId,
    requester: { userId: str(requester.userId) ?? "", name: str(requester.name) ?? "", image: str(requester.image) },
    access: access(data.access) ?? "view",
    note: str(data.note),
    status: status && STATUSES.includes(status) ? status : "open",
    createdAt: str(data.createdAt) ?? "",
    expiresAt: str(data.expiresAt) ?? "",
    answeredBy: answeredBy && str(answeredBy.userId) ? { userId: str(answeredBy.userId)!, name: str(answeredBy.name) ?? "" } : null,
    answeredAt: str(data.answeredAt),
    grantedAccess: access(data.grantedAccess),
    answerNote: str(data.answerNote),
  };
}

function errorDetails(error: unknown): Data | null {
  if (!isApiError(error)) return null;
  const details = (error.body as { error?: { details?: unknown } } | undefined)?.error?.details;
  return details && typeof details === "object" ? (details as Data) : null;
}

/** Whom to ask and whether the person can, from a chat endpoint's `403`; null for any other error. */
export function accessDetailsFromError(error: unknown): AccessDetails | null {
  if (!isApiError(error) || error.status !== 403) return null;
  const details = errorDetails(error);
  const creator = details?.creator && typeof details.creator === "object" ? (details.creator as Data) : null;
  const userId = str(creator?.userId);
  if (!details || !userId) return null;
  return {
    creator: { userId, name: str(creator?.name) ?? "" },
    askFrom: details.askFrom === "admins" ? "admins" : "creator",
    canRequestAccess: details.canRequestAccess === true,
    request: parseAccessRequest(details.request),
  };
}

/** The open request a `409` names (`details.request`), when asking again while one waits. */
export function openRequestFromConflict(error: unknown): AccessRequest | null {
  if (!isApiError(error, "conflict")) return null;
  return parseAccessRequest(errorDetails(error)?.request);
}

/** A note as the API takes it: one line, trimmed, at most 280 characters; empty is none. */
export function cleanNote(note: string): string | undefined {
  // Control characters, line and paragraph separators and bidirectional controls aren't allowed.
  let line = "";
  for (const char of note) {
    const code = char.codePointAt(0) ?? 0;
    const banned =
      code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x2028 ||
      code === 0x2029 ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069);
    line += banned ? " " : char;
  }
  const clean = line.replace(/\s+/g, " ").trim();
  return clean ? clean.slice(0, NOTE_MAX_LENGTH) : undefined;
}

const chatPath = (chatId: string) => `/v1/chats/${encodeURIComponent(chatId)}/access-requests`;

export const accessRequestsApi = {
  /** Asks for `view` or `reply`. `409` while one is open (`openRequestFromConflict`), `429` over the limits. */
  request: async (chatId: string, input: { access: ChatAccess; note?: string }): Promise<AccessRequest> => {
    const note = input.note === undefined ? undefined : cleanNote(input.note);
    const created = parseAccessRequest(await api.request<unknown>("POST", chatPath(chatId), { access: input.access, ...(note ? { note } : {}) }));
    if (!created) throw new Error("The request was sent, but came back in a form this page can't read. Reload to see it.");
    return created;
  },
  /** The requester takes it back. `409` once it was answered or expired. */
  withdraw: (chatId: string, requestId: string) => api.request<void>("DELETE", `${chatPath(chatId)}/${encodeURIComponent(requestId)}`),
  /** Shares the chat at the requested access, or `view` when that is lower. */
  approve: async (chatId: string, requestId: string, grant?: ChatAccess): Promise<AccessRequest | null> =>
    parseAccessRequest(
      await api.request<unknown>("POST", `${chatPath(chatId)}/${encodeURIComponent(requestId)}/approve`, grant ? { access: grant } : {}),
    ),
  deny: async (chatId: string, requestId: string, note?: string): Promise<AccessRequest | null> => {
    const clean = note === undefined ? undefined : cleanNote(note);
    return parseAccessRequest(
      await api.request<unknown>("POST", `${chatPath(chatId)}/${encodeURIComponent(requestId)}/deny`, clean ? { note: clean } : {}),
    );
  },
};
