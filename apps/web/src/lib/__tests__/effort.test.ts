import { describe, expect, it } from "vitest";
import {
  DEFAULT_EFFORT,
  EFFORTS,
  effortHints,
  effortLabels,
  effortPickIn,
  effortPickLeft,
  effortPickMade,
  isAutoModel,
  isEffort,
  pickEffort,
  readRouted,
  restartModel,
  routedLine,
  type EffortPick,
} from "../effort";

describe("an effort picked in a chat's composer", () => {
  it("applies in its own chat only", () => {
    const pick: EffortPick = { chatId: "c1", effort: "high" };
    expect(effortPickIn(pick, "c1")).toBe("high");
    expect(effortPickIn(pick, "c2")).toBeNull();
    expect(effortPickIn(pick, null)).toBeNull();
    expect(effortPickIn(null, "c1")).toBeNull();
  });

  it("moves to the chat a new chat's first message makes, so the next new chat starts from the defaults", () => {
    const made = effortPickMade({ chatId: null, effort: "ultra" }, "c-new");
    expect(made).toEqual({ chatId: "c-new", effort: "ultra" });
    expect(effortPickIn(made, "c-new")).toBe("ultra");
    // The next new chat: nothing picked there yet.
    expect(effortPickIn(made, null)).toBeNull();
    // A pick made in an existing chat stays where it was.
    expect(effortPickMade({ chatId: "c1", effort: "low" }, "c-new")).toEqual({ chatId: "c1", effort: "low" });
    expect(effortPickMade(null, "c-new")).toBeNull();
  });

  it("goes when a new chat is left unsent", () => {
    expect(effortPickLeft({ chatId: null, effort: "max" })).toBeNull();
    expect(effortPickLeft({ chatId: "c1", effort: "max" })).toEqual({ chatId: "c1", effort: "max" });
    expect(effortPickLeft(null)).toBeNull();
  });
});

describe("starting a run again, or carrying it on", () => {
  const sonnet = { provider: "anthropic", id: "claude-sonnet-5-5" };

  it("keeps Auto and the effort of a built-in agent's run on Auto", () => {
    expect(restartModel({ agent: { id: "otterflo" }, model: sonnet, auto: true, effort: "ultra" })).toEqual({
      model: { provider: "auto", id: "auto" },
      effort: "ultra",
    });
  });

  it("keeps a run's own model and effort when it wasn't on Auto", () => {
    expect(restartModel({ agent: { id: "otterflo" }, model: sonnet, auto: false, effort: "high" })).toEqual({ model: sonnet, effort: "high" });
  });

  it("sends no effort for another agent, as the composer doesn't", () => {
    expect(restartModel({ agent: { id: "claude-code" }, model: sonnet, effort: "high" })).toEqual({ model: sonnet });
  });

  it("starts an older server's run on its model at the defaults", () => {
    expect(restartModel({ agent: { id: "otterflo" }, model: sonnet })).toEqual({ model: sonnet });
    expect(restartModel({ agent: { id: "otterflo" }, model: sonnet, effort: null })).toEqual({ model: sonnet });
  });

  it("copies the model rather than handing the run's own object on", () => {
    const run = { agent: { id: "otterflo" }, model: sonnet };
    expect(restartModel(run).model).not.toBe(sonnet);
  });
});

describe("effort levels", () => {
  it("has six levels in order, Medium by default, with their names", () => {
    expect(EFFORTS).toEqual(["low", "medium", "high", "xhigh", "max", "ultra"]);
    expect(DEFAULT_EFFORT).toBe("medium");
    expect(EFFORTS.map((level) => effortLabels[level])).toEqual(["Low", "Medium", "High", "Extra high", "Max", "Ultra"]);
    // Only Ultra says what it does differently, in one short line.
    expect(EFFORTS.filter((level) => effortHints[level])).toEqual(["ultra"]);
    expect(effortHints.ultra!.split(" ").length).toBeLessThanOrEqual(9);
  });

  it("shows the first known level of what was picked, the chat's and the defaults, else Medium", () => {
    expect(pickEffort([null, "high", "low"])).toBe("high");
    expect(pickEffort([undefined, "extreme", "xhigh"])).toBe("xhigh");
    expect(pickEffort([null, undefined])).toBe("medium");
    expect(isEffort("ultra")).toBe(true);
    expect(isEffort("Ultra")).toBe(false);
  });
});

describe("Auto and the routed line", () => {
  it("knows Auto's model ref", () => {
    expect(isAutoModel({ provider: "auto", id: "auto" })).toBe(true);
    expect(isAutoModel({ provider: "anthropic", id: "auto" })).toBe(false);
    expect(isAutoModel(null)).toBe(false);
  });

  it("reads a model.routed event and says it quietly", () => {
    const routed = readRouted({ model: { provider: "anthropic", id: "claude-opus-5-5" }, thinking: "high", seq: 4 });
    expect(routed).toEqual({ model: { provider: "anthropic", id: "claude-opus-5-5" }, thinking: "high" });
    expect(routedLine(routed!)).toBe("Auto → claude-opus-5-5 · high");
    // No thinking level: the model alone.
    expect(routedLine(readRouted({ model: { provider: "mistral", id: "mistral-large-4" }, thinking: null })!)).toBe("Auto → mistral-large-4");
    expect(readRouted({ model: { provider: "openai" } })).toBeNull();
    expect(readRouted(null)).toBeNull();
  });
});
