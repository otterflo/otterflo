import { build, samples, type Check, type PcbStats } from "@otterflo/pcb";
import { describe, expect, it } from "vitest";
import { checkSpot, summarizeChecks } from "../checks";

const stats = (over: Partial<PcbStats> = {}): PcbStats => ({ parts: 48, nets: 126, placed: 48, unrouted: 0, routedPercent: 100, connections: 210, ...over });
const check = (severity: Check["severity"], message = "Silkscreen overlaps pad on J1"): Check => ({ id: "x", severity, message });

describe("the Design checks strip", () => {
  it("counts, shows the first issue, then one line of facts", () => {
    const summary = summarizeChecks([check("warning"), check("warning", "Track close to the edge")], stats());
    expect(summary).toMatchObject({ errors: 0, warnings: 2, more: "1 more warning" });
    expect(summary.first?.message).toBe("Silkscreen overlaps pad on J1");
    expect([summary.more, ...summary.facts].join(" · ")).toBe("1 more warning · 48 components · 126 nets · All connections routed");
  });

  it("says issues when the rest are of mixed kinds, and what's left to route and place", () => {
    const summary = summarizeChecks([check("error"), check("error"), check("warning"), check("info")], stats({ placed: 46, unrouted: 12, connections: 40 }));
    expect(summary.more).toBe("3 more issues");
    expect(summary.facts).toEqual(["48 components", "126 nets", "2 unplaced", "12 of 40 connections to route"]);
    expect(summarizeChecks([check("error"), check("error")], stats()).more).toBe("1 more error");
  });

  it("has nothing more with one issue or none", () => {
    expect(summarizeChecks([check("error")], stats()).more).toBeNull();
    expect(summarizeChecks([], stats({ parts: 1, nets: 1 }))).toMatchObject({ first: null, more: null, facts: ["1 component", "1 net", "All connections routed"] });
  });

  it("locates a check at its spot, or at its part", () => {
    const board = build(samples.blinker.files).board;
    expect(checkSpot({ id: "a", severity: "error", message: "", at: { x: 3, y: 4, net: "GND" } }, board)).toEqual({ point: [3, 4], ref: undefined, net: "GND" });
    const u1 = board.parts.find((p) => p.ref === "U1")!;
    expect(checkSpot({ id: "b", severity: "warning", message: "", at: { part: "U1" } }, board)).toEqual({ point: [u1.x, u1.y], ref: "U1" });
    expect(checkSpot({ id: "c", severity: "info", message: "" }, board)).toBeNull();
  });
});
