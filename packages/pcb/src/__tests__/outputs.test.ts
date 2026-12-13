import { describe, expect, it } from "vitest";
import { build } from "../evaluate.js";
import { serializeLayout } from "../layout.js";
import { exportFab, layoutSchematic, renderBoard, renderSchematic, route } from "../outputs.js";
import { samples } from "../samples.js";

/*
 * The core's side of the outputs seam (src/outputs.ts): each test runs once its module is wired
 * in, and is skipped until then.
 */

function wired(fn: () => unknown): boolean {
  try {
    fn();
    return true;
  } catch (e) {
    return !/not wired yet/.test((e as Error).message);
  }
}

const blinker = build(samples.blinker.files);
const sensor = build(samples.sensor.files);
const routeWired = wired(() => route(blinker.board, blinker.layout, { timeoutMs: 1 }));
const fabWired = wired(() => exportFab(blinker.board, blinker.netlist));
const schematicWired = wired(() => layoutSchematic(blinker.netlist));
const renderWired = wired(() => renderBoard(blinker.board, { view: "board" }));

function routedClean(files: Record<string, string>) {
  const start = build(files);
  const result = route(start.board, start.layout, { timeoutMs: 60_000 });
  const after = build({ ...files, "layout.json": serializeLayout(result.layout) });
  return { result, after };
}

describe("outputs", () => {
  it.skipIf(!routeWired)("routes the starter completely with no DRC errors", () => {
    const { result, after } = routedClean(samples.blinker.files);
    expect(result.failed).toEqual([]);
    expect(after.stats.unrouted).toBe(0);
    expect(after.checks.filter((c) => c.severity === "error")).toEqual([]);
  });

  it.skipIf(!routeWired)("routes the 21-part sensor board completely with no DRC errors", () => {
    const { result, after } = routedClean(samples.sensor.files);
    expect(result.failed).toEqual([]);
    expect(after.stats.unrouted).toBe(0);
    expect(after.checks.filter((c) => c.severity === "error")).toEqual([]);
  });

  it.skipIf(!fabWired)("exports the fab files", () => {
    const { files } = exportFab(sensor.board, sensor.netlist, { name: "sensor" });
    const names = Object.keys(files);
    expect(names.some((n) => n.endsWith(".zip"))).toBe(true);
    expect(names).toContain("bom.csv");
    expect(names).toContain("positions.csv");
    const bom = new TextDecoder().decode(files["bom.csv"]);
    expect(bom).toContain("ATtiny1614");
  });

  it.skipIf(!schematicWired)("lays out a schematic with every part", () => {
    const s = layoutSchematic(sensor.netlist);
    expect(s.symbols.map((x) => x.ref).sort()).toEqual(sensor.netlist.parts.map((p) => p.ref).sort());
  });

  it.skipIf(!renderWired)("renders PNGs", () => {
    const png = renderBoard(blinker.board, { view: "board" });
    expect([...png.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    if (schematicWired) expect(renderSchematic(layoutSchematic(blinker.netlist)).length).toBeGreaterThan(100);
  });
});
