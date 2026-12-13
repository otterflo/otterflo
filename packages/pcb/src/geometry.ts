import type { Box, BoardPad, Point } from "./types.js";

/*
 * Plane geometry for the board. Every copper shape is a convex "core" (a point, a segment or a
 * convex polygon) grown by a radius: a round pad is a point plus its radius, a track segment is a
 * segment plus half its width, a rounded rectangle is its inner rectangle plus the corner radius.
 * The distance between two shapes is then the distance between their cores less both radii, which
 * the checks and the router share.
 */

export const EPS = 1e-6;

export function round(value: number, digits = 4): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

export function rotatePoint([x, y]: Point, degrees: number): Point {
  if (!degrees) return [x, y];
  const r = (degrees * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  // Snap the right angles so pads land exactly on the grid.
  const cc = Math.abs(c) < 1e-12 ? 0 : c;
  const ss = Math.abs(s) < 1e-12 ? 0 : s;
  return [x * cc - y * ss, x * ss + y * cc];
}

/** A part's frame: footprint coordinates to board coordinates. The bottom side mirrors x first. */
export function partTransform(x: number, y: number, rotation: number, side: "top" | "bottom"): (p: Point) => Point {
  return (p: Point) => {
    const local: Point = side === "bottom" ? [-p[0], p[1]] : [p[0], p[1]];
    const [rx, ry] = rotatePoint(local, rotation);
    return [round(rx + x, 6), round(ry + y, 6)];
  };
}

export function normalizeAngle(degrees: number): number {
  const a = ((degrees % 360) + 360) % 360;
  return round(a, 6) === 360 ? 0 : round(a, 6);
}

export function dist(a: Point, b: Point): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

export function boxOf(points: Point[]): Box {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

export function boxesOverlap(a: Box, b: Box, margin = 0): boolean {
  return a.minX - margin < b.maxX && b.minX - margin < a.maxX && a.minY - margin < b.maxY && b.minY - margin < a.maxY;
}

export function growBox(b: Box, m: number): Box {
  return { minX: b.minX - m, minY: b.minY - m, maxX: b.maxX + m, maxY: b.maxY + m };
}

export function rectPolygon(minX: number, minY: number, maxX: number, maxY: number): Point[] {
  return [
    [minX, minY],
    [maxX, minY],
    [maxX, maxY],
    [minX, maxY],
  ];
}

/** A rounded rectangle centered on 0,0 as a polygon, arcs cut into `segments` per corner. */
export function roundedRectPolygon(width: number, height: number, radius: number, segments = 6): Point[] {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  const hw = width / 2;
  const hh = height / 2;
  if (r <= EPS) return rectPolygon(-hw, -hh, hw, hh);
  const out: Point[] = [];
  const corners: [number, number, number][] = [
    [hw - r, -hh + r, -90],
    [hw - r, hh - r, 0],
    [-hw + r, hh - r, 90],
    [-hw + r, -hh + r, 180],
  ];
  for (const [cx, cy, start] of corners) {
    for (let i = 0; i <= segments; i++) {
      const a = ((start + (90 * i) / segments) * Math.PI) / 180;
      out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  }
  return out;
}

export function circlePolygon(cx: number, cy: number, r: number, segments = 32): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (2 * Math.PI * i) / segments;
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}

/** The board outline polygon (counterclockwise). */
export function outlinePolygon(outline: { width: number; height: number; cornerRadius?: number } | Point[]): Point[] {
  if (Array.isArray(outline)) {
    const pts = outline.map((p) => [Number(p[0]), Number(p[1])] as Point);
    return signedArea(pts) < 0 ? pts.reverse() : pts;
  }
  const { width, height } = outline;
  const r = Math.max(0, Math.min(outline.cornerRadius ?? 0, width / 2, height / 2));
  return roundedRectPolygon(width, height, r, 8).map(([x, y]) => [round(x + width / 2, 6), round(y + height / 2, 6)] as Point);
}

export function signedArea(points: Point[]): number {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i]!;
    const [x2, y2] = points[(i + 1) % points.length]!;
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

export function pointInPolygon([x, y]: Point, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance from a point to a segment. */
export function pointSegmentDistance([px, py]: Point, [ax, ay]: Point, [bx, by]: Point): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

function orient(a: Point, b: Point, c: Point): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

export function segmentsIntersect(a: Point, b: Point, c: Point, d: Point): boolean {
  const d1 = orient(c, d, a);
  const d2 = orient(c, d, b);
  const d3 = orient(a, b, c);
  const d4 = orient(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  return false;
}

export function segmentSegmentDistance(a: Point, b: Point, c: Point, d: Point): number {
  if (segmentsIntersect(a, b, c, d)) return 0;
  return Math.min(pointSegmentDistance(a, c, d), pointSegmentDistance(b, c, d), pointSegmentDistance(c, a, b), pointSegmentDistance(d, a, b));
}

/** A convex core plus a radius. One point: a disc; two: a capsule; more: a convex polygon. */
export interface Shape {
  core: Point[];
  radius: number;
  box: Box;
}

export function makeShape(core: Point[], radius: number): Shape {
  return { core, radius, box: growBox(boxOf(core), radius) };
}

function pointInConvex(p: Point, poly: Point[]): boolean {
  if (poly.length < 3) return false;
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const o = orient(poly[i]!, poly[(i + 1) % poly.length]!, p);
    if (Math.abs(o) < 1e-12) continue;
    const s = o > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

function coreEdges(core: Point[]): [Point, Point][] {
  if (core.length === 1) return [[core[0]!, core[0]!]];
  if (core.length === 2) return [[core[0]!, core[1]!]];
  return core.map((p, i) => [p, core[(i + 1) % core.length]!] as [Point, Point]);
}

/** Distance between the cores (0 when they overlap). */
export function coreDistance(a: Point[], b: Point[]): number {
  if (a.length >= 3 && pointInConvex(b[0]!, a)) return 0;
  if (b.length >= 3 && pointInConvex(a[0]!, b)) return 0;
  let best = Infinity;
  for (const [p, q] of coreEdges(a)) {
    for (const [r, s] of coreEdges(b)) {
      const d = segmentSegmentDistance(p, q, r, s);
      if (d < best) best = d;
      if (best === 0) return 0;
    }
  }
  return best;
}

/** Edge-to-edge distance between two shapes; negative when they overlap. */
export function shapeDistance(a: Shape, b: Shape): number {
  return coreDistance(a.core, b.core) - a.radius - b.radius;
}

/** Distance from a point to a shape's edge; negative inside. */
export function pointShapeDistance(p: Point, s: Shape): number {
  if (s.core.length >= 3 && pointInConvex(p, s.core)) return -s.radius;
  let best = Infinity;
  for (const [a, b] of coreEdges(s.core)) best = Math.min(best, pointSegmentDistance(p, a, b));
  return best - s.radius;
}

/** A pad's copper as a shape, in board coordinates. */
export function padShape(pad: Pick<BoardPad, "x" | "y" | "width" | "height" | "rotation" | "shape" | "cornerRadius">, grow = 0): Shape {
  const { x, y, width, height, rotation } = pad;
  if (pad.shape === "circle") return makeShape([[x, y]], Math.max(width, height) / 2 + grow);
  if (pad.shape === "oval") {
    const r = Math.min(width, height) / 2;
    const half = Math.max(width, height) / 2 - r;
    const along: Point = width >= height ? [half, 0] : [0, half];
    const a = rotatePoint(along, rotation);
    return makeShape(
      [
        [x - a[0], y - a[1]],
        [x + a[0], y + a[1]],
      ],
      r + grow,
    );
  }
  const r = pad.shape === "roundrect" ? Math.min(pad.cornerRadius, width / 2, height / 2) : 0;
  const hw = width / 2 - r;
  const hh = height / 2 - r;
  const core = rectPolygon(-hw, -hh, hw, hh).map((p) => {
    const [rx, ry] = rotatePoint(p, rotation);
    return [rx + x, ry + y] as Point;
  });
  return makeShape(core, r + grow);
}

/** A pad's outline as a polygon (for drawing and Gerber regions). */
export function padPolygon(pad: Pick<BoardPad, "x" | "y" | "width" | "height" | "rotation" | "shape" | "cornerRadius">, grow = 0, segments = 6): Point[] {
  const w = pad.width + 2 * grow;
  const h = pad.height + 2 * grow;
  let local: Point[];
  if (pad.shape === "circle") return circlePolygon(pad.x, pad.y, Math.max(w, h) / 2, 32);
  if (pad.shape === "oval") local = roundedRectPolygon(w, h, Math.min(w, h) / 2, 10);
  else if (pad.shape === "roundrect") local = roundedRectPolygon(w, h, pad.cornerRadius + grow, segments);
  else local = grow > 0 ? roundedRectPolygon(w, h, grow, segments) : rectPolygon(-w / 2, -h / 2, w / 2, h / 2);
  return local.map((p) => {
    const [rx, ry] = rotatePoint(p, pad.rotation);
    return [rx + pad.x, ry + pad.y] as Point;
  });
}

/** Shortest distance from a point to a polygon's edges (closed). */
export function pointPolygonEdgeDistance(p: Point, poly: Point[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) best = Math.min(best, pointSegmentDistance(p, poly[i]!, poly[(i + 1) % poly.length]!));
  return best;
}

/** Shortest distance from a shape's edge to a polygon's edges (for edge clearance). */
export function shapePolygonEdgeDistance(s: Shape, poly: Point[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    best = Math.min(best, coreDistance(s.core, [a, b]));
  }
  return best - s.radius;
}

/** Convex polygons overlap (separating axis test). */
export function convexOverlap(a: Point[], b: Point[]): boolean {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]!;
      const q = poly[(i + 1) % poly.length]!;
      const nx = q[1] - p[1];
      const ny = p[0] - q[0];
      let aMin = Infinity;
      let aMax = -Infinity;
      for (const v of a) {
        const d = v[0] * nx + v[1] * ny;
        aMin = Math.min(aMin, d);
        aMax = Math.max(aMax, d);
      }
      let bMin = Infinity;
      let bMax = -Infinity;
      for (const v of b) {
        const d = v[0] * nx + v[1] * ny;
        bMin = Math.min(bMin, d);
        bMax = Math.max(bMax, d);
      }
      const len = Math.hypot(nx, ny) || 1;
      if (aMax <= bMin + 1e-9 * len || bMax <= aMin + 1e-9 * len) return false;
    }
  }
  return true;
}

export function polygonCentroid(points: Point[]): Point {
  let x = 0;
  let y = 0;
  for (const p of points) {
    x += p[0];
    y += p[1];
  }
  return [x / points.length, y / points.length];
}

function closestOnSegment(p: Point, a: Point, b: Point): Point {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return [a[0] + t * dx, a[1] + t * dy];
}

/** The pair of points, one on each core, that are closest (the same point when they cross). */
export function closestCorePoints(a: Point[], b: Point[]): [Point, Point] {
  let best: [Point, Point] = [a[0]!, b[0]!];
  let bestD = Infinity;
  const consider = (p: Point, q: Point) => {
    const d = dist(p, q);
    if (d < bestD) {
      bestD = d;
      best = [p, q];
    }
  };
  for (const [p, q] of coreEdges(a)) {
    for (const [r, s] of coreEdges(b)) {
      consider(p, closestOnSegment(p, r, s));
      consider(q, closestOnSegment(q, r, s));
      consider(closestOnSegment(r, p, q), r);
      consider(closestOnSegment(s, p, q), s);
    }
  }
  return best;
}

/** The point midway between two shapes' nearest edges: where a clearance problem is. */
export function spotBetween(a: Shape, b: Shape): Point {
  const [p, q] = closestCorePoints(a.core, b.core);
  const d = dist(p, q);
  if (d < 1e-9) return p;
  // Step out from each core by its radius toward the other, then take the middle.
  const ux = (q[0] - p[0]) / d;
  const uy = (q[1] - p[1]) / d;
  const pa: Point = [p[0] + ux * a.radius, p[1] + uy * a.radius];
  const qb: Point = [q[0] - ux * b.radius, q[1] - uy * b.radius];
  return [(pa[0] + qb[0]) / 2, (pa[1] + qb[1]) / 2];
}

/** The point on a polygon's edges nearest a shape's core. */
export function nearestEdgePoint(s: Shape, poly: Point[]): Point {
  let best: Point = poly[0]!;
  let bestD = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const [p, q] = closestCorePoints(s.core, [poly[i]!, poly[(i + 1) % poly.length]!]);
    const d = dist(p, q);
    if (d < bestD) {
      bestD = d;
      best = q;
    }
  }
  return best;
}
