import { describe, expect, it } from "vitest";
import { build } from "../evaluate.js";

const circuit = `export default function circuit({ pcb }) {
  const R1 = pcb.part({ ref: "R1", footprint: "R_0805" });
  const R2 = pcb.part({ ref: "R2", footprint: "R_0805" });
  const R3 = pcb.part({ ref: "R3", footprint: "R_0805" });
  pcb.net("A", [R1.pin(1), R2.pin(1), R3.pin(1)]);
}
`;

function boardWith(placements: Record<string, unknown>, extra: Record<string, unknown> = {}) {
  return build({ "circuit.js": circuit, "layout.json": JSON.stringify({ board: { outline: { width: 30, height: 20 } }, placements, ...extra }) });
}

describe("compiling the board", () => {
  it("places pads with rotation and mirrors the bottom side", () => {
    const { board } = boardWith({ R1: { x: 10, y: 10 }, R2: { x: 20, y: 10, rotation: 90 }, R3: { x: 15, y: 5, side: "bottom" } });
    const pad = (ref: string, n: string) => board.pads.find((p) => p.ref === ref && p.number === n)!;
    expect(pad("R1", "1").x).toBeCloseTo(10 - 0.875, 6);
    expect(pad("R1", "1").layers).toEqual(["top"]);
    // Rotated 90° counterclockwise: pin 1 goes from the left to the bottom.
    expect(pad("R2", "1").x).toBeCloseTo(20, 6);
    expect(pad("R2", "1").y).toBeCloseTo(10 - 0.875, 6);
    // The bottom side mirrors x: pin 1 is on the right, seen from the top.
    expect(pad("R3", "1").x).toBeCloseTo(15 + 0.875, 6);
    expect(pad("R3", "1").layers).toEqual(["bottom"]);
    expect(board.silk.filter((s) => s.ref === "R3").every((s) => s.layer === "bottom")).toBe(true);
  });

  it("parks unplaced parts beside the board and reports them", () => {
    const { board, checks } = boardWith({ R1: { x: 10, y: 10 } });
    const r2 = board.parts.find((p) => p.ref === "R2")!;
    expect(r2.placed).toBe(false);
    expect(r2.x).toBeGreaterThan(30);
    expect(checks.filter((c) => c.id === "erc.unplaced").map((c) => c.message)).toEqual([
      "R2 isn't placed: add it to layout.json's placements",
      "R3 isn't placed: add it to layout.json's placements",
    ]);
  });

  it("draws the ratsnest as a spanning tree of each net", () => {
    const { board, stats } = boardWith({ R1: { x: 5, y: 10 }, R2: { x: 15, y: 10 }, R3: { x: 25, y: 10 } });
    expect(board.ratsnest).toHaveLength(2);
    expect(stats).toMatchObject({ connections: 2, unrouted: 2, routedPercent: 0, placed: 3 });
  });

  it("counts a track between two pads as routed", () => {
    const placements = { R1: { x: 5, y: 10 }, R2: { x: 15, y: 10 }, R3: { x: 25, y: 10 } };
    const tracks = [{ net: "A", layer: "top", points: [[5 - 0.875, 10], [5 - 0.875, 14], [15 - 0.875, 14], [15 - 0.875, 10]] }];
    const { stats } = boardWith(placements, { tracks });
    expect(stats).toMatchObject({ connections: 2, unrouted: 1, routedPercent: 50 });
  });

  it("joins layers through vias, and not through an SMD pad", () => {
    const placements = { R1: { x: 5, y: 10 }, R2: { x: 15, y: 10 }, R3: { x: 25, y: 10 } };
    const a: [number, number] = [5 - 0.875, 10];
    const b: [number, number] = [15 - 0.875, 10];
    const bottomOnly = boardWith(placements, { tracks: [{ net: "A", layer: "bottom", points: [a, b] }] });
    expect(bottomOnly.stats.unrouted).toBe(2);
    const withVias = boardWith(placements, {
      tracks: [
        { net: "A", layer: "top", points: [a, [a[0], 13]] },
        { net: "A", layer: "bottom", points: [[a[0], 13], [b[0], 13]] },
        { net: "A", layer: "top", points: [[b[0], 13], b] },
      ],
      vias: [
        { net: "A", x: a[0], y: 13 },
        { net: "A", x: b[0], y: 13 },
      ],
    });
    expect(withVias.stats.unrouted).toBe(1);
  });
});
