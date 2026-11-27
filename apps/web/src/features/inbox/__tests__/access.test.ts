import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { accessInboxApi, accessOutcome, accessTitle, parseAccessEntries, type InboxAccessEntry } from "../access";
import { reviewOutcomeParts } from "../api";
import { matchesFilter } from "../search";
import { inboxAccessQuery, inboxKeys } from "../use-inbox";

/*
 * Requests for access in the Inbox (W46) and how handled reviews end (W30), as the API sends them.
 */

const entry = (change: Partial<InboxAccessEntry> = {}, request: Partial<InboxAccessEntry["request"]> = {}): InboxAccessEntry => ({
  kind: "access_request",
  chat: { id: "chat-1", title: "Accounts likely to churn", creator: { userId: "u-alex", name: "Alex Morgan" } },
  handledAt: null,
  ...change,
  request: {
    id: "req-1",
    chatId: "chat-1",
    requester: { userId: "u-blake", name: "Blake Price", image: null },
    access: "reply",
    note: "I'm taking over the renewal.",
    status: "open",
    createdAt: "2026-11-23T10:14:00.000Z",
    expiresAt: "2026-11-30T10:14:00.000Z",
    answeredBy: null,
    answeredAt: null,
    grantedAccess: null,
    answerNote: null,
    ...request,
  },
});

afterEach(() => vi.restoreAllMocks());

describe("access requests in the Inbox (W46)", () => {
  it("reads the list, leaving out what it can't read", () => {
    const raw = [
      { kind: "access_request", request: entry().request, chat: entry().chat, handledAt: null },
      { kind: "access_denied", request: { ...entry().request, status: "denied", answerNote: "Payroll is in it." }, chat: { id: "chat-2", title: null, creator: { userId: "u-dana", name: "Dana Brooks" } }, handledAt: null },
      { kind: "budget_notice", request: entry().request, chat: entry().chat },
      { kind: "access_request", chat: entry().chat },
    ];
    const parsed = parseAccessEntries(raw);
    expect(parsed.map((item) => [item.kind, item.chat.id, item.chat.title])).toEqual([
      ["access_request", "chat-1", "Accounts likely to churn"],
      ["access_denied", "chat-2", null],
    ]);
    expect(parsed[1]?.request.answerNote).toBe("Payroll is in it.");
    expect(parseAccessEntries({ not: "a list" })).toEqual([]);
  });

  it("asks for Needs you and for what was handled, as the contract says", async () => {
    const request = vi.spyOn(api, "request").mockResolvedValue([] as never);
    await accessInboxApi.list("ws", { status: "open" });
    expect(request).toHaveBeenLastCalledWith("GET", "/v1/workspaces/ws/inbox/access-requests?status=open");
    await accessInboxApi.list("ws", { status: "handled", since: "2026-11-23T00:00:00.000Z" });
    expect(request).toHaveBeenLastCalledWith("GET", "/v1/workspaces/ws/inbox/access-requests?status=handled&since=2026-11-23T00%3A00%3A00.000Z");
    await accessInboxApi.markDone("ws", { requestIds: ["req-1"] });
    expect(request).toHaveBeenLastCalledWith("POST", "/v1/workspaces/ws/inbox/access-requests/done", { requestIds: ["req-1"] });
    expect(inboxAccessQuery("ws", "open").queryKey).toEqual(["workspaces", "ws", "inbox", "access-requests", "open", "all"]);
    expect(inboxAccessQuery("ws", "handled", "2026-11-23").queryKey).toEqual(inboxKeys("ws").accessList("handled", "2026-11-23"));
  });

  it("titles each item from the person's side", () => {
    expect(accessTitle(entry(), false)).toBe("Blake Price asks to reply in Accounts likely to churn");
    expect(accessTitle(entry({}, { access: "view" }), true)).toBe("Blake Price asked to view in Accounts likely to churn");
    // An owner or admin answering for a creator who left doesn't see the title.
    expect(accessTitle(entry({ chat: { id: "chat-1", title: null, creator: { userId: "u-alex", name: "Alex Morgan" } } }), false)).toBe(
      "Blake Price asks to reply in a chat",
    );
    expect(accessTitle(entry({ kind: "access_denied", chat: { id: "chat-1", title: null, creator: { userId: "u-alex", name: "Alex Morgan" } } }, { answeredBy: { userId: "u-alex", name: "Alex Morgan" }, status: "denied" }), false)).toBe(
      "Alex Morgan said no to your request to reply",
    );
  });

  it("says how a handled request ended", () => {
    const me = "u-alex";
    const answered = { answeredBy: { userId: me, name: "Alex Morgan" }, answeredAt: "2026-11-23T10:20:00.000Z" };
    expect(accessOutcome(entry({}, { ...answered, status: "approved", grantedAccess: "view" }), me)).toEqual({ tone: "approved", text: "You let Blake view" });
    expect(accessOutcome(entry({}, { ...answered, status: "approved", grantedAccess: "reply" }), me).text).toBe("You let Blake reply");
    expect(accessOutcome(entry({}, { ...answered, status: "denied" }), me)).toEqual({ tone: "denied", text: "You said no" });
    expect(accessOutcome(entry({}, { status: "expired" }), me).text).toBe("Expired after 7 days");
    expect(accessOutcome(entry({ kind: "access_denied" }, { status: "denied" }), "u-blake")).toEqual({ tone: "neutral", text: "Marked done" });
  });

  it("shows under All only: not under Approvals, To review, or an agent", () => {
    const item = { kind: "access_request" as const, key: "access_request:req-1", at: "", agentId: null, agentName: null, agent: null, entry: entry() };
    expect(matchesFilter(item, "all", undefined)).toBe(true);
    expect(matchesFilter(item, "approvals", undefined)).toBe(false);
    expect(matchesFilter(item, "review", undefined)).toBe(false);
    expect(matchesFilter(item, "all", "claude-code")).toBe(false);
  });
});

describe("how a handled review ended (W30)", () => {
  it("marks each part: kept, rewound, or done before every file was reviewed", () => {
    expect(reviewOutcomeParts({ files: 4, kept: 4, rewound: 0 })).toEqual([{ mark: "kept", text: "You kept all 4" }]);
    expect(reviewOutcomeParts({ files: 3, kept: 2, rewound: 1 })).toEqual([
      { mark: "kept", text: "2 kept" },
      { mark: "rewound", text: "1 rewound" },
    ]);
    expect(reviewOutcomeParts({ files: 3, kept: 0, rewound: 3 })).toEqual([{ mark: "rewound", text: "You rewound all 3" }]);
    expect(reviewOutcomeParts({ files: 3, kept: 1, rewound: 0 })).toEqual([{ mark: "done", text: "Done, kept 1 of 3" }]);
    expect(reviewOutcomeParts({ files: 2, kept: 0, rewound: 0 })).toEqual([{ mark: "done", text: "Done, not reviewed" }]);
    expect(reviewOutcomeParts({ files: null, kept: null, rewound: null })).toEqual([{ mark: "done", text: "Marked done" }]);
  });
});
