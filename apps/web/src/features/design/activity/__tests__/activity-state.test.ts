import { describe, expect, it } from "vitest";
import { ACTIVE_FOR_MS, agentTargets, bannerText, parseDesignEvent, recentRuns, reduceActivity, type DesignActivityEvent } from "../activity-state";

const claude = { id: "claude-code", name: "Claude Code" };
const skyler = { id: "u_skyler", name: "Skyler Nash" };

const event = (partial: Partial<DesignActivityEvent>): DesignActivityEvent => ({
  type: "design.activity",
  designNodeId: "d",
  artboard: "k3f9x2ab",
  oids: ["head01"],
  tool: "design_update_styles",
  status: "started",
  agent: claude,
  person: skyler,
  runId: "run-1",
  at: "2026-11-25T10:00:00.000Z",
  ...partial,
});

const at = (iso: string) => Date.parse(iso);

describe("reading the design's stream", () => {
  it("reads activity, change and comment events", () => {
    expect(parseDesignEvent(JSON.stringify(event({})))).toMatchObject({ type: "design.activity", runId: "run-1", oids: ["head01"] });
    expect(parseDesignEvent(JSON.stringify({ type: "design.changed", nodeIds: ["a", 2] }))).toEqual({ type: "design.changed", nodeIds: ["a"] });
    expect(parseDesignEvent(JSON.stringify({ type: "design.comment", commentId: "c", threadId: "t", action: "created" }))).toMatchObject({ type: "design.comment" });
  });

  it("takes calls made outside a run (a workspace API key)", () => {
    expect(parseDesignEvent(JSON.stringify(event({ runId: null })))).toMatchObject({ runId: null });
  });

  it("ignores what it can't read", () => {
    expect(parseDesignEvent("not json")).toBeNull();
    expect(parseDesignEvent(JSON.stringify({ type: "design.activity", status: "started" }))).toBeNull();
    expect(parseDesignEvent(JSON.stringify({ type: "other" }))).toBeNull();
    expect(parseDesignEvent(JSON.stringify(event({ status: "weird" as "done" })))).toBeNull();
  });
});

describe("what agents are doing", () => {
  it("knows what a run is setting between started and done, and what it set last", () => {
    let state = reduceActivity(new Map(), event({}));
    const now = at("2026-11-25T10:00:01.000Z");
    expect(agentTargets(recentRuns(state, now))).toEqual([expect.objectContaining({ artboard: "k3f9x2ab", oids: ["head01"] })]);
    state = reduceActivity(state, event({ status: "done", oids: ["head01", "new001"], at: "2026-11-25T10:00:02.000Z" }));
    const run = recentRuns(state, now)[0]!;
    expect(run.current).toBeNull();
    expect(run.last?.oids).toEqual(["head01", "new001"]);
  });

  it("shows the banner for 30 s after the run's last event", () => {
    const state = reduceActivity(new Map(), event({}));
    expect(bannerText(recentRuns(state, at("2026-11-25T10:00:10.000Z")))).toBe("Claude Code is designing");
    expect(recentRuns(state, at("2026-11-25T10:00:00.000Z") + ACTIVE_FOR_MS)).toEqual([]);
  });

  it("names every agent at work", () => {
    let state = reduceActivity(new Map(), event({}));
    state = reduceActivity(state, event({ runId: "run-2", agent: { id: "codex", name: "Codex" } }));
    expect(bannerText(recentRuns(state, at("2026-11-25T10:00:01.000Z")))).toBe("Claude Code and Codex are designing");
    expect(bannerText([])).toBeNull();
  });

  it("keeps calls outside a run apart by agent and person", () => {
    let state = reduceActivity(new Map(), event({ runId: null }));
    state = reduceActivity(state, event({ runId: null, person: { id: "u_sam", name: "Sam" } }));
    expect(state.size).toBe(2);
  });

  it("doesn't go back in time when the replay repeats older events", () => {
    let state = reduceActivity(new Map(), event({ status: "done", at: "2026-11-25T10:00:05.000Z" }));
    const before = state;
    state = reduceActivity(state, event({ status: "started", at: "2026-11-25T10:00:01.000Z" }));
    expect(state).toBe(before);
  });

  it("remembers the artboards a run touched", () => {
    let state = reduceActivity(new Map(), event({}));
    state = reduceActivity(state, event({ artboard: "p0q1r2cd", at: "2026-11-25T10:00:03.000Z" }));
    state = reduceActivity(state, event({ artboard: "k3f9x2ab", at: "2026-11-25T10:00:04.000Z" }));
    expect(state.get("run-1")?.artboards).toEqual(["k3f9x2ab", "p0q1r2cd"]);
  });
});
