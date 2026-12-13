import { describe, expect, it } from "vitest";
import { build } from "../../evaluate.js";
import { serializeLayout } from "../../layout.js";
import { samples } from "../../samples.js";
import { route } from "../index.js";
import { cells, dense, lshape, qfn } from "./boards.js";

/*
 * Real boards (the core's samples and a denser fixture), routed and built again from the
 * layout.json text the router's result serializes to: every connection made, and the build's
 * checks (ERC and DRC) free of errors.
 */

function routeFiles(files: Record<string, string>, timeoutMs = 60_000) {
  const start = build(files);
  const result = route(start.board, start.layout, { timeoutMs });
  const after = build({ ...files, "layout.json": serializeLayout(result.layout) });
  return { start, result, after };
}

describe("route on the samples", () => {
  it("routes the blinker completely with no DRC errors, well under a second", () => {
    const { start, result, after } = routeFiles(samples.blinker.files);
    expect(start.stats.unrouted).toBeGreaterThan(0);
    expect(result.failed).toEqual([]);
    expect(result.routed).toBe(start.stats.unrouted);
    expect(result.timedOut).toBe(false);
    expect(after.stats.unrouted).toBe(0);
    expect(after.checks.filter((c) => c.severity === "error")).toEqual([]);
    expect(result.ms).toBeLessThan(1000);
  });

  it("routes the 21-part sensor board completely with no DRC errors", () => {
    const { start, result, after } = routeFiles(samples.sensor.files);
    expect(start.stats.unrouted).toBeGreaterThan(0);
    expect(result.failed).toEqual([]);
    expect(after.stats.unrouted).toBe(0);
    expect(after.checks.filter((c) => c.severity === "error")).toEqual([]);
    expect(result.ms).toBeLessThan(5000);
  });

  it("routes a 25-part, 50 × 40mm board completely with no DRC errors in a few seconds", () => {
    const { start, result, after } = routeFiles(dense);
    expect(start.stats.parts).toBe(25);
    expect(result.failed).toEqual([]);
    expect(result.routed).toBe(start.stats.unrouted);
    expect(after.stats.unrouted).toBe(0);
    expect(after.checks.filter((c) => c.severity === "error")).toEqual([]);
    expect(result.ms).toBeLessThan(5000);
  });

  it("fans out a 0.5mm-pitch QFN-32 completely with no DRC errors", () => {
    const { start, result, after } = routeFiles(qfn);
    expect(result.failed).toEqual([]);
    expect(result.routed).toBe(start.stats.unrouted);
    expect(after.checks.filter((c) => c.severity === "error")).toEqual([]);
    // The exposed pad reaches the bottom through a via inside it.
    const ep = after.board.pads.find((p) => p.ref === "U1" && p.number === "33")!;
    expect(result.layout.vias.some((v) => v.net === "GND" && Math.abs(v.x - ep.x) < ep.width / 2 && Math.abs(v.y - ep.y) < ep.height / 2)).toBe(true);
  });

  it("routes a concave board with rotated and bottom-side parts and a keepout", () => {
    const { result, after } = routeFiles(lshape);
    expect(result.failed).toEqual([]);
    expect(after.stats.unrouted).toBe(0);
    expect(after.checks.filter((c) => c.severity === "error")).toEqual([]);
  });

  it("routes an 84-part, 100 × 80mm board completely with no DRC errors", () => {
    const { start, result, after } = routeFiles(cells(4, 3));
    expect(start.stats.parts).toBe(84);
    expect(result.failed).toEqual([]);
    expect(after.stats.unrouted).toBe(0);
    expect(after.checks.filter((c) => c.severity === "error")).toEqual([]);
  });

  it("gives the same layout every time", () => {
    const a = routeFiles(samples.sensor.files);
    const b = routeFiles(samples.sensor.files);
    expect(serializeLayout(b.result.layout)).toBe(serializeLayout(a.result.layout));
  });

  it("stops mid-route at the timeout with clean partial results", () => {
    const start = build(dense);
    const result = route(start.board, start.layout, { timeoutMs: 40 });
    expect(result.timedOut).toBe(true);
    expect(result.ms).toBeLessThan(1000);
    expect(result.routed + result.failed.length).toBe(start.stats.unrouted);
    expect(result.failed.length).toBeGreaterThan(0);
    const after = build({ ...dense, "layout.json": serializeLayout(result.layout) });
    expect(after.stats.unrouted).toBe(result.failed.length);
    expect(after.checks.filter((c) => c.severity === "error" && c.id !== "drc.unrouted")).toEqual([]);
  });
});
