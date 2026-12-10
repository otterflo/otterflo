import { describe, expect, it } from "vitest";
import { PLAN_FIRST_ELSEWHERE, planFirstBlocked, planFirstInput, withPlanFirst } from "../plan-first";

/*
 * "Plan first" (contracts/agent-runs.md, "Plan first"): what a message's `agent` carries, where
 * plan first can't run, and the chats it is on for. The composer's mode menu: ./mode.test.ts.
 */

const MAC = "mac:3f0c8a52-6d1e-4a8e-9a3c-2a9e7f1b0c11";
const SERVER = "server:4a1d9b63-7e2f-4b9f-8b4d-3b0f8a2c1d22";
const RUNNER = "runner:5b2e0c74-8f3a-4c0a-9c5e-4c1a9b3d2e33";

describe("a message's planFirst", () => {
  it("is sent only while the toggle is on", () => {
    expect(planFirstInput({ on: true })).toEqual({ planFirst: true });
    expect(planFirstInput({ on: false })).toEqual({});
    expect(planFirstInput(null)).toEqual({});
    // As the chat builds the message's agent.
    expect({ id: "claude-code", where: RUNNER, ...planFirstInput({ on: true, blocked: planFirstBlocked(RUNNER) }) }).toEqual({ id: "claude-code", where: RUNNER, planFirst: true });
    expect({ id: "claude-code", ...planFirstInput({ on: false, blocked: null }) }).toEqual({ id: "claude-code" });
  });

  it("is left out where plan first can't run: the person's own Mac, server or cloud machine", () => {
    for (const where of [MAC, SERVER, "machine"]) {
      expect(planFirstBlocked(where)).toBe(PLAN_FIRST_ELSEWHERE);
      expect(planFirstInput({ on: true, blocked: planFirstBlocked(where) })).toEqual({});
    }
    for (const where of [RUNNER, "auto", "cloud", null, undefined]) expect(planFirstBlocked(where)).toBeNull();
  });
});

describe("the chats it is on for", () => {
  it("adds a chat once, takes it out, and keeps the newest 200", () => {
    expect(withPlanFirst(["c1"], "c2", true)).toEqual(["c1", "c2"]);
    expect(withPlanFirst(["c1", "c2"], "c2", true)).toEqual(["c1", "c2"]);
    expect(withPlanFirst(["c1", "c2"], "c1", false)).toEqual(["c2"]);
    const many = Array.from({ length: 200 }, (_, index) => `c${index}`);
    expect(withPlanFirst(many, "new", true)).toHaveLength(200);
    expect(withPlanFirst(many, "new", true).at(-1)).toBe("new");
  });
});
