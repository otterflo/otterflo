import { isApiError } from "@/lib/http/errors";
import { accessDetailsFromError, type AccessRequest } from "./access-requests";
import { firstName } from "./format";

/*
 * What the screen for a chat the person can't open shows (W35, W46), from the chat's error and the
 * request made on this screen, if any: plain data, so each state is tested without a browser.
 */

export type NoAccessView =
  | { kind: "not_found" }
  | { kind: "error"; message: string }
  /** Their request waits for an answer. */
  | { kind: "pending"; request: AccessRequest; askFrom: "creator" | "admins"; askName: string; askLabel: string; inboxLabel: string }
  /** They can ask (`ask`), or can't (`cannot_ask`: an API key, nobody else to answer). */
  | {
      kind: "ask" | "cannot_ask";
      askFrom: "creator" | "admins";
      askName: string;
      askLabel: string;
      inboxLabel: string;
      title: string;
      line: string;
    };

/** The chat query's state, as far as the screen for a chat they can't open needs it. */
export interface ChatQueryState {
  isError: boolean;
  isSuccess: boolean;
  isFetching: boolean;
  error: unknown;
}

/**
 * The refusal the chat panel shows, or null. A query with no data goes back to pending, its error
 * cleared, each time it asks again (the 15-second check while a request waits), so while that
 * check runs the last refusal for the same chat stays: the screen, the form being filled in and
 * the request just sent don't flash away and start over.
 */
export function shownRefusal(
  query: ChatQueryState,
  chatId: string | null | undefined,
  last: { chatId: string; error: unknown } | null,
): { error: unknown } | null {
  if (!chatId) return null;
  if (query.isError) return { error: query.error };
  if (!query.isSuccess && query.isFetching && last?.chatId === chatId) return { error: last.error };
  return null;
}

/**
 * `local`: what this screen knows since the 403 came (a request it sent, or null once withdrawn);
 * it wins over the 403's own `request`, which is only as new as the last read.
 */
export function noAccessView(error: unknown, local: { request: AccessRequest | null } | null): NoAccessView {
  if (isApiError(error, "not_found")) return { kind: "not_found" };
  const details = accessDetailsFromError(error);
  if (!details) return { kind: "error", message: error instanceof Error ? error.message : "Try again." };
  const creator = firstName(details.creator.name) || "Its creator";
  const admins = details.askFrom === "admins";
  const askName = admins ? "" : details.creator.name;
  const askLabel = admins ? "an owner or admin" : creator;
  const inboxLabel = admins ? "the owners' and admins' Inbox" : `${creator}'s Inbox`;
  const request = local ? local.request : details.request;
  if (request && request.status === "open") return { kind: "pending", request, askFrom: details.askFrom, askName, askLabel, inboxLabel };
  // Withdrawn here: they may ask again (the 403's `canRequestAccess` was false while it waited).
  const canAsk = details.canRequestAccess || (local !== null && local.request === null && details.request !== null);
  const title = admins ? `${creator} started this chat and has left the workspace` : `${creator} hasn't shared this chat with you`;
  if (!canAsk) {
    return {
      kind: "cannot_ask",
      askFrom: details.askFrom,
      askName,
      askLabel,
      inboxLabel,
      title,
      line: admins ? "Ask an owner or admin for access." : `Ask ${creator} to share it with you.`,
    };
  }
  return {
    kind: "ask",
    askFrom: details.askFrom,
    askName,
    askLabel,
    inboxLabel,
    title,
    line: admins ? "Owners and admins can let you in." : `Only the people ${creator} adds can open it.`,
  };
}

/** The bar in place of the composer for someone who can view a chat, not reply (W32). */
export interface ViewOnlyBar {
  title: string;
  line: string;
  /** "Ask Dana to let you reply", or the request they sent, waiting. */
  action: { kind: "ask"; label: string } | { kind: "pending"; label: string; request: AccessRequest };
}

export function viewOnlyBar(creatorName: string | null | undefined, request: AccessRequest | null): ViewOnlyBar {
  const creator = creatorName?.trim() ? firstName(creatorName) : null;
  const who = creator ?? "Its creator";
  const line = `${who} shared it to read, not to reply. Only ${creator ?? "they"} can change that.`;
  if (request && request.status === "open") {
    return { title: "You can view this chat", line, action: { kind: "pending", label: `Asked ${creator ?? "them"} to let you reply`, request } };
  }
  return { title: "You can view this chat", line, action: { kind: "ask", label: `Ask ${creator ?? "them"} to let you reply` } };
}
