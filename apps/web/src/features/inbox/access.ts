import { api } from "@/lib/api";
import { firstName } from "@/features/chats/format";
import { parseAccessRequest, type AccessRequest } from "@/features/chats/access-requests";
import type { ChatAccess } from "@/features/chats/api";
import type { InboxCrumb } from "./rows";

/*
 * Requests for access to chats in the Inbox (W46; contracts/product-api.md, "Inbox"):
 * `access_request`, someone asks the person for access to a chat they answer for, until they
 * approve or deny it (then it's handled); and `access_denied`, a request of the person's was
 * denied, until they mark it done.
 */

export type AccessInboxKind = "access_request" | "access_denied";

export interface InboxAccessEntry {
  kind: AccessInboxKind;
  request: AccessRequest;
  /** `title` is the creator's to see: null for owners and admins answering for a creator who left, and for requesters. */
  chat: { id: string; title: string | null; creator: { userId: string; name: string } };
  /** When it left Needs you; null while it waits. */
  handledAt: string | null;
}

type Data = Record<string, unknown>;
const str = (value: unknown): string | null => (typeof value === "string" ? value : null);

export function parseAccessEntry(value: unknown): InboxAccessEntry | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Data;
  const kind = data.kind === "access_request" || data.kind === "access_denied" ? data.kind : null;
  const request = parseAccessRequest(data.request);
  const chat = data.chat && typeof data.chat === "object" ? (data.chat as Data) : null;
  if (!kind || !request || !chat || !str(chat.id)) return null;
  const creator = chat.creator && typeof chat.creator === "object" ? (chat.creator as Data) : {};
  return {
    kind,
    request,
    chat: { id: str(chat.id)!, title: str(chat.title), creator: { userId: str(creator.userId) ?? "", name: str(creator.name) ?? "" } },
    handledAt: str(data.handledAt),
  };
}

export function parseAccessEntries(value: unknown): InboxAccessEntry[] {
  if (!Array.isArray(value)) return [];
  return value.map(parseAccessEntry).filter((entry): entry is InboxAccessEntry => entry !== null);
}

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;

export const accessInboxApi = {
  /** Open ones (Needs you), handled ones (at or after `since`), or all. */
  list: async (workspaceId: string, query: { status?: "open" | "handled" | "all"; since?: string; limit?: number } = {}) => {
    const params = new URLSearchParams({ status: query.status ?? "all" });
    if (query.since) params.set("since", query.since);
    if (query.limit) params.set("limit", String(query.limit));
    return parseAccessEntries(await api.request<unknown>("GET", `${ws(workspaceId)}/inbox/access-requests?${params}`));
  },
  /** Marks denials done: these requests, or every one still open. */
  markDone: (workspaceId: string, which: { requestIds: string[] } | { all: true }) =>
    api.request<{ requestIds: string[] }>("POST", `${ws(workspaceId)}/inbox/access-requests/done`, which),
};

const ACCESS_VERB: Record<ChatAccess, string> = { reply: "reply", view: "view" };

/** Whose chat it is about: by its title, or for whoever can't read that, by its creator. */
export function accessChatName({ chat }: Pick<InboxAccessEntry, "chat">): string {
  return chat.title ?? (chat.creator.name ? `${firstName(chat.creator.name)}'s chat` : "A chat");
}

export function accessCrumbs(entry: InboxAccessEntry): InboxCrumb[] {
  const leads: InboxCrumb["leads"] = entry.chat.title ? { item: { kind: "chat", chat: entry.chat } } : undefined;
  return [{ label: accessChatName(entry), icon: "chats", ...(leads ? { leads } : {}) }, { label: entry.kind === "access_request" ? "Request to join" : "Your request" }];
}

/** How a handled access item ended, from the person's side: "You let Blake reply", "You said no". */
export function accessOutcome(entry: InboxAccessEntry, viewerId: string): { tone: "approved" | "denied" | "neutral"; text: string } {
  const request = entry.request;
  const requester = firstName(request.requester.name) || "them";
  if (entry.kind === "access_denied") return { tone: "neutral", text: "Marked done" };
  const byYou = request.answeredBy?.userId === viewerId;
  switch (request.status) {
    case "approved": {
      const granted = request.grantedAccess ?? request.access;
      return { tone: "approved", text: byYou ? `You let ${requester} ${ACCESS_VERB[granted]}` : `${requester} can ${ACCESS_VERB[granted]}` };
    }
    case "denied":
      return { tone: "denied", text: byYou ? "You said no" : "Denied" };
    case "withdrawn":
      return { tone: "neutral", text: `${requester} withdrew it` };
    case "expired":
      return { tone: "neutral", text: "Expired after 7 days" };
    default:
      return { tone: "neutral", text: "" };
  }
}
