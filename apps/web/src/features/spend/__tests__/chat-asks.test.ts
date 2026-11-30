import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChatAskedMessages } from "../ask";
import { carriesMessage, chatAsks, parseSpendRequest, withRequest, type SpendRequest } from "../requests";

/*
 * A chat message a budget refused, once its person asks to go over (W44; contracts/spend.md,
 * `content`): it leaves the composer and waits above it until it is sent, so it is never sent
 * twice, and comes back to edit when it isn't sent.
 */

const marketing = { id: "b-1", scope: "team", name: "Marketing", teamId: "t-1", userId: null } as const;

function asked(id: string, overrides: Record<string, unknown> = {}, run: Record<string, unknown> = {}): SpendRequest {
  return parseSpendRequest({
    id,
    status: "pending",
    role: "asker",
    budget: { ...marketing, month: "2026-11", limitCents: 100, raisedCents: 0, spentCents: 100, heldCents: 0 },
    month: "2026-11",
    askedBy: { userId: "u-casey", name: "Casey Carter" },
    run: { kind: "chat", taskId: null, chatId: "chat-1", title: "Webinar", agent: { id: "otterflo", name: "Otterflo" }, maxCostCents: 500, maxMinutes: 30, content: "Now draft the speaker notes.", ...run },
    allowCents: 500,
    spenders: [],
    createdAt: "2026-11-23T10:00:00.000Z",
    expiresAt: "2026-11-30T10:00:00.000Z",
    ...overrides,
  })!;
}

describe("a chat's asked messages", () => {
  it("reads the message a request sends, which only its asker gets", () => {
    expect(asked("r-1").run.content).toBe("Now draft the speaker notes.");
    expect(asked("r-2", { role: "approver" }, { chatId: null, title: null, content: null }).run.content).toBeNull();
  });

  it("shows the asker's waiting message in its chat, and nowhere else", () => {
    const requests = [
      asked("r-1"),
      asked("r-2", {}, { chatId: "chat-2" }),
      // An approver's view of someone else's request, a task's request, and a stopped run carried on (its own notice).
      asked("r-3", { role: "approver" }, { content: null }),
      asked("r-4", {}, { kind: "task", taskId: "MKT-1", chatId: null, content: null }),
      asked("r-5", {}, { stoppedRunId: "run-7", content: "Carry on where you stopped." }),
    ];
    expect(chatAsks(requests, "chat-1")).toEqual([{ requestId: "r-1", content: "Now draft the speaker notes.", state: "waiting", reason: null }]);
    expect(chatAsks(requests, null)).toEqual([]);
  });

  it("drops a message once it was sent, and keeps one that wasn't, saying why, until it's marked done", () => {
    const decidedBy = { userId: "u-dana", name: "Dana Brooks" };
    const requests = [
      asked("allowed", { status: "allowed", decidedBy, startedRunId: "run-1" }),
      asked("raised", { status: "raised", decidedBy, raisedCents: 10_000, startedRunId: "run-2" }),
      asked("denied", { status: "denied", decidedBy, createdAt: "2026-11-23T09:00:00.000Z" }),
      asked("expired", { status: "expired" }),
      asked("stuck", { status: "raised", decidedBy, raisedCents: 10_000, startError: "A run is going in this chat." }),
      asked("done", { status: "denied", decidedBy, doneAt: "2026-11-23T12:00:00.000Z" }),
    ];
    expect(chatAsks(requests, "chat-1").map((ask) => [ask.requestId, ask.state, ask.reason])).toEqual([
      ["denied", "not_sent", "Dana didn't let it go over Marketing's budget"],
      ["expired", "not_sent", "Nobody answered within 7 days"],
      ["stuck", "not_sent", "Dana raised the budget, but it couldn't start: A run is going in this chat."],
    ]);
  });

  it("knows when asking again answered an earlier request, so the new message stays in the composer", () => {
    expect(carriesMessage(asked("r-1"), "  Now draft the speaker notes. ")).toBe(true);
    expect(carriesMessage(asked("r-1"), "Something else.")).toBe(false);
    // A server that doesn't send the message is taken at its word.
    expect(carriesMessage(asked("r-1", {}, { content: null }), "Something else.")).toBe(true);
  });

  it("puts a request that just came back in the open list, once", () => {
    const first = asked("r-1");
    const answered = asked("r-1", { status: "denied" });
    expect(withRequest(undefined, first)).toBeUndefined();
    expect(withRequest([], first)?.map((item) => item.id)).toEqual(["r-1"]);
    expect(withRequest([first, asked("r-2")], answered)?.map((item) => [item.id, item.status])).toEqual([
      ["r-1", "denied"],
      ["r-2", "pending"],
    ]);
  });

  it("draws a waiting message with when it sends, and one not sent with why and Edit", () => {
    const html = renderToStaticMarkup(
      createElement(
        QueryClientProvider,
        { client: new QueryClient() },
        createElement(ChatAskedMessages, {
          workspaceId: "ws-1",
          asks: [
            { requestId: "r-1", content: "Now draft the speaker notes.", state: "waiting", reason: null },
            { requestId: "r-2", content: "And the slides.", state: "not_sent", reason: "Dana didn't let it go over Marketing's budget" },
          ],
          onEdit: () => undefined,
        }),
      ),
    );
    expect(html).toContain("Now draft the speaker notes.");
    expect(html).toContain("Sends once an owner or admin allows it");
    expect(html).toContain("Not sent: Dana didn&#x27;t let it go over Marketing&#x27;s budget");
    expect(html.match(/>Edit</g)).toHaveLength(1);
  });
});
