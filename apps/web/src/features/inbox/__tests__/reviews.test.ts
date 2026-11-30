import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { chatsApi } from "@/features/chats/api";
import { inboxApi, parseInboxReviews, reviewOutcome, startOfToday } from "../api";
import { markAllReviewsDone, undoReviewsDone, type MarkDoneContext } from "../mark-done";
import { inboxApprovalsQuery, inboxKeys, inboxReviewsQuery } from "../use-inbox";

/** `GET /v1/workspaces/:id/inbox/reviews` as the API answers (contracts/product-api.md, "Inbox"). */
const apiReviews = [
  {
    runId: "run-9",
    kind: "task",
    taskId: "MKT-9",
    chatId: null,
    agent: { id: "claude-code", name: "Claude Code" },
    status: "finished",
    finishedAt: "2026-11-23T08:10:00.000Z",
    files: 3,
    kept: 0,
    rewound: 0,
    lines: { added: 48, removed: 12 },
    doneAt: null,
    reviewedAt: null,
    handledAt: null,
  },
  {
    runId: "run-12",
    kind: "task",
    taskId: "MKT-12",
    chatId: null,
    agent: { id: "claude-code", name: "Claude Code" },
    status: "finished",
    finishedAt: "2026-11-23T07:00:00.000Z",
    files: 3,
    kept: 2,
    rewound: 0,
    lines: null,
    doneAt: "2026-11-23T09:15:00.000Z",
    reviewedAt: null,
    handledAt: "2026-11-23T09:15:00.000Z",
  },
  // A chat run whose changes aren't counted yet.
  { runId: "run-3", kind: "chat", taskId: null, chatId: "chat-1", agent: { id: "otterflo", name: "Otterflo" }, status: "finished", finishedAt: "2026-11-23T06:00:00.000Z", files: null, kept: null, rewound: null, lines: null, doneAt: null, reviewedAt: null, handledAt: null },
  { kind: "task" },
];

afterEach(() => vi.restoreAllMocks());

describe("Inbox reviews", () => {
  it("reads the reviews as the API sends them: files, what was kept, line counts, when handled", () => {
    const reviews = parseInboxReviews(apiReviews);
    expect(reviews.map((review) => [review.runId, review.files, review.lines, review.handledAt])).toEqual([
      ["run-9", 3, { added: 48, removed: 12 }, null],
      ["run-12", 3, null, "2026-11-23T09:15:00.000Z"],
      ["run-3", null, null, null],
    ]);
    expect(reviews[2]).toMatchObject({ kind: "chat", chatId: "chat-1", taskId: null });
  });

  it("says how a handled review ended, from the person's side", () => {
    // W30: every file reviewed, or marked done first.
    expect(reviewOutcome({ files: 3, kept: 2, rewound: 0 })).toBe("Done, kept 2 of 3");
    expect(reviewOutcome({ files: 4, kept: 4, rewound: 0 })).toBe("You kept all 4");
    expect(reviewOutcome({ files: 1, kept: 1, rewound: 0 })).toBe("You kept it");
    expect(reviewOutcome({ files: 3, kept: 0, rewound: 3 })).toBe("You rewound all 3");
    expect(reviewOutcome({ files: 3, kept: 2, rewound: 1 })).toBe("2 kept, 1 rewound");
    expect(reviewOutcome({ files: 4, kept: 2, rewound: 1 })).toBe("Done, kept 2, rewound 1 of 4");
    expect(reviewOutcome({ files: 3, kept: 0, rewound: 1 })).toBe("Done, rewound 1 of 3");
    expect(reviewOutcome({ files: 3, kept: 0, rewound: 0 })).toBe("Done, not reviewed");
    expect(reviewOutcome({ files: null, kept: null, rewound: null })).toBe("Marked done");
  });

  it("asks for Needs you, Handled today and Done as the contract says", async () => {
    const request = vi.spyOn(api, "request").mockResolvedValue([] as never);
    const since = startOfToday(new Date(2026, 10, 23, 15, 30));
    expect(new Date(since).getHours()).toBe(0);
    await inboxReviewsQuery("ws-1", "open").queryFn!({} as never);
    await inboxReviewsQuery("ws-1", "handled", since).queryFn!({} as never);
    await inboxApi.markDone("ws-1", { all: true });
    await inboxApi.undoDone("ws-1", "run-12");
    expect(request.mock.calls).toEqual([
      ["GET", "/v1/workspaces/ws-1/inbox/reviews?status=open"],
      ["GET", `/v1/workspaces/ws-1/inbox/reviews?status=handled&since=${encodeURIComponent(since)}`],
      ["POST", "/v1/workspaces/ws-1/inbox/done", { all: true }],
      ["DELETE", "/v1/workspaces/ws-1/inbox/done/run-12"],
    ]);

    const approvals = vi.spyOn(chatsApi, "listApprovals").mockResolvedValue([]);
    await inboxApprovalsQuery("ws-1", "handled", since).queryFn!({} as never);
    await inboxApprovalsQuery("ws-1", "handled").queryFn!({} as never);
    expect(approvals.mock.calls).toEqual([
      ["ws-1", ["allowed", "denied", "expired"], { since }],
      ["ws-1", ["allowed", "denied", "expired"], {}],
    ]);
  });
});

describe("Mark all done", () => {
  function context() {
    const markDone = vi.fn(async () => ["run-9", "run-3"]);
    const undoDone = vi.fn(async () => undefined);
    const notify = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
    const queryClient = new QueryClient();
    queryClient.setQueryData(inboxKeys("ws-1").reviewList("open", null), []);
    const value: MarkDoneContext = { workspaceId: "ws-1", queryClient, api: { markDone, undoDone }, notify: notify as never };
    return { value, markDone, undoDone, notify, queryClient };
  }

  it("marks every open review done, refreshes the reviews and offers Undo", async () => {
    const { value, markDone, undoDone, notify, queryClient } = context();
    expect(await markAllReviewsDone(value)).toEqual(["run-9", "run-3"]);
    expect(markDone).toHaveBeenCalledWith("ws-1", { all: true });
    expect(queryClient.getQueryState(inboxKeys("ws-1").reviewList("open", null))?.isInvalidated).toBe(true);
    const [message, options] = notify.success.mock.calls[0] as [string, { action: { label: string; onClick: () => void } }];
    expect(message).toBe("Marked 2 reviews done");
    expect(options.action.label).toBe("Undo");

    options.action.onClick();
    await vi.waitFor(() => expect(undoDone).toHaveBeenCalledTimes(2));
    expect(undoDone.mock.calls).toEqual([
      ["ws-1", "run-9"],
      ["ws-1", "run-3"],
    ]);
  });

  it("says when there was nothing to mark, and when an undo didn't all go back", async () => {
    const { value, markDone, undoDone, notify } = context();
    markDone.mockResolvedValueOnce([]);
    await markAllReviewsDone(value);
    expect(notify).toHaveBeenCalledWith("Nothing to mark done");

    undoDone.mockRejectedValueOnce(new Error("Not found"));
    expect(await undoReviewsDone(value, ["run-9", "run-3"])).toBe(false);
    expect(notify.error).toHaveBeenCalledWith("Couldn't put back 1 review");
  });
});
