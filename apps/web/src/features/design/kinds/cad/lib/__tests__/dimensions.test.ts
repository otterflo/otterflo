import { describe, expect, it } from "vitest";
import { DIMENSION_GAP, dimensionLines, formatMillimeters } from "../dimensions";
import type { Box, Vec3 } from "../geometry";
import { presetDirection, screenAxes } from "../view-presets";

/** An orthographic projection at `zoom` pixels per millimeter, centered on a 600 × 400 canvas. */
function projector(direction: Vec3, zoom = 4) {
  const { right, up } = screenAxes(direction);
  return (p: Vec3) => ({
    x: 300 + (p[0] * right[0] + p[1] * right[1] + p[2] * right[2]) * zoom,
    y: 200 - (p[0] * up[0] + p[1] * up[1] + p[2] * up[2]) * zoom,
  });
}

const box: Box = { min: [-43, -27, 0], max: [43, 27, 24] };

describe("dimensionLines", () => {
  it("draws length, width and height in the isometric view, with their sizes", () => {
    const direction = presetDirection("isometric");
    const lines = dimensionLines(box, direction, projector(direction));
    expect(lines.map((line) => [line.axis, line.value])).toEqual([
      ["x", 86],
      ["y", 54],
      ["z", 24],
    ]);
    for (const line of lines) {
      expect(line.angle).toBeGreaterThan(-90);
      expect(line.angle).toBeLessThanOrEqual(90);
    }
  });

  it("leaves out an edge that points at the viewer: no width from the front", () => {
    const direction = presetDirection("front");
    const lines = dimensionLines(box, direction, projector(direction));
    expect(lines.map((line) => line.axis)).toEqual(["x", "z"]);
  });

  it("sets each line off its edge, away from the box, by the gap", () => {
    const direction = presetDirection("front");
    const project = projector(direction);
    const [length] = dimensionLines(box, direction, project);
    // From the front, the length runs along the bottom edge and sits under it.
    const edge = project([box.min[0], box.min[1], box.min[2]]);
    expect(length!.from.y).toBeCloseTo(edge.y + DIMENSION_GAP);
    expect(length!.label.y).toBeCloseTo(edge.y + DIMENSION_GAP);
    expect(length!.angle).toBeCloseTo(0);
  });

  it("writes millimeters with two decimals", () => {
    expect(formatMillimeters(54)).toBe("54.00 mm");
    expect(formatMillimeters(5.5)).toBe("5.50 mm");
  });
});
