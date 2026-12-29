// @vitest-environment node
import { describe, expect, it } from "vitest";
import { parseApproval } from "../run-types";

/** A write card as the approvals list sends it. */
const card = (more: Record<string, unknown> = {}) =>
  parseApproval({
    id: "a1",
    runId: "run-1",
    tool: "run_plugin_api",
    title: "Send this email to riley@globex.example?",
    details: "",
    input: {},
    requestedFor: { userId: "u1", name: "Alex Morgan" },
    createdAt: "2026-12-26T08:51:00.000Z",
    status: "allowed",
    decision: "allow_once",
    run: { kind: "chat", chatId: "c1", taskId: null, agent: { id: "otterflo", name: "Otterflo" }, title: "Exports email" },
    ...more,
  });

describe("what an approval says beside its call", () => {
  it("where it ran, by name", () => {
    expect(card()?.run?.title).toBe("Exports email");
  });

  it("what became of a write: a yes alone doesn't say that it went out", () => {
    expect(card({ outcome: { state: "failed", at: "2026-12-26T09:31:04.000Z", reason: "It didn't go out: the mail server can't be reached." } })?.outcome).toEqual({
      state: "failed",
      at: "2026-12-26T09:31:04.000Z",
      reason: "It didn't go out: the mail server can't be reached.",
    });
    // Nobody knows any more, another kind of card, or a word this page doesn't know: it says nothing.
    for (const outcome of [null, undefined, {}, { state: "lost", at: "" }]) expect(card({ outcome })?.outcome).toBeUndefined();
  });

  it("which card a changed one took the place of, and the other way round", () => {
    const plugin = { account: { id: "p1", provider: "imap", providerName: "Email (IMAP)", name: "Acme support inbox" }, preview: { kind: "email", to: [], cc: [], bcc: [], subject: "", body: "", attachments: [], messages: 1 } };
    expect(card({ plugin: { ...plugin, replaces: "a0" } })?.plugin?.replaces).toBe("a0");
    expect(card({ status: "canceled", plugin: { ...plugin, replacedBy: "a2" } })?.plugin?.replacedBy).toBe("a2");
    expect(card({ plugin })?.plugin).not.toHaveProperty("replacedBy");
  });

  it("what a routine would get more of", () => {
    expect(card({ tool: "update_routine", routine: { id: "r1", raises: ["plan", 3] } })?.routine).toEqual({ id: "r1", raises: ["plan"] });
    expect(card({ routine: null })?.routine).toBeUndefined();
  });

  it("nothing of it on a card hidden from the reader", () => {
    const hidden = card({ hidden: true, outcome: { state: "sent", at: "", reason: null }, routine: { id: "r1", raises: [] } });
    expect(hidden).not.toHaveProperty("outcome");
    expect(hidden).not.toHaveProperty("routine");
  });
});
