import { describe, expect, it } from "vitest";
import type { Approval } from "@/features/chats/run-types";
import type { InboxItem } from "@/features/inbox/use-inbox";
import type { InstructionsRequest } from "@/features/instructions/types";
import { EMAIL_CARD } from "@/features/plugins/__tests__/fixtures";
import { inboxCard, taskKey, waitingCards } from "../waiting";

const approval = (patch: Partial<Approval> = {}): Approval => ({
  id: "a1",
  runId: "run-1",
  tool: "send_email",
  title: "Send the Fernway launch email",
  details: "To 1,240 subscribers, Thursday at 9 AM.",
  input: {},
  requestedFor: { userId: "u-alex", name: "Alex Morgan" },
  createdAt: "2026-12-08T09:00:00.000Z",
  status: "pending",
  decision: null,
  message: null,
  decidedAt: null,
  expiresAt: null,
  run: { kind: "task", chatId: null, taskId: "FER-12", agent: { id: "otterflo", name: "Otterflo" } },
  ...patch,
});

const approvalItem = (patch: Partial<Approval> = {}, at = "2026-12-08T09:00:00.000Z"): InboxItem => ({
  kind: "approval",
  key: `approval:${patch.id ?? "a1"}`,
  at,
  agentId: "otterflo",
  agentName: "Otterflo",
  agent: { id: "otterflo" },
  approval: approval(patch),
  context: { id: "FER-12", title: "Spring launch email" },
});

const request = (patch: Partial<InstructionsRequest> = {}): InstructionsRequest => ({
  id: "req-1",
  kind: "instructions_request",
  scope: "team",
  team: { id: "t-fernway", name: "Fernway" },
  diff: "+ Launch emails go out on Thursdays at 9 AM.",
  reason: "Launch emails go out on Thursdays at 9 AM.",
  asker: { person: { userId: "u-sam", name: "Sam Taylor" }, agent: { id: "otterflo", name: "Otterflo" }, device: null, runId: null },
  status: "pending",
  decidedBy: null,
  message: null,
  version: null,
  createdAt: "2026-12-08T08:00:00.000Z",
  expiresAt: "2026-12-15T08:00:00.000Z",
  handledAt: null,
  doneAt: null,
  ...patch,
});

describe("Waiting on you", () => {
  it("asks an approval as a question with Approve and Look first, from its agent", () => {
    const card = inboxCard(approvalItem())!;
    expect(card.title).toBe("Send the Fernway launch email?");
    expect(card.body).toBe("To 1,240 subscribers, Thursday at 9 AM.");
    expect(card.from).toEqual({ kind: "agent", name: "Otterflo" });
    expect(card.actions.map((action) => action.label)).toEqual(["Approve", "Look first"]);
    expect(card.teamKey).toBe("FER");
  });

  it("never approves from Home what the person can't see in full", () => {
    expect(inboxCard(approvalItem({ hidden: true }))!.actions.map((action) => action.id)).toEqual(["look"]);
    expect(inboxCard(approvalItem({ inputTruncated: true }))!.actions.map((action) => action.id)).toEqual(["look"]);
  });

  it("sends no email and posts nothing from Home, where only its title shows", () => {
    for (const plugin of [EMAIL_CARD, { ...EMAIL_CARD, inputs: undefined }, null]) {
      const card = inboxCard(approvalItem({ tool: "run_plugin_api", title: "Send this email to 3 people?", plugin }))!;
      expect(card.title).toBe("Send this email to 3 people?");
      expect(card.actions.map((action) => action.label)).toEqual(["Look first"]);
    }
  });

  it("nor through an app of the person's own, on their own computer", () => {
    const details = "It uses send_email on gmail, one of your Claude Code's MCP servers.";
    expect(inboxCard(approvalItem({ tool: "send_email", title: "send_email", details }))!.actions.map((action) => action.label)).toEqual(["Look first"]);
  });

  it("puts a review's files in a plain sentence with Review", () => {
    const item: InboxItem = {
      kind: "review",
      key: "review:run-2",
      at: "2026-12-08T10:00:00.000Z",
      agentId: "otterflo",
      agentName: "Otterflo",
      agent: { id: "otterflo" },
      review: { runId: "run-2", kind: "chat", taskId: null, chatId: "c1", path: null, agent: { id: "otterflo", name: "Otterflo" }, status: "finished", finishedAt: "2026-12-08T10:00:00.000Z", files: 6, kept: 0, rewound: 0, lines: null, doneAt: null, reviewedAt: null, handledAt: null, routine: null },
      context: { id: null, title: "Social posts" },
    };
    const card = inboxCard(item)!;
    expect(card.title).toBe("Check Social posts");
    expect(card.body).toBe("6 files changed. Keep them or put the old ones back.");
    expect(card.actions).toEqual([{ id: "review", label: "Review" }]);
  });

  it("offers Add and Not now on a suggested change to the guide, and counts the Inbox's other kinds", () => {
    const { cards, total } = waitingCards({ inbox: [approvalItem()], instructions: [request(), request({ id: "req-2", status: "approved" })], otherCount: 2 });
    expect(cards.map((card) => card.key)).toEqual(["approval:a1", "instructions:req-1"]);
    expect(cards[1]!.title).toBe("Otterflo suggests adding to Fernway's guide");
    expect(cards[1]!.actions.map((action) => action.label)).toEqual(["Add", "Not now"]);
    expect(total).toBe(4);
  });

  it("reads a team's key from a task ID", () => {
    expect(taskKey("MKT-12")).toBe("MKT");
    expect(taskKey("not a task")).toBeNull();
    expect(taskKey(null)).toBeNull();
  });
});
