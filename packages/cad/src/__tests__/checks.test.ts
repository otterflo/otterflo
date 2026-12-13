import { describe, expect, it } from "vitest";
import { evaluate } from "../runtime.js";
import type { Check } from "../types.js";

async function checks(body: string, params?: Record<string, unknown>): Promise<Check[]> {
  const result = await evaluate({
    files: {
      "model.js": `export default function model({ cad, params }) {\n${body}\n}\n`,
      ...(params ? { "params.json": JSON.stringify(params) } : {}),
    },
  });
  if (!result.ok) throw new Error(result.error.message);
  return result.checks;
}

describe("checks", () => {
  it("an empty result is an error", async () => {
    const found = await checks("  return cad.box({ size: 10 }).subtract(cad.box({ size: 20, center: true }));");
    expect(found).toEqual([expect.objectContaining({ id: "empty", severity: "error" })]);
  });

  it("overlapping parts are a warning that points at the overlap", async () => {
    const found = await checks(
      '  return [{ name: "Left", solid: cad.box({ size: 10 }) }, { name: "Right", solid: cad.box({ size: 10 }).translate(6, 0, 0) }];',
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ id: "overlap:Left|Right", severity: "warning", at: { part: "Right" } });
    expect(found[0]!.message).toBe('Parts "Left" and "Right" overlap by 400 mm³.');
    expect(found[0]!.at?.point?.[0]).toBeCloseTo(3, 6);
  });

  it("parts that only touch don't overlap", async () => {
    const found = await checks('  return [{ name: "A", solid: cad.box({ size: 10 }) }, { name: "B", solid: cad.box({ size: 10 }).translate(10, 0, 0) }];');
    expect(found).toEqual([]);
  });

  it("walls under minWall are warnings, and only when minWall is set", async () => {
    const shell = "  return cad.box({ size: [40, 40, 20] }).subtract(cad.box({ size: [39.2, 36, 20] }).translate(0, 0, 2));";
    const thin = await checks(shell, { minWall: { value: 1.2, unit: "mm" } });
    expect(thin.length).toBeGreaterThan(0);
    expect(thin.every((c) => c.severity === "warning" && c.id.startsWith("thin-wall:"))).toBe(true);
    expect(thin[0]!.message).toMatch(/is 0\.4 mm thick, under minWall \(1\.2 mm\)/);
    expect(Math.abs(thin[0]!.at!.point![0])).toBeCloseTo(19.8, 1);
    expect(await checks(shell)).toEqual([]);
    expect(await checks(shell, { minWall: 0.3 })).toEqual([]);
  });

  it("tiny separate pieces are info", async () => {
    const found = await checks("  return cad.box({ size: 20 }).add(cad.box({ size: 0.5 }).translate(30, 0, 0));");
    expect(found).toEqual([expect.objectContaining({ id: "tiny:Model:0", severity: "info", at: expect.objectContaining({ part: "Model" }) })]);
  });

  it("a model meters across is a units warning", async () => {
    const found = await checks("  return cad.box({ size: [2500, 10, 10] });");
    expect(found).toEqual([expect.objectContaining({ id: "large", severity: "warning" })]);
  });
});
