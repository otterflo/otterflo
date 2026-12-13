import { boxCenter, boxSize, type Box, type Vec3 } from "./geometry";

/*
 * The selected body's size, drawn as thin dimension lines beside its box: length (X) and width (Y)
 * along the bottom edges nearest the viewer, height (Z) up the left of the front. Each line sits
 * a few pixels off its edge, away from the box on screen, with extension lines back to the edge.
 * An edge that points at the viewer (Y from the front) has no line.
 */

export type Point = { x: number; y: number };
export type DimensionLine = {
  axis: "x" | "y" | "z";
  /** Millimeters. */
  value: number;
  from: Point;
  to: Point;
  /** From the edge's ends out past the line. */
  extensions: [Point, Point][];
  label: Point;
  /** Degrees, kept upright. */
  angle: number;
};

/** Pixels between an edge and its dimension line. */
export const DIMENSION_GAP = 22;
const OVERSHOOT = 5;
const SHORTEST = 14;

export function dimensionLines(box: Box, direction: Vec3, project: (point: Vec3) => Point): DimensionLine[] {
  const near = (axis: 0 | 1 | 2) => (direction[axis] >= 0 ? box.max[axis] : box.min[axis]);
  const far = (axis: 0 | 1 | 2) => (direction[axis] >= 0 ? box.min[axis] : box.max[axis]);
  const size = boxSize(box);
  const center = project(boxCenter(box));

  const edges: { axis: "x" | "y" | "z"; value: number; a: Vec3; b: Vec3 }[] = [
    { axis: "x", value: size[0], a: [box.min[0], near(1), far(2)], b: [box.max[0], near(1), far(2)] },
    { axis: "y", value: size[1], a: [near(0), box.min[1], far(2)], b: [near(0), box.max[1], far(2)] },
    { axis: "z", value: size[2], a: [far(0), near(1), box.min[2]], b: [far(0), near(1), box.max[2]] },
  ];

  const lines: DimensionLine[] = [];
  for (const edge of edges) {
    const a = project(edge.a);
    const b = project(edge.b);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const span = Math.hypot(dx, dy);
    if (span < SHORTEST || edge.value <= 0) continue;
    // The side of the edge away from the box's center on screen.
    let nx = -dy / span;
    let ny = dx / span;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    if ((mid.x - center.x) * nx + (mid.y - center.y) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    const from = { x: a.x + nx * DIMENSION_GAP, y: a.y + ny * DIMENSION_GAP };
    const to = { x: b.x + nx * DIMENSION_GAP, y: b.y + ny * DIMENSION_GAP };
    const reach = DIMENSION_GAP + OVERSHOOT;
    const start = 4;
    const extensions: [Point, Point][] = [
      [{ x: a.x + nx * start, y: a.y + ny * start }, { x: a.x + nx * reach, y: a.y + ny * reach }],
      [{ x: b.x + nx * start, y: b.y + ny * start }, { x: b.x + nx * reach, y: b.y + ny * reach }],
    ];
    let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    if (angle > 90) angle -= 180;
    if (angle <= -90) angle += 180;
    lines.push({ axis: edge.axis, value: edge.value, from, to, extensions, label: { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, angle });
  }
  return lines;
}

/** "86.00 mm". */
export function formatMillimeters(value: number): string {
  return `${value.toFixed(2)} mm`;
}
