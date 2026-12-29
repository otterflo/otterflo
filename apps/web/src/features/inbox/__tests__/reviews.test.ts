import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { ApiError } from "@/lib/http/errors";
import { chatsApi } from "@/features/chats/api";
import { inboxApi, parseInboxReviews } from "../api";
import { inboxApprovalsQuery, inboxResultsQuery } from "../use-inbox";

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

  it("asks for the results somebody was named to check, and for the cards, all of them or the latest few", async () => {
    const request = vi.spyOn(api, "request").mockResolvedValue([] as never);
    await inboxResultsQuery("ws-1", "open").queryFn!({} as never);
    await inboxResultsQuery("ws-1", "handled", 8).queryFn!({} as never);
    // Only these: what else an agent changed is an open review too, and nobody said that they looked at it.
    await inboxApi.markDone("ws-1", ["run-9", "run-12"]);
    await inboxApi.undoDone("ws-1", "run-12");
    expect(request.mock.calls).toEqual([
      ["GET", "/v1/workspaces/ws-1/inbox/reviews?status=open&only=routines"],
      ["GET", "/v1/workspaces/ws-1/inbox/reviews?status=handled&only=routines&limit=8"],
      ["POST", "/v1/workspaces/ws-1/inbox/done", { runIds: ["run-9", "run-12"] }],
      ["DELETE", "/v1/workspaces/ws-1/inbox/done/run-12"],
    ]);

    const approvals = vi.spyOn(chatsApi, "listApprovals").mockResolvedValue([]);
    await inboxApprovalsQuery("ws-1", "handled", 8).queryFn!({} as never);
    await inboxApprovalsQuery("ws-1", "handled").queryFn!({} as never);
    expect(approvals.mock.calls).toEqual([
      ["ws-1", ["allowed", "denied", "expired"], { limit: 8 }],
      ["ws-1", ["allowed", "denied", "expired"], {}],
    ]);
  });

  it("picks the results out itself on a server that can't, and says so when nothing came", async () => {
    const routine = { id: "rt-1", name: "Monday client report", lane: "Fernway", late: false };
    const refused = new ApiError("api", 400, "invalid", "property only should not exist");
    const request = vi.spyOn(api, "request").mockRejectedValueOnce(refused).mockResolvedValueOnce([...apiReviews, { ...apiReviews[0], runId: "run-20", routine }] as never);
    const results = await inboxResultsQuery("ws-1", "open").queryFn!({} as never);
    expect(results.map((result) => result.runId)).toEqual(["run-20"]);
    expect(request.mock.calls.map(([, path]) => path)).toEqual(["/v1/workspaces/ws-1/inbox/reviews?status=open&only=routines", "/v1/workspaces/ws-1/inbox/reviews?status=open"]);

    const down = new ApiError("api", 503, "server_error", "Try again in a moment.");
    request.mockRejectedValue(down);
    await expect(Promise.resolve(inboxResultsQuery("ws-1", "open").queryFn!({} as never))).rejects.toBe(down);
  });
});
