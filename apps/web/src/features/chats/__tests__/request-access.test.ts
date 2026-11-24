import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { ApiError } from "@/lib/http/errors";
import { accessDetailsFromError, accessRequestsApi, cleanNote, openRequestFromConflict, parseAccessRequest, type AccessRequest } from "../access-requests";
import { noAccessView, shownRefusal, viewOnlyBar, type ChatQueryState } from "../no-access-view";

/*
 * Asking for access (W35, W46; contracts/chat-sharing.md, "Requesting access"): what the 403 says,
 * which screen follows from it, the request endpoints, and the view-only bar (W32).
 */

const priya = { userId: "u-priya", name: "Priya Shah" };

const request: AccessRequest = {
  id: "req-1",
  chatId: "chat-1",
  requester: { userId: "u-aiko", name: "Aiko Tanaka", image: null },
  access: "reply",
  note: "I'm taking over the Ferro & Sons renewal.",
  status: "open",
  createdAt: "2026-11-23T10:14:00.000Z",
  expiresAt: "2026-11-30T10:14:00.000Z",
  answeredBy: null,
  answeredAt: null,
  grantedAccess: null,
  answerNote: null,
};

function forbidden(details: Record<string, unknown>): ApiError {
  return new ApiError("api", 403, "forbidden", "Priya Shah hasn't shared this chat with you. Ask them to share it.", {
    error: { code: "forbidden", message: "…", details },
  });
}

const base = { creator: priya, askFrom: "creator", canRequestAccess: true, request: null };

afterEach(() => vi.restoreAllMocks());

describe("the 403 for a chat the person can't open", () => {
  it("reads whom to ask, whether they can, and their open request", () => {
    expect(accessDetailsFromError(forbidden({ ...base, request }))).toEqual({
      creator: priya,
      askFrom: "creator",
      canRequestAccess: true,
      request,
    });
    expect(accessDetailsFromError(forbidden({ ...base, askFrom: "admins", canRequestAccess: false }))).toMatchObject({
      askFrom: "admins",
      canRequestAccess: false,
      request: null,
    });
    // Not a chat's 403, or no creator in it.
    expect(accessDetailsFromError(new ApiError("api", 404, "not_found", "Not found"))).toBeNull();
    expect(accessDetailsFromError(forbidden({}))).toBeNull();
  });

  it("shows the ask screen, the request waiting, or why they can't ask", () => {
    expect(noAccessView(new ApiError("api", 404, "not_found", "Not found"), null)).toEqual({ kind: "not_found" });
    expect(noAccessView(new Error("Offline"), null)).toEqual({ kind: "error", message: "Offline" });

    const ask = noAccessView(forbidden(base), null);
    expect(ask).toMatchObject({
      kind: "ask",
      askLabel: "Priya",
      inboxLabel: "Priya's Inbox",
      title: "Priya hasn't shared this chat with you",
      line: "Only the people Priya adds can open it.",
    });

    // An open request on the 403 (sent from another tab): it waits.
    expect(noAccessView(forbidden({ ...base, canRequestAccess: false, request }), null)).toMatchObject({ kind: "pending", request, askLabel: "Priya" });
    // Sent from this screen: waiting at once, before the 403 is read again.
    expect(noAccessView(forbidden(base), { request })).toMatchObject({ kind: "pending", request });
    // Withdrawn here: they may ask again, though the last 403 still said it waited.
    expect(noAccessView(forbidden({ ...base, canRequestAccess: false, request }), { request: null })).toMatchObject({ kind: "ask" });

    // The creator left: the owners and admins answer.
    expect(noAccessView(forbidden({ ...base, askFrom: "admins" }), null)).toMatchObject({
      kind: "ask",
      askFrom: "admins",
      askName: "",
      askLabel: "an owner or admin",
      inboxLabel: "the owners' and admins' Inbox",
      title: "Priya started this chat and has left the workspace",
    });
    // An API key, or nobody else to answer: no button.
    expect(noAccessView(forbidden({ ...base, canRequestAccess: false }), null)).toMatchObject({ kind: "cannot_ask", line: "Ask Priya to share it with you." });
  });

  it("keeps the refusal on screen while the 15-second check asks again", () => {
    const refused = forbidden(base);
    const last = { chatId: "chat-1", error: refused };
    const query = (state: Partial<ChatQueryState>): ChatQueryState => ({ isError: false, isSuccess: false, isFetching: false, error: null, ...state });

    expect(shownRefusal(query({ isError: true, error: refused }), "chat-1", null)).toEqual({ error: refused });
    // Asking again puts a query with no data back to pending with no error: the screen stays.
    expect(shownRefusal(query({ isFetching: true }), "chat-1", last)).toEqual({ error: refused });
    // Approved: the chat opens.
    expect(shownRefusal(query({ isSuccess: true, isFetching: true }), "chat-1", last)).toBeNull();
    // Another chat loading, or no chat: nothing refused yet.
    expect(shownRefusal(query({ isFetching: true }), "chat-2", last)).toBeNull();
    expect(shownRefusal(query({ isError: true, error: refused }), null, last)).toBeNull();
    // Loaded the first time, with no refusal known: nothing to show either.
    expect(shownRefusal(query({ isFetching: true }), "chat-1", null)).toBeNull();
  });
});

