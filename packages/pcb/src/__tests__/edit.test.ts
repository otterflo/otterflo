import { describe, expect, it } from "vitest";
import { bomRows, refRanges } from "../bom.js";
import { clearRoutes, flipPart, placePart, rotatePart, setBoardSize, setRules, unplacePart, unroutePart } from "../edit.js";
import { build } from "../evaluate.js";
import { parseLayout } from "../layout.js";
import { samples } from "../samples.js";

describe("layout edits", () => {
  const layout = parseLayout(
    JSON.stringify({
      placements: { R1: { x: 10, y: 10 } },
      tracks: [
        { net: "A", layer: "top", points: [[0, 0], [1, 0]] },
        { net: "B", layer: "top", points: [[0, 1], [1, 1]], locked: true },
        { net: "C", layer: "top", points: [[0, 2], [1, 2]] },
      ],
      vias: [{ net: "A", x: 1, y: 0 }],
    }),
  );

  it("moves, snaps, rotates and flips without touching the original", () => {
    const moved = placePart(layout, "R1", { x: 12.34, y: 7.77 }, { grid: 0.5 });
    expect(moved.placements.R1).toEqual({ x: 12.5, y: 8, rotation: 0, side: "top" });
    expect(layout.placements.R1!.x).toBe(10);
    expect(rotatePart(rotatePart(rotatePart(rotatePart(layout, "R1"), "R1"), "R1"), "R1").placements.R1!.rotation).toBe(0);
    expect(rotatePart(layout, "R1", -90).placements.R1!.rotation).toBe(270);
    expect(flipPart(layout, "R1").placements.R1!.side).toBe("bottom");
    expect(flipPart(flipPart(layout, "R1"), "R1").placements.R1!.side).toBe("top");
    expect(placePart(layout, "R9", { x: 1, y: 2 }).placements.R9).toEqual({ x: 1, y: 2, rotation: 0, side: "top" });
    expect(unplacePart(layout, "R1").placements.R1).toBeUndefined();
  });

  it("clears unlocked routes, of some nets or all", () => {
    expect(clearRoutes(layout).tracks.map((t) => t.net)).toEqual(["B"]);
    expect(clearRoutes(layout, ["A"]).tracks.map((t) => t.net)).toEqual(["B", "C"]);
    expect(clearRoutes(layout, ["A"]).vias).toEqual([]);
  });

  it("unroutes the nets on a part", () => {
    const b = build(samples.blinker.files);
    const withTracks = { ...b.layout, tracks: [{ net: "OUT", layer: "top" as const, points: [[1, 1], [2, 2]] as [number, number][] }, { net: "THR", layer: "top" as const, points: [[1, 1], [2, 2]] as [number, number][] }] };
    expect(unroutePart(withTracks, b.board, "R3").tracks.map((t) => t.net)).toEqual(["THR"]);
  });

  it("changes the board setup", () => {
    expect(setRules(layout, { clearance: 0.15 }).rules.clearance).toBe(0.15);
    expect(setBoardSize(layout, 40, 25).board.outline).toEqual({ width: 40, height: 25, cornerRadius: 1 });
  });
});

describe("the bill of materials", () => {
  it("groups by value, footprint and part number, leaving out parts not populated", () => {
    const { netlist } = build(samples.sensor.files);
    const rows = bomRows(netlist);
    const pullups = rows.find((r) => r.value === "4.7k")!;
    expect(pullups).toMatchObject({ refs: ["R1", "R2"], footprint: "R_0603", mpn: "RC0603FR-074K7L", quantity: 2 });
    expect(rows.find((r) => r.value === "100nF")!.refs).toEqual(["C3", "C4"]);
    expect(rows.some((r) => r.refs.includes("H1") || r.refs.includes("TP1"))).toBe(false);
    expect(rows.reduce((s, r) => s + r.quantity, 0)).toBe(15);
    expect(bomRows(netlist, { includeDnp: true }).at(-1)!.dnp).toBe(true);
  });

  it("folds references into ranges", () => {
    expect(refRanges(["R1", "R2", "R3", "R5", "R10", "R11"])).toBe("R1–R3, R5, R10, R11");
    expect(refRanges(["C1"])).toBe("C1");
  });
});
