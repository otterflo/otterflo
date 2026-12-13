import { pointInPolygon, pointSegmentDistance, type Shape } from "../geometry.js";
import type { Box, Point } from "../types.js";

/*
 * The routing grid: nodes every `g` millimeters on both copper layers. Node coordinates sit on the
 * 0.01mm lattice (the pitch and the origin are multiples of 0.01mm), so the router's tracks come
 * out on round numbers.
 *
 * Each width class (a track width, or the via) has a raster per layer: for every node, which net's
 * copper is within reach of a track (or via) of that class centered there. A node is free for net N
 * when nobody's copper is in reach, or only N's. Hard rasters hold what the router never moves
 * (pads, existing tracks and vias, the board's edge, keepouts); soft rasters hold the router's own
 * copper, which it can rip up.
 */

/** Nobody's copper is in reach. */
export const FREE = -1;
/** Copper of two nets, a hole, the edge or a keepout: no net may use the node. */
export const BLOCK = -2;
/** Router copper of two or more nets (soft rasters only). */
export const MULTI = -3;

export interface Grid {
  ox: number;
  oy: number;
  g: number;
  nx: number;
  ny: number;
  /** Nodes per layer. */
  n: number;
  xs: Float64Array;
  ys: Float64Array;
}

/** Pitches the router picks from: multiples of 0.01mm, so nodes stay on the 0.01mm lattice. */
export const PITCHES = [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.75, 1];

/** Upper bound on nodes per layer: keeps memory near 30MB on the largest boards. */
export const MAX_NODES = 1_000_000;

const snap2 = (v: number) => Math.round(v * 100) / 100;

/** Parts with pads closer than this (0.5mm-pitch QFNs) get the finest grid. */
export const FINE_PITCH = 0.6;

/**
 * The pitch for these rules: about a quarter of the track-plus-clearance pitch (0.1mm for the
 * default 0.25mm tracks and 0.2mm clearance); 0.05mm when a part's pads are under FINE_PITCH apart,
 * so a track fits between tracks leaving neighboring pins; coarser when the board would need too
 * many nodes.
 */
export function choosePitch(box: Box, clearance: number, trackWidth: number, minPadPitch = Infinity): number {
  let ideal = (clearance + trackWidth) / 4;
  if (minPadPitch < FINE_PITCH) ideal = Math.min(ideal, PITCHES[0]!);
  let i = 0;
  while (i + 1 < PITCHES.length && PITCHES[i + 1]! <= ideal + 1e-9) i++;
  const nodes = (g: number) => (Math.floor((box.maxX - box.minX) / g) + 2) * (Math.floor((box.maxY - box.minY) / g) + 2);
  while (i + 1 < PITCHES.length && nodes(PITCHES[i]!) > MAX_NODES) i++;
  return PITCHES[i]!;
}

export function makeGrid(box: Box, g: number): Grid {
  const ox = snap2(Math.floor(box.minX / g + 1e-9) * g);
  const oy = snap2(Math.floor(box.minY / g + 1e-9) * g);
  const nx = Math.floor((box.maxX - ox) / g + 1e-9) + 1;
  const ny = Math.floor((box.maxY - oy) / g + 1e-9) + 1;
  const xs = new Float64Array(nx);
  const ys = new Float64Array(ny);
  for (let i = 0; i < nx; i++) xs[i] = snap2(ox + i * g);
  for (let i = 0; i < ny; i++) ys[i] = snap2(oy + i * g);
  return { ox, oy, g, nx, ny, n: nx * ny, xs, ys };
}

