import { describe, expect, it } from "vitest";
import { applyRunEvent, emptyRunState, runEndParts } from "@/features/chats/run-state";
import { parseRunEvent } from "@/features/chats/run-types";
import { applyRunEvent as applyTaskRunEvent, emptyRunView } from "@/features/tasks/run-events";
import { opensSignIn } from "@/features/run-locations/place-picker";

const LIMIT = { window: "five_hour", resetsAt: "2026-11-28T15:40:00.000Z" };
const FAILED = { seq: 4, error: "Your Claude plan's 5-hour limit ran out. It resets in 2 hours 10 minutes.", usage: { inputTokens: 1, outputTokens: 1, costCents: 0 }, planLimit: LIMIT };

describe("a run on a cloud machine that hit the Claude plan's limit", () => {
  it("keeps the limit in a chat's run, for the line under its error, and never for a reader it's hidden from", () => {
    const state = applyRunEvent(emptyRunState("r1"), parseRunEvent("run.failed", FAILED)!);
    expect(state.planLimit).toEqual(LIMIT);
    expect(runEndParts(state)).toMatchObject({ error: FAILED.error, planLimit: LIMIT });
    const hidden = applyRunEvent(emptyRunState("r2"), parseRunEvent("run.failed", { seq: 4, hidden: true, sources: ["/Finance"], planLimit: LIMIT })!);
    expect(hidden.planLimit).toBeNull();
    expect(applyRunEvent(emptyRunState("r3"), parseRunEvent("run.failed", { seq: 4, error: "Something else." })!).planLimit).toBeNull();
  });

  it("keeps the limit in a task's run card", () => {
    expect(applyTaskRunEvent(emptyRunView, "run.failed", FAILED).planLimit).toEqual(LIMIT);
    expect(applyTaskRunEvent(emptyRunView, "run.failed", { error: "Something else." }).planLimit).toBeNull();
  });
});

describe("the picker's cloud machine", () => {
  it("opens the sign-in only while it is signed out", () => {
    expect(opensSignIn({ kind: "machine", state: "signed_out" })).toBe(true);
    expect(opensSignIn({ kind: "machine", state: "ready" })).toBe(false);
    expect(opensSignIn({ kind: "server", state: "signed_out" })).toBe(false);
    expect(opensSignIn(undefined)).toBe(false);
  });
});
