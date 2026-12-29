import { describe, expect, it, vi } from "vitest";
import { parseApproval, type Approval, type ApprovalOutcome } from "@/features/chats/run-types";
import { EMAIL_CARD } from "@/features/plugins/__tests__/fixtures";
import { saysOf, sayWhenOut } from "../outcome-toast";

const sent = { calls: 1, people: ["riley@acme.example"] };
const ended = (state: ApprovalOutcome["state"], reason: string | null = null, unsure?: true) =>
  ({ id: "a1", status: "allowed", outcome: { state, at: "2026-12-28T10:00:00.000Z", reason, ...(unsure ? { unsure } : {}) } }) as unknown as Approval;
const says = (approval: Approval) => saysOf(approval, EMAIL_CARD, sent);

describe("what a yes became, said in passing", () => {
  it("is Sent only once the server says so", () => {
    expect(says(ended("sending"))).toBeNull();
    expect(says(ended("sent"))).toMatchObject({ good: true });
  });

  it("says why it didn't go out, and the same words only once", () => {
    expect(says(ended("failed", "It didn't go out: the account is signed out."))).toEqual({ good: false, words: "It didn't go out", why: "The account is signed out." });
    expect(says(ended("partly", null))).toEqual({ good: false, words: "Some of it didn't go out" });
  });

  it("never says it didn't go out when nobody can tell", () => {
    expect(says(ended("failed", "We can't tell whether it went out. Check the account before you send it again.", true))).toEqual({
      good: false,
      words: "We can't tell whether it went out",
      why: "Check the account before you send it again.",
    });
    expect(says(ended("partly", null, true))).toEqual({ good: false, words: "We can't tell whether all of it went out" });
  });

  it("reads that nobody can tell from the server's answer", () => {
    const read = (outcome: object) => parseApproval({ id: "a1", runId: "r1", tool: "run_plugin_api", title: "Send this email", status: "allowed", requestedFor: { userId: "u", name: "Alex Morgan" }, createdAt: "2026-12-28T10:00:00.000Z", outcome })?.outcome;
    expect(read({ state: "failed", at: "x", reason: "r", unsure: true })).toMatchObject({ unsure: true });
    expect(read({ state: "failed", at: "x", reason: "r" })).not.toHaveProperty("unsure");
  });

  it("asks until it is known, and what went wrong stays until it is read", async () => {
    const answers = [ended("sending"), ended("failed", "It didn't go out: the account is signed out.")];
    const say = { success: vi.fn(), error: vi.fn() };
    await sayWhenOut(ended("sending"), EMAIL_CARD, sent, { read: async () => answers.shift() ?? null, every: 0, say });
    expect(say.success).not.toHaveBeenCalled();
    expect(say.error).toHaveBeenCalledExactlyOnceWith("It didn't go out", { description: "The account is signed out.", duration: Number.POSITIVE_INFINITY });
  });
});
