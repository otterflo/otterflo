import { describe, expect, it } from "vitest";
import { evaluate } from "../runtime.js";
import { STARTER_PARAMS, starterFiles } from "../starter.js";

describe("the starter", () => {
  it("is a CAD design folder", () => {
    const files = starterFiles("Sensor enclosure");
    expect(Object.keys(files).sort()).toEqual(["design.json", "model.js", "params.json"]);
    expect(JSON.parse(files["design.json"]!)).toEqual({ kind: "cad", units: "mm" });
    expect(files["model.js"]!.startsWith("// Sensor enclosure: ")).toBe(true);
    expect(JSON.parse(files["params.json"]!)).toEqual(STARTER_PARAMS);
  });

  it("has 5 to 8 parameters, each labeled, numbers with a range and a unit", () => {
    const entries = Object.entries(STARTER_PARAMS);
    expect(entries.length).toBeGreaterThanOrEqual(5);
    expect(entries.length).toBeLessThanOrEqual(8);
    for (const [, spec] of entries) {
      expect(spec.label).toBeTruthy();
      if (typeof spec.value === "number") {
        expect(spec.min).toBeTypeOf("number");
        expect(spec.max).toBeTypeOf("number");
        expect(spec.step).toBeTypeOf("number");
        expect(spec.unit).toBe("mm");
        expect(spec.value).toBeGreaterThanOrEqual(spec.min!);
        expect(spec.value).toBeLessThanOrEqual(spec.max!);
      }
    }
  });

  it("builds watertight with no problems, assembled and laid out to print", async () => {
    for (const layout of ["assembled", "print"]) {
      const result = await evaluate({ files: starterFiles("Enclosure"), params: { layout } });
      if (!result.ok) throw new Error(result.error.message);
      expect(result.stats.watertight).toBe(true);
      expect(result.checks).toEqual([]);
      expect(result.parts.map((p) => p.name)).toEqual(["Enclosure/Base", "Enclosure/Lid"]);
    }
  });

  it("builds across its parameters' ranges", async () => {
    const corners = [
      { width: 40, depth: 30, height: 12, wall: 1, cornerRadius: 0, vents: true },
      { width: 200, depth: 160, height: 80, wall: 5, cornerRadius: 12, vents: false },
      { width: 40, depth: 30, height: 80, wall: 5, cornerRadius: 12, vents: true },
    ];
    for (const params of corners) {
      const result = await evaluate({ files: starterFiles("Enclosure"), params });
      if (!result.ok) throw new Error(`${JSON.stringify(params)}: ${result.error.message}`);
      expect(result.stats.watertight).toBe(true);
      expect(result.checks.filter((c) => c.severity === "error")).toEqual([]);
    }
  });
});