describe("the request endpoints", () => {
  it("asks with the access and a clean one-line note", async () => {
    const send = vi.spyOn(api, "request").mockResolvedValue(request as never);
    await expect(accessRequestsApi.request("chat-1", { access: "reply", note: `  Taking over\nthe renewal${String.fromCharCode(0x2028)} ` })).resolves.toEqual(request);
    expect(send).toHaveBeenCalledWith("POST", "/v1/chats/chat-1/access-requests", { access: "reply", note: "Taking over the renewal" });
    await accessRequestsApi.request("chat-1", { access: "view", note: "   " });
    expect(send).toHaveBeenLastCalledWith("POST", "/v1/chats/chat-1/access-requests", { access: "view" });
  });

  it("withdraws, approves at the access given, and denies with a note", async () => {
    const send = vi.spyOn(api, "request").mockResolvedValue({ ...request, status: "approved", grantedAccess: "view" } as never);
    await accessRequestsApi.withdraw("chat-1", "req-1");
    expect(send).toHaveBeenLastCalledWith("DELETE", "/v1/chats/chat-1/access-requests/req-1");
    await expect(accessRequestsApi.approve("chat-1", "req-1", "view")).resolves.toMatchObject({ status: "approved", grantedAccess: "view" });
    expect(send).toHaveBeenLastCalledWith("POST", "/v1/chats/chat-1/access-requests/req-1/approve", { access: "view" });
    await accessRequestsApi.deny("chat-1", "req-1", "This one has payroll in it.");
    expect(send).toHaveBeenLastCalledWith("POST", "/v1/chats/chat-1/access-requests/req-1/deny", { note: "This one has payroll in it." });
    await accessRequestsApi.deny("chat-1", "req-1");
    expect(send).toHaveBeenLastCalledWith("POST", "/v1/chats/chat-1/access-requests/req-1/deny", {});
  });

  it("finds the open request a 409 names, to show it instead", () => {
    const conflict = new ApiError("api", 409, "conflict", "You asked already.", { error: { code: "conflict", details: { request } } });
    expect(openRequestFromConflict(conflict)).toEqual(request);
    expect(openRequestFromConflict(new ApiError("api", 429, "rate_limited", "Too many requests."))).toBeNull();
  });

  it("reads requests defensively", () => {
    expect(parseAccessRequest({ id: "r", chatId: "c", access: "admin", status: "weird" })).toMatchObject({ access: "view", status: "open" });
    expect(parseAccessRequest({ chatId: "c" })).toBeNull();
    expect(cleanNote(`${String.fromCharCode(0x202e)}flip${String.fromCharCode(0x202c)}`)).toBe("flip");
    expect(cleanNote("x".repeat(300))).toHaveLength(280);
    expect(cleanNote("\t\n")).toBeUndefined();
  });
});

describe("the view-only bar (W32)", () => {
  it("offers to ask the creator for reply, then shows the request waiting", () => {
    expect(viewOnlyBar("Dana Ortiz", null)).toEqual({
      title: "You can view this chat",
      line: "Dana shared it to read, not to reply. Only Dana can change that.",
      action: { kind: "ask", label: "Ask Dana to let you reply" },
    });
    expect(viewOnlyBar("Dana Ortiz", request).action).toEqual({ kind: "pending", label: "Asked Dana to let you reply", request });
    // Answered meanwhile: back to asking.
    expect(viewOnlyBar("Dana Ortiz", { ...request, status: "denied" }).action.kind).toBe("ask");
    expect(viewOnlyBar(null, null).line).toBe("Its creator shared it to read, not to reply. Only they can change that.");
  });
});