/** Node index range covering a box, clipped to the grid. */
export interface NodeRange {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export function rangeOf(grid: Grid, minX: number, minY: number, maxX: number, maxY: number): NodeRange | null {
  const x0 = Math.max(0, Math.ceil((minX - grid.ox) / grid.g - 1e-9));
  const y0 = Math.max(0, Math.ceil((minY - grid.oy) / grid.g - 1e-9));
  const x1 = Math.min(grid.nx - 1, Math.floor((maxX - grid.ox) / grid.g + 1e-9));
  const y1 = Math.min(grid.ny - 1, Math.floor((maxY - grid.oy) / grid.g + 1e-9));
  if (x0 > x1 || y0 > y1) return null;
  return { x0, y0, x1, y1 };
}

export function intersectRange(a: NodeRange, b: NodeRange): NodeRange | null {
  const x0 = Math.max(a.x0, b.x0);
  const y0 = Math.max(a.y0, b.y0);
  const x1 = Math.min(a.x1, b.x1);
  const y1 = Math.min(a.y1, b.y1);
  if (x0 > x1 || y0 > y1) return null;
  return { x0, y0, x1, y1 };
}

/** The node nearest a point (clamped to the grid). */
export function nearestNode(grid: Grid, [x, y]: Point): number {
  const ix = Math.min(grid.nx - 1, Math.max(0, Math.round((x - grid.ox) / grid.g)));
  const iy = Math.min(grid.ny - 1, Math.max(0, Math.round((y - grid.oy) / grid.g)));
  return iy * grid.nx + ix;
}

export function nodePoint(grid: Grid, idx: number): Point {
  return [grid.xs[idx % grid.nx]!, grid.ys[(idx / grid.nx) | 0]!];
}

/** Distance from a point to a shape's copper edge (negative inside), without allocating. */
export function distToShape(x: number, y: number, s: Shape): number {
  const c = s.core;
  if (c.length === 1) return Math.hypot(x - c[0]![0], y - c[0]![1]) - s.radius;
  if (c.length === 2) return pointSegmentDistance([x, y], c[0]!, c[1]!) - s.radius;
  // Convex polygon: inside when on the same side of every edge.
  let inside = true;
  let sign = 0;
  let best = Infinity;
  for (let i = 0; i < c.length; i++) {
    const a = c[i]!;
    const b = c[(i + 1) % c.length]!;
    const o = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    if (Math.abs(o) > 1e-12) {
      const sg = o > 0 ? 1 : -1;
      if (sign === 0) sign = sg;
      else if (sg !== sign) inside = false;
    }
    const d = pointSegmentDistance([x, y], a, b);
    if (d < best) best = d;
  }
  return inside ? -s.radius : best - s.radius;
}

/** Calls fn for every node within `reach` of the shape's copper (distance < reach), inside `clip`. */
export function forNodesNear(grid: Grid, s: Shape, reach: number, fn: (idx: number) => void, clip?: NodeRange): void {
  let r = rangeOf(grid, s.box.minX - reach, s.box.minY - reach, s.box.maxX + reach, s.box.maxY + reach);
  if (r && clip) r = intersectRange(r, clip);
  if (!r) return;
  const { xs, ys, nx } = grid;
  for (let iy = r.y0; iy <= r.y1; iy++) {
    const y = ys[iy]!;
    const row = iy * nx;
    for (let ix = r.x0; ix <= r.x1; ix++) {
      if (distToShape(xs[ix]!, y, s) < reach) fn(row + ix);
    }
  }
}

/** Marks a node in a hard raster: the first net owns it, a second net blocks it. */
export function markHard(arr: Int16Array, idx: number, net: number): void {
  const v = arr[idx]!;
  if (v === FREE) arr[idx] = net;
  else if (v !== net) arr[idx] = BLOCK;
}

/** Marks a node in a soft raster: the first net owns it, a second net makes it MULTI. */
export function markSoft(arr: Int16Array, idx: number, net: number): void {
  const v = arr[idx]!;
  if (v === FREE) arr[idx] = net;
  else if (v !== net) arr[idx] = MULTI;
}

/**
 * Inside-the-outline test and distance to its edges for every node, by scanlines and edge capsules
 * (instead of a polygon test per node). Nodes farther than `reach` from every edge keep Infinity.
 */
export function outlineField(grid: Grid, outline: Point[], reach: number): { inside: Uint8Array; edge: Float32Array } {
  const inside = new Uint8Array(grid.n);
  const edge = new Float32Array(grid.n).fill(Infinity);
  const { nx, ny, xs, ys } = grid;
  const xsCross: number[] = [];
  for (let iy = 0; iy < ny; iy++) {
    const y = ys[iy]!;
    xsCross.length = 0;
    for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
      const [xi, yi] = outline[i]!;
      const [xj, yj] = outline[j]!;
      if (yi > y !== yj > y) xsCross.push(((xj - xi) * (y - yi)) / (yj - yi) + xi);
    }
    xsCross.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xsCross.length; k += 2) {
      const r = rangeOf(grid, xsCross[k]!, y, xsCross[k + 1]!, y);
      if (!r) continue;
      for (let ix = r.x0; ix <= r.x1; ix++) {
        const x = xs[ix]!;
        if (x > xsCross[k]! && x < xsCross[k + 1]!) inside[iy * nx + ix] = 1;
      }
    }
  }
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]!;
    const b = outline[(i + 1) % outline.length]!;
    const r = rangeOf(grid, Math.min(a[0], b[0]) - reach, Math.min(a[1], b[1]) - reach, Math.max(a[0], b[0]) + reach, Math.max(a[1], b[1]) + reach);
    if (!r) continue;
    for (let iy = r.y0; iy <= r.y1; iy++) {
      for (let ix = r.x0; ix <= r.x1; ix++) {
        const idx = iy * nx + ix;
        const d = pointSegmentDistance([xs[ix]!, ys[iy]!], a, b);
        if (d < edge[idx]!) edge[idx] = d;
      }
    }
  }
  return { inside, edge };
}

/** Same as outlineField for a keepout polygon, limited to its box grown by `reach`. */
export function polygonNodes(grid: Grid, poly: Point[], reach: number, fn: (idx: number, inside: boolean, edgeDist: number) => void): void {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of poly) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const r = rangeOf(grid, minX - reach, minY - reach, maxX + reach, maxY + reach);
  if (!r) return;
  for (let iy = r.y0; iy <= r.y1; iy++) {
    for (let ix = r.x0; ix <= r.x1; ix++) {
      const p: Point = [grid.xs[ix]!, grid.ys[iy]!];
      let d = Infinity;
      for (let i = 0; i < poly.length; i++) d = Math.min(d, pointSegmentDistance(p, poly[i]!, poly[(i + 1) % poly.length]!));
      fn(iy * grid.nx + ix, pointInPolygon(p, poly), d);
    }
  }
}
