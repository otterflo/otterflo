import { describe, expect, it } from "vitest";
import { blendOffsets, EXPLODE_GAP, explodedOffsets } from "../exploded";
import type { Box } from "../geometry";

const box = (min: [number, number, number], max: [number, number, number]): Box => ({ min, max });

describe("explodedOffsets", () => {
  it("lifts a lid off its box, and the box stays on the build plate", () => {
    const base = box([-40, -25, 0], [40, 25, 24]);
    const lid = box([-40, -25, 21], [40, 25, 26.5]);
    const offsets = explodedOffsets([
      { name: "Enclosure/Base", box: base },
      { name: "Enclosure/Lid", box: lid },
    ]);
    const baseOffset = offsets["Enclosure/Base"]!;
    const lidOffset = offsets["Enclosure/Lid"]!;
    expect(baseOffset).toEqual([0, 0, 0]);
    expect(lidOffset[0]).toBeCloseTo(0);
    expect(lidOffset[1]).toBeCloseTo(0);
    // Apart by both gaps, so the lid's lip comes out of the box.
    const diagonal = Math.hypot(80, 50, 26.5);
    expect(lidOffset[2]).toBeGreaterThan(diagonal * EXPLODE_GAP * 2);
  });

  it("keeps the lowest part on the plate and moves the rest by as much", () => {
    const offsets = explodedOffsets(
      [
        { name: "Bottom", box: box([-10, -10, 0], [10, 10, 4]) },
        { name: "Middle", box: box([-10, -10, 4], [10, 10, 8]) },
        { name: "Top", box: box([-10, -10, 8], [10, 10, 12]) },
      ],
      1,
    );
    expect(offsets.Bottom![2]).toBeCloseTo(0);
    expect(offsets.Middle![2]).toBeGreaterThan(0);
    expect(offsets.Top![2]).toBeGreaterThan(offsets.Middle![2]);
  });

  it("spreads parts along the line from the center to each part's own center", () => {
    const offsets = explodedOffsets(
      [
        { name: "Left", box: box([-30, -5, 0], [-10, 5, 10]) },
        { name: "Right", box: box([10, -5, 0], [30, 5, 10]) },
      ],
      1,
    );
    const left = offsets.Left!;
    const right = offsets.Right!;
    expect(left[0]).toBeLessThan(0);
    expect(right[0]).toBeGreaterThan(0);
    expect(left[1]).toBeCloseTo(0);
    expect(left[2]).toBeCloseTo(0);
    expect(right[0]).toBeCloseTo(-left[0]);
    // 20 mm from the center at amount 1 is 20 mm out, plus the gap.
    const diagonal = Math.hypot(60, 10, 10);
    expect(right[0]).toBeCloseTo(20 + diagonal * EXPLODE_GAP);
  });

  it("leaves a part at the center, a single part, and amount 0 in place", () => {
    const hub = { name: "Hub", box: box([-5, -5, -5], [5, 5, 5]) };
    const spokes = [
      { name: "A", box: box([10, -1, -1], [20, 1, 1]) },
      { name: "B", box: box([-20, -1, -1], [-10, 1, 1]) },
    ];
    expect(explodedOffsets([hub, ...spokes]).Hub).toEqual([0, 0, 0]);
    expect(explodedOffsets([hub]).Hub).toEqual([0, 0, 0]);
    expect(explodedOffsets([hub, ...spokes], 0).A).toEqual([0, 0, 0]);
  });

  it("blends between two sets of offsets for the move", () => {
    const halfway = blendOffsets({ A: [0, 0, 0] }, { A: [10, -4, 2], B: [0, 0, 8] }, 0.5);
    expect(halfway).toEqual({ A: [5, -2, 1], B: [0, 0, 4] });
  });
});
