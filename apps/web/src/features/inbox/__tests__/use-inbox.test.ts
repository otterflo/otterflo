import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { canAllow } from "@/features/chats/approval-text";
import { taskKeys } from "@/features/tasks/queries";
import { pendingApprovalsQuery } from "@/lib/api/queries";
import { inboxApprovalsQuery, inboxKeys, reviewNeedsYou } from "../use-inbox";

/** The approvals list as `GET /v1/workspaces/:id/approvals` sends it: a cut input is marked inside `input`. */
const apiList = [
  {
    id: "approval-9",
    runId: "run-1",
    tool: "write_file",
    title: "Save plan.md",
    details: "Otterflo wants to save /General/plan.md.",
    input: { path: "/General/plan.md", content: "Line of the plan\n".repeat(3800), inputTruncated: true },
    requestedFor: { userId: "user-1", name: "Alex Morgan" },
    createdAt: "2026-11-23T10:00:00.000Z",
    status: "pending",
    decision: null,
    message: null,
    decidedAt: null,
    expiresAt: null,
    run: { kind: "chat", chatId: "chat-1", taskId: null, agent: { id: "otterflo", name: "Otterflo" } },
  },
  { id: "approval-10", runId: "run-2", tool: "read_file", title: "Read brief.md", details: "", input: { path: "/General/brief.md" } },
];

describe("Inbox approvals", () => {
  it("marks a cut input from the REST list, whoever filled the shared cache", async () => {
    const queryClient = new QueryClient();
    // The count other screens read loads the same key and keeps the API's rows as they are.
    queryClient.setQueryData(pendingApprovalsQuery("ws-1").queryKey, apiList as never);
    const inbox = inboxApprovalsQuery("ws-1", "pending");
    expect(inbox.queryKey).toEqual(pendingApprovalsQuery("ws-1").queryKey);

    const rows = inbox.select!(queryClient.getQueryData(inbox.queryKey));
    expect(rows.map((row) => [row.id, row.inputTruncated ?? false, canAllow(row)])).toEqual([
      ["approval-9", true, false],
      ["approval-10", false, true],
    ]);
    // Answered approvals read the same way.
    expect(inboxApprovalsQuery("ws-1", "all").select!(apiList)[0]?.inputTruncated).toBe(true);
  });
});

describe("Inbox query keys", () => {
  it("sit under the tasks' key, so refreshing tasks refreshes the Inbox's task rows", async () => {
    const queryClient = new QueryClient();
    const keys = inboxKeys("ws-1");
    for (const key of [keys.reviewList("open", null), keys.reviewList("handled", "2026-11-23T08:00:00.000Z"), keys.task("MKT-12")]) {
      expect(key.slice(0, taskKeys.all("ws-1").length)).toEqual([...taskKeys.all("ws-1")]);
      queryClient.setQueryData(key, []);
    }
    // Another workspace's Inbox stays as it is.
    queryClient.setQueryData(inboxKeys("ws-2").reviewList("open", null), []);

    await queryClient.invalidateQueries({ queryKey: taskKeys.all("ws-1") });

    expect(queryClient.getQueryState(keys.reviewList("open", null))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(keys.reviewList("handled", "2026-11-23T08:00:00.000Z"))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(keys.task("MKT-12"))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(inboxKeys("ws-2").reviewList("open", null))?.isInvalidated).toBe(false);
  });
});

describe("Inbox reviews in Needs you", () => {
  const review = (overrides: Partial<Parameters<typeof reviewNeedsYou>[0]> = {}) => ({
    runId: "run-1",
    agent: { id: "otterflo", name: "Otterflo" },
    files: 2,
    routine: null,
    ...overrides,
  });

  it("leave once nothing of the run waits: kept, rewound or changed since, whatever the API still counts", () => {
    expect(reviewNeedsYou(review(), () => false)).toBe(false);
    expect(reviewNeedsYou(review(), () => true)).toBe(true);
  });

  it("keep the API's word while To review can't say, for a routine's result and for a task with no files", () => {
    expect(reviewNeedsYou(review(), null)).toBe(true);
    expect(reviewNeedsYou(review({ files: 0 }), () => false)).toBe(true);
    expect(reviewNeedsYou(review({ files: null }), () => false)).toBe(true);
    const routine = { id: "r-1", name: "Weekly status", lane: null, dueAt: null, late: false, backup: null };
    expect(reviewNeedsYou(review({ routine }), () => false)).toBe(true);
  });
});
