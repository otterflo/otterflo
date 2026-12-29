import { describe, expect, it } from "vitest";
import { ASK_TO_MERGE } from "@/features/swarms/fixtures";
import { applyRunEvents, emptyRunState, type RunState } from "../run-state";
import { parseRunEvent, type RunEvent } from "../run-types";
import { heardOf, inWords, toSay, type Heard } from "../thread-voice";
import { ALEX, message, SAM } from "./open-chat-fixtures";

/* What a screen reader hears of a chat: one thing at a time, whole, and nothing twice. */

const quiet: Heard = { chatId: "chat-1", runId: null, agent: "Otterflo", working: false, trouble: null, asks: null, newest: null };
const newest = (change: Parameters<typeof message>[0], mine = false): NonNullable<Heard["newest"]> => {
  const one = message(change);
  return { id: one.id, at: one.createdAt, mine, message: one };
};
const sam = { userId: SAM.userId, agent: null, name: SAM.name };
const otterflo = { userId: null, agent: { id: "otterflo", name: "Otterflo" }, name: "Otterflo" };

describe("what is said as a chat goes on", () => {
  it("that an agent works, once for each run", () => {
    const working = { ...quiet, runId: "run-1", working: true };
    expect(toSay(quiet, working)).toBe("Otterflo is working");
    expect(toSay(working, { ...working })).toBeNull();
    expect(toSay(working, { ...working, runId: "run-2" })).toBe("Otterflo is working");
    // A chat opened in the middle of one says so too.
    expect(toSay(null, working)).toBe("Otterflo is working");
  });

  it("what waits for the person, before anything else, and not again while it waits", () => {
    const asks = { ...quiet, runId: "run-1", asks: { id: "ap-1", what: "Run a command?" }, newest: newest({ id: "m2", role: "assistant", content: "Let me check", author: otterflo }) };
    expect(toSay({ ...quiet, runId: "run-1", working: true, newest: newest({ id: "m1" }, true) }, asks)).toBe("Otterflo is waiting for you: Run a command?");
    expect(toSay(asks, { ...asks })).toBeNull();
    expect(toSay(asks, { ...asks, asks: { id: "ap-2", what: "Save plan.md?" } })).toBe("Otterflo is waiting for you: Save plan.md?");
  });

  it("a whole new message by anybody else, never the person's own, and nothing of what only loaded", () => {
    const before = { ...quiet, newest: newest({ id: "m1" }, true) };
    const later = { createdAt: "2026-11-22T09:05:00.000Z" };
    expect(toSay(before, { ...before, newest: newest({ id: "m2", content: "Use the **Q4** numbers", author: sam, ...later }) })).toBe("Sam: Use the Q4 numbers");
    expect(toSay(before, { ...before, newest: newest({ id: "m2", content: "Thanks", ...later }, true) })).toBeNull();
    expect(toSay(quiet, before)).toBeNull();
    expect(toSay({ ...before, chatId: "chat-2" }, { ...before, newest: newest({ id: "m2", author: sam, ...later }) })).toBeNull();
  });

  it("what went wrong, once, but not of a run that failed before the chat was opened", () => {
    const failed = { ...quiet, runId: "run-1", trouble: "The model is overloaded." };
    expect(toSay({ ...quiet, runId: "run-1", working: true }, failed)).toBe("The model is overloaded.");
    expect(toSay(failed, { ...failed })).toBeNull();
    expect(toSay(null, failed)).toBeNull();
  });
});

describe("a message in words", () => {
  it("says who wrote it, plain, and how long ones go on", () => {
    expect(inWords(message({ id: "m1", role: "assistant", content: "# Done\n\nSaved [the plan](/w/acme/f/plan).", author: otterflo }))).toBe("Otterflo: Done Saved the plan.");
    expect(inWords(message({ id: "m1", content: "word ".repeat(600), author: sam }))).toMatch(/^Sam: word .{1,1200}…$/);
  });

  it("says nothing of one the reader can't see", () => {
    const words = inWords(message({ id: "m1", role: "assistant", content: "The margin is 41%", hidden: true, sources: ["Finance"], author: otterflo }));
    expect(words).toBe("Otterflo: Answer hidden");
  });
});

describe("what there is to hear of a run", () => {
  const run = (...events: Array<[string, Record<string, unknown>]>): RunState =>
    applyRunEvents(
      emptyRunState("run-1"),
      [["run.started", { run: { id: "run-1", status: "running", chatId: "chat-1", startedBy: ALEX, agent: { id: "codex", name: "Codex", harness: "codex" }, model: { provider: "openai", id: "x" } } }] as const, ...events]
        .map(([type, data], index) => parseRunEvent(type, { seq: index + 1, ...data }))
        .filter((event): event is RunEvent => event !== null),
    );
  const heard = (state: RunState, viewer = ALEX) => heardOf({ chatId: "chat-1", run: state, newest: null, viewerId: viewer.userId, fallbackAgent: "the agent" });
  const waits = run(["approval.requested", { approval: ASK_TO_MERGE }], ["run.status", { status: "waiting_approval" }]);

  it("is its agent at work, until a card waits for this very person", () => {
    expect(heard(run())).toMatchObject({ agent: "Codex", working: true, asks: null, trouble: null });
    expect(heard(waits)).toMatchObject({ working: false, asks: { id: ASK_TO_MERGE.id } });
    expect(heard(waits, SAM)).toMatchObject({ working: true, asks: null });
  });

  it("isn't a merge that was settled on GitHub", () => {
    const merged = { ...ASK_TO_MERGE, pullRequest: { ...(ASK_TO_MERGE.pullRequest as object), state: "merged" } };
    expect(heard(run(["approval.requested", { approval: merged }])).asks).toBeNull();
  });

  it("is why it failed, but not to somebody it hides that from", () => {
    expect(heard(run(["run.failed", { error: "The model is overloaded." }])).trouble).toBe("The model is overloaded.");
    expect(heard(run(["run.failed", { hidden: true, source: "Finance" }])).trouble).toBeNull();
    expect(heard(emptyRunState("run-2"))).toMatchObject({ agent: "the agent", working: false, trouble: null });
  });
});
