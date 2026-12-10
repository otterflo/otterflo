import { describe, expect, it } from "vitest";
import { DEFAULT_EFFORT, EFFORTS, effortHints, effortLabels, isAutoModel, isEffort, pickEffort, readRouted, routedLine } from "../effort";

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
