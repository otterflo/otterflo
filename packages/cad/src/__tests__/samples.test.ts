import { describe, expect, it } from "vitest";
import { evaluate } from "../runtime.js";
import { SAMPLES } from "../samples.js";

const sample = (id: string) => SAMPLES.find((s) => s.id === id)!;

describe("the samples", () => {
  it("the bracket builds watertight with no problems", async () => {
    const result = await evaluate({ files: sample("bracket").files });
    if (!result.ok) throw new Error(result.error.message);
    expect(result.stats.watertight).toBe(true);
    expect(result.checks).toEqual([]);
  });

  it("the knob's skirt is under minWall", async () => {
    const result = await evaluate({ files: sample("knob").files });
    if (!result.ok) throw new Error(result.error.message);
    expect(result.stats.watertight).toBe(true);
    expect(result.checks.length).toBeGreaterThan(0);
    expect(result.checks.every((c) => c.severity === "warning" && c.id.startsWith("thin-wall:Knob"))).toBe(true);
    const thick = await evaluate({ files: sample("knob").files, params: { skirt: 2 } });
    if (!thick.ok) throw new Error(thick.error.message);
    expect(thick.checks).toEqual([]);
  });

  it("the broken plate fails on line 5", async () => {
    const result = await evaluate({ files: sample("broken").files });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toMatchObject({ file: "model.js", line: 5 });
    expect(result.error.message).toMatch(/cylinder: unknown argument "length"/);
  });
});

describe("the bracket across its ranges", () => {
  it("stays clean", async () => {
    const corners: Record<string, number | boolean>[] = [
      { width: 20, wallArm: 30, shelfArm: 30, thickness: 2, hole: 5.5 },
      { width: 40, wallArm: 30, shelfArm: 120, thickness: 8, hole: 3 },
      { width: 40, wallArm: 120, shelfArm: 30, thickness: 2, hole: 5.5, gusset: false },
    ];
    for (const params of corners) {
      const result = await evaluate({ files: sample("bracket").files, params });
      if (!result.ok) throw new Error(`${JSON.stringify(params)}: ${result.error.message}`);
      expect(result.stats.watertight).toBe(true);
      expect(result.checks).toEqual([]);
    }
  });
});
