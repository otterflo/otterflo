import { describe, expect, it } from "vitest";
import { build } from "../../evaluate.js";

const circuit = `export default function circuit({ pcb }) {
  const R1 = pcb.part({ ref: "R1", footprint: "R_0805" });
  const R2 = pcb.part({ ref: "R2", footprint: "R_0805" });
  pcb.net("A", [R1.pin(1), R2.pin(1)]);
  pcb.net("B", [R1.pin(2), R2.pin(2)]);
}
`;

const P1 = 0.875;

function checksFor(layout: Record<string, unknown>) {
  const { checks } = build({ "circuit.js": circuit, "layout.json": JSON.stringify({ board: { outline: { width: 30, height: 20 } }, ...layout }) });
  return checks;
}

const ids = (checks: { id: string }[]) => [...new Set(checks.map((c) => c.id))].sort();

// R1 and R2 side by side: pin 1 on the left of each, pin 2 on the right.
const placements = { R1: { x: 10, y: 10 }, R2: { x: 20, y: 10 } };

describe("design rule checks", () => {
  it("is clean for a routed board", () => {
    const checks = checksFor({
      placements,
      tracks: [
        { net: "A", layer: "top", points: [[10 - P1, 10], [10 - P1, 6], [20 - P1, 6], [20 - P1, 10]] },
        { net: "B", layer: "top", points: [[10 + P1, 10], [10 + P1, 14], [20 + P1, 14], [20 + P1, 10]] },
      ],
    });
    expect(checks).toEqual([]);
  });

  it("finds unrouted connections", () => {
    const checks = checksFor({ placements });
    expect(checks.map((c) => c.message).sort()).toEqual(["Unrouted: A from R1.1 to R2.1", "Unrouted: B from R1.2 to R2.2"]);
    expect(checks[0]!.at).toMatchObject({ y: 10 });
  });

  it("finds a track too close to another net's pad, and a short", () => {
    const near = checksFor({
      placements,
      tracks: [{ net: "A", layer: "top", points: [[10 - P1, 10], [10 - P1, 11.0], [20 - P1, 11.0], [20 - P1, 10]] }],
    });
    // The A track at y = 11 runs 0.15mm past the top of R1's B pad (top at 10.725): too close.
    expect(near.filter((c) => c.id === "drc.clearance").length).toBeGreaterThan(0);
    const crossing = checksFor({ placements, tracks: [{ net: "A", layer: "top", points: [[10 - P1, 10], [20 + P1, 10]] }] });
    expect(crossing.some((c) => c.id === "drc.short" && c.message.includes("touches R1 pin 2"))).toBe(true);
  });

  it("ignores another net's track on the other layer", () => {
    const checks = checksFor({ placements, tracks: [{ net: "A", layer: "bottom", points: [[5, 10], [25, 10]] }] });
    expect(ids(checks)).toEqual(["drc.unrouted"]);
  });

  it("checks track widths, drills and annular rings", () => {
    const checks = checksFor({
      placements,
      tracks: [{ net: "A", layer: "bottom", width: 0.1, points: [[5, 3], [8, 3]] }],
      vias: [{ net: "B", x: 25, y: 3, drill: 0.2, diameter: 0.35 }],
    });
    expect(ids(checks)).toEqual(["drc.annular-ring", "drc.hole-size", "drc.track-width", "drc.unrouted"]);
  });

  it("checks copper against the board edge", () => {
    const checks = checksFor({ placements: { R1: { x: 1.5, y: 10 }, R2: { x: 20, y: 10 } } });
    const edge = checks.filter((c) => c.id === "drc.edge-clearance");
    expect(edge.length).toBe(1);
    expect(edge[0]!.message).toMatch(/R1 pin 1 is 0\.05?\d*mm from the board's edge/);
    expect(checks.some((c) => c.id === "drc.off-board" && c.message === "R1 sits partly off the board")).toBe(true);
    const off = checksFor({ placements: { R1: { x: 40, y: 10 }, R2: { x: 20, y: 10 } } });
    expect(off.some((c) => c.message === "Edge: R1 pin 1 is outside the board")).toBe(true);
  });

  it("finds overlapping courtyards on the same side only", () => {
    const same = checksFor({ placements: { R1: { x: 10, y: 10 }, R2: { x: 12, y: 10.5 } } });
    expect(same.some((c) => c.id === "drc.courtyard" && c.message === "Overlap: R1 and R2 are too close (their courtyards overlap)")).toBe(true);
    const sides = checksFor({ placements: { R1: { x: 10, y: 10 }, R2: { x: 12, y: 10.5, side: "bottom" } } });
    expect(sides.some((c) => c.id === "drc.courtyard")).toBe(false);
  });

  it("keeps tracks out of keepouts", () => {
    const checks = checksFor({
      placements,
      tracks: [{ net: "A", layer: "bottom", points: [[5, 3], [25, 3]] }],
      keepouts: [{ rect: { x: 12, y: 1, width: 4, height: 4 } }],
    });
    expect(checks.some((c) => c.id === "drc.keepout")).toBe(true);
  });

  it("checks copper near a plain mounting hole", () => {
    const { checks } = build({
      "circuit.js": `export default function circuit({ pcb }) {
  pcb.part({ ref: "H1", footprint: "MountingHole_M3" });
}
`,
      "layout.json": JSON.stringify({ board: { outline: { width: 20, height: 20 } }, placements: { H1: { x: 10, y: 10 } }, tracks: [{ net: "X", layer: "top", points: [[5, 11.7], [15, 11.7]] }] }),
    });
    expect(checks.some((c) => c.id === "drc.clearance" && c.message.includes("H1's hole"))).toBe(true);
    expect(checks.some((c) => c.id === "drc.unknown-net")).toBe(true);
  });

  it("warns about placements of parts the circuit doesn't have", () => {
    const checks = checksFor({ placements: { ...placements, R9: { x: 5, y: 5 } } });
    expect(checks.some((c) => c.id === "erc.unknown-placement" && c.severity === "warning")).toBe(true);
  });
});

describe("zones", () => {
  it("say they're poured only in the fab files", () => {
    const checks = checksFor({ placements, zones: [{ net: "A", layer: "bottom", outline: "board" }] });
    expect(checks.find((c) => c.id === "drc.zone-unfilled")).toMatchObject({ severity: "info" });
  });
});

describe("where checks point", () => {
  it("frames the gap between the two pieces of copper, not their centers", () => {
    const checks = checksFor({ placements, tracks: [{ net: "A", layer: "top", points: [[5, 11.0], [25, 11.0]] }] });
    const c = checks.find((x) => x.id === "drc.clearance" && x.message.includes("R1 pin 2"))!;
    const at = c.at as { x: number; y: number };
    // The gap between R1 pin 2's top edge (y 10.725) and the track's bottom edge (y 10.875), above the pad.
    expect(at.x).toBeGreaterThan(10.3);
    expect(at.x).toBeLessThan(11.5);
    expect(at.y).toBeCloseTo(10.8, 1);
  });
});
