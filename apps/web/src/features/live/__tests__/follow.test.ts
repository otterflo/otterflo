import { describe, expect, it } from "vitest";
import { followLabel, followReducer, IDLE, isTypingKey, type FollowEvent, type FollowState, type FollowTarget } from "../follow";

const SAM: FollowTarget = { kind: "person", userId: "u_sam", name: "Sam Taylor", color: "#2563EB" };
const AGENT: FollowTarget = { kind: "agent", agentId: "claude-code", name: "Claude Code", userId: "u_jordan" };
const PRICING = { activity: "files", node: "8c2e5a3c-1f2b-4c3d-9e8f-0a1b2c3d4e5f" };
const PLAN = { activity: "files", node: "2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091" };

function run(events: FollowEvent[], from: FollowState = IDLE) {
  let state = from;
  const effects: unknown[] = [];
  for (const event of events) {
    const next = followReducer(state, event);
    state = next.state;
    effects.push(...next.effects);
  }
  return { state, effects };
}

describe("following someone", () => {
  it("opens what they open, once per place", () => {
    const { state, effects } = run([
      { type: "follow", target: SAM },
      { type: "moved", place: PRICING, openable: true },
      { type: "moved", place: PRICING, openable: true },
      { type: "moved", place: PLAN, openable: true },
    ]);
    expect(effects).toEqual([
      { type: "open", place: PRICING },
      { type: "open", place: PLAN },
    ]);
    expect(state).toMatchObject({ status: "following", place: PLAN, notice: null });
  });

  it("stays put and says so when they open a file the follower can't", () => {
    const { state, effects } = run([
      { type: "follow", target: SAM },
      { type: "moved", place: PRICING, openable: true },
      { type: "moved", place: { activity: "files", node: null }, openable: false },
    ]);
    expect(effects).toEqual([{ type: "open", place: PRICING }]);
    expect(state).toMatchObject({ status: "following", place: PRICING, notice: "You can't follow Sam there" });
    // Back somewhere the follower can go: the notice goes.
    expect(followReducer(state, { type: "moved", place: PLAN, openable: true }).state).toMatchObject({ notice: null, place: PLAN });
  });

  it("stops on Esc, the follower's typing or scrolling, and when the person leaves", () => {
    for (const reason of ["escape", "typing", "scrolling", "gone"] as const) {
      const { state } = run([{ type: "follow", target: SAM }, { type: "moved", place: PRICING, openable: true }, { type: "stop", reason }]);
      expect(state).toEqual({ status: "idle", stopped: reason });
    }
  });

  it("stops when the follower goes somewhere else by themselves, not when the follow took them there", () => {
    const following = run([{ type: "follow", target: SAM }, { type: "moved", place: PRICING, openable: true }]).state;
    expect(followReducer(following, { type: "navigated", place: PRICING }).state).toBe(following);
    expect(followReducer(following, { type: "navigated", place: PLAN }).state).toEqual({ status: "idle", stopped: "navigation" });
    // Before the follow has taken them anywhere, their own place doesn't count.
    const fresh = run([{ type: "follow", target: SAM }]).state;
    expect(followReducer(fresh, { type: "navigated", place: PLAN }).state).toBe(fresh);
  });

  it("switches to someone else, and ignores events while idle", () => {
    const sam = run([{ type: "follow", target: SAM }]).state;
    const agent = followReducer(sam, { type: "follow", target: AGENT }).state;
    expect(agent).toMatchObject({ status: "following", target: AGENT, place: null });
    expect(followReducer(IDLE, { type: "moved", place: PRICING, openable: true })).toEqual({ state: IDLE, effects: [] });
    expect(followReducer(IDLE, { type: "stop", reason: "escape" }).state).toBe(IDLE);
  });

  it("labels the chip with the first name, and tells typing from shortcuts", () => {
    expect(followLabel(SAM)).toBe("Following Sam");
    expect(followLabel(AGENT)).toBe("Following Claude");
    expect(isTypingKey({ key: "a", metaKey: false, ctrlKey: false, altKey: false })).toBe(true);
    expect(isTypingKey({ key: "k", metaKey: true, ctrlKey: false, altKey: false })).toBe(false);
    expect(isTypingKey({ key: "Shift", metaKey: false, ctrlKey: false, altKey: false })).toBe(false);
    expect(isTypingKey({ key: "Escape", metaKey: false, ctrlKey: false, altKey: false })).toBe(false);
  });
});
