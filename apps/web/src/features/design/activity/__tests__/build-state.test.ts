import { describe, expect, it } from "vitest";
import { ACTIVE_FOR_MS, type DesignActivityEvent } from "../activity-state";
import {
  buildOnActivity,
  buildOnRender,
  buildPhases,
  emptyBuild,
  expireBuild,
  nextBuildChange,
  SETTLE_HOLD_MS,
  type BuildState,
} from "../build-state";

const claude = { id: "claude-code", name: "Claude Code" };
const alex = { id: "u_alex", name: "Alex Morgan" };
const ARTBOARD = "k3f9x2ab";

// The person opened the design at 10:00:00; the stream stamps events with the server's time.
const OPENED = Date.parse("2026-12-03T10:00:00.000Z");
const iso = (ms: number) => new Date(OPENED + ms).toISOString();

const event = (partial: Partial<DesignActivityEvent>): DesignActivityEvent => ({
  type: "design.activity",
  designNodeId: "d",
  artboard: ARTBOARD,
  oids: ["head01", "cta001"],
  tool: "design_set_html",
  status: "started",
  agent: claude,
  person: alex,
  runId: "run-1",
  at: iso(1_000),
  ...partial,
});

const phases = (state: BuildState, artboard = ARTBOARD) => Object.fromEntries(buildPhases(state, artboard));
const live = (state: BuildState, partial: Partial<DesignActivityEvent>, now: number) => buildOnActivity(state, event(partial), { now });

describe("the halftone build, from the design's activity", () => {
  it("writes on started, settles on done, then clears", () => {
    let state = live(emptyBuild(OPENED), {}, OPENED + 1_000);
    expect(phases(state)).toEqual({ head01: "writing", cta001: "writing" });

    state = live(state, { status: "done", at: iso(2_000) }, OPENED + 2_000);
    expect(phases(state)).toEqual({ head01: "settling", cta001: "settling" });

    // The mask grows over SETTLE_MS; once it is full the attributes go.
    expect(nextBuildChange(state)).toBe(OPENED + 2_000 + SETTLE_HOLD_MS);
    expect(phases(expireBuild(state, OPENED + 2_000 + SETTLE_HOLD_MS - 1))).toEqual({ head01: "settling", cta001: "settling" });
    state = expireBuild(state, OPENED + 2_000 + SETTLE_HOLD_MS);
    expect(phases(state)).toEqual({});
    expect(nextBuildChange(state)).toBeNull();
  });

  it("brings in layers the call made through the mask, even ones it never wrote", () => {
    let state = live(emptyBuild(OPENED), { oids: ["head01"] }, OPENED + 1_000);
    state = live(state, { status: "done", oids: ["head01", "new001"], at: iso(2_000) }, OPENED + 2_000);
    expect(phases(state)).toEqual({ head01: "settling", new001: "settling" });
  });

  it("clears a failed call's layers at once, with no mask", () => {
    let state = live(emptyBuild(OPENED), {}, OPENED + 1_000);
    state = live(state, { status: "failed", oids: ["cta001"], at: iso(1_500) }, OPENED + 1_500);
    expect(phases(state)).toEqual({ head01: "writing" });
  });

  it("settles the writing layers the next drawing of their artboard carries", () => {
    let state = live(emptyBuild(OPENED), {}, OPENED + 1_000);
    // The new HTML is drawn before `done` arrives, and holds head01 but not cta001 yet.
    state = buildOnRender(state, ARTBOARD, (oid) => oid === "head01", OPENED + 1_200);
    expect(phases(state)).toEqual({ head01: "settling", cta001: "writing" });
    // Another artboard's drawing changes nothing here.
    expect(buildOnRender(state, "zzzzzzzz", () => true, OPENED + 1_300)).toBe(state);
  });

  it("runs the mask again on the drawing that comes after done, so it resolves what the agent wrote", () => {
    // The stream says done, then the new HTML is fetched and drawn 300 ms later.
    let state = live(emptyBuild(OPENED), {}, OPENED + 1_000);
    state = live(state, { status: "done", oids: ["head01", "cta001", "new001"], at: iso(2_000) }, OPENED + 2_000);
    state = buildOnRender(state, ARTBOARD, () => true, OPENED + 2_300);
    expect(phases(state)).toEqual({ head01: "settling", cta001: "settling", new001: "settling" });
    expect(nextBuildChange(state)).toBe(OPENED + 2_300 + SETTLE_HOLD_MS);
  });

  it("settles a layer left writing when its done never came, so nothing stays hidden", () => {
    const state = live(emptyBuild(OPENED), {}, OPENED + 1_000);
    expect(nextBuildChange(state)).toBe(OPENED + 1_000 + ACTIVE_FOR_MS);
    expect(phases(expireBuild(state, OPENED + 1_000 + ACTIVE_FOR_MS))).toEqual({ head01: "settling", cta001: "settling" });
  });

  it("keeps each artboard apart, and the same map while an artboard doesn't change", () => {
    let state = live(emptyBuild(OPENED), {}, OPENED + 1_000);
    const before = buildPhases(state, ARTBOARD);
    state = live(state, { artboard: "p7q2m4zz", oids: ["hero01"], at: iso(1_100) }, OPENED + 1_100);
    expect(phases(state, "p7q2m4zz")).toEqual({ hero01: "writing" });
    expect(buildPhases(state, ARTBOARD)).toBe(before);
  });

  it("ignores calls with no artboard or no layers", () => {
    const state = emptyBuild(OPENED);
    expect(live(state, { artboard: null }, OPENED + 1_000)).toBe(state);
    expect(live(state, { oids: [] }, OPENED + 1_000)).toBe(state);
  });
});

describe("no build on simply opening a design", () => {
  it("ignores what the stream replays from before the person was watching", () => {
    const state = emptyBuild(OPENED);
    expect(live(state, { at: iso(-4_000) }, OPENED + 10)).toBe(state);
    expect(live(state, { status: "done", at: iso(-1) }, OPENED + 10)).toBe(state);
    expect(live(state, { at: "not a time" }, OPENED + 10)).toBe(state);
  });

  it("doesn't build again what a reconnect's replay repeats", () => {
    let state = live(emptyBuild(OPENED), {}, OPENED + 1_000);
    state = live(state, { status: "done", at: iso(2_000) }, OPENED + 2_000);
    state = expireBuild(state, OPENED + 2_000 + SETTLE_HOLD_MS);
    // The connection dropped and came back: the same two events arrive again.
    const replayed = live(live(state, {}, OPENED + 9_000), { status: "done", at: iso(2_000) }, OPENED + 9_000);
    expect(phases(replayed)).toEqual({});
  });

  it("adds nothing on an artboard's first drawing", () => {
    const state = emptyBuild(OPENED);
    expect(buildOnRender(state, ARTBOARD, () => true, OPENED + 50)).toBe(state);
    expect(phases(state)).toEqual({});
    expect(buildPhases(null, ARTBOARD).size).toBe(0);
  });
});

describe("reduced motion", () => {
  it("builds nothing: layers simply appear", () => {
    const state = emptyBuild(OPENED);
    expect(buildOnActivity(state, event({}), { now: OPENED + 1_000, reducedMotion: true })).toBe(state);
    expect(buildOnActivity(state, event({ status: "done" }), { now: OPENED + 1_000, reducedMotion: true })).toBe(state);
  });
});
