import type { Point } from "../types.js";

/*
 * A grid path → a clean polyline: drop repeated and collinear points, pull the line tight with
 * octilinear shortcuts (straight, or one straight piece plus one 45° piece), then cut the 90°
 * corners that are left with 45° chamfers. Every replacement is checked with `ok` (the exact
 * clearance check), and no turn sharper than 90° is ever made. Grid points sit on the 0.01mm
 * lattice; the first and last point may be a pad's center off that lattice, so new corners are
 * rounded to the micrometer (exact for both), and a shortcut from a pad's center replaces the
 * short off-angle leg into the grid with a clean 0°/45°/90° entry where it's clear.
 */

export type SegmentCheck = (a: Point, b: Point) => boolean;

const snap = (v: number) => Math.round(v * 1000) / 1000;
const same = (a: Point, b: Point) => Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;

/** The octant (0 = east, counterclockwise) of a move, or -1 when it isn't octilinear. */
export function octant(a: Point, b: Point): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax < 1e-9 && ay < 1e-9) return -1;
  if (ay < 1e-6) return dx > 0 ? 0 : 4;
  if (ax < 1e-6) return dy > 0 ? 2 : 6;
  if (Math.abs(ax - ay) < 1e-6) {
    if (dx > 0) return dy > 0 ? 1 : 7;
    return dy > 0 ? 3 : 5;
  }
  return -1;
}

/** Turn between two octants in 45° steps (0 straight … 4 reverse). */
export function turnOf(a: number, b: number): number {
  const d = Math.abs(a - b);
  return d > 4 ? 8 - d : d;
}

const OCT: Point[] = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];

export function dedupe(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) if (!out.length || !same(out[out.length - 1]!, p)) out.push(p);
  return out;
}

/** Drops points where the line goes straight on. */
export function mergeCollinear(points: Point[]): Point[] {
  const pts = dedupe(points);
  if (pts.length < 3) return pts;
  const out: Point[] = [pts[0]!];
  for (let i = 1; i + 1 < pts.length; i++) {
    const a = out[out.length - 1]!;
    const b = pts[i]!;
    const c = pts[i + 1]!;
    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const bcx = c[0] - b[0];
    const bcy = c[1] - b[1];
    const cross = abx * bcy - aby * bcx;
    const dot = abx * bcx + aby * bcy;
    const scale = Math.hypot(abx, aby) * Math.hypot(bcx, bcy);
    if (dot > 0 && Math.abs(cross) <= 1e-9 * Math.max(1, scale)) continue;
    out.push(b);
  }
  out.push(pts[pts.length - 1]!);
  return out;
}

/** The two octilinear two-piece paths from a to b: diagonal then straight, straight then diagonal. */
function corners(a: Point, b: Point): Point[] {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  if (ax < 1e-9 || ay < 1e-9 || Math.abs(ax - ay) < 1e-9) return [];
  const sx = Math.sign(dx);
  const sy = Math.sign(dy);
  const m = Math.min(ax, ay);
  // Diagonal first: the corner is m along the diagonal from a.
  const c1: Point = [snap(a[0] + sx * m), snap(a[1] + sy * m)];
  // Straight first: the corner is m before b along the diagonal.
  const c2: Point = [snap(b[0] - sx * m), snap(b[1] - sy * m)];
  return [c1, c2];
}

function turnsFine(prev: Point | undefined, from: Point, firstTo: Point, lastFrom: Point, to: Point, next: Point | undefined): boolean {
  const first = octant(from, firstTo);
  const last = octant(lastFrom, to);
  if (first < 0 || last < 0) return false;
  if (prev) {
    const p = octant(prev, from);
    if (p >= 0 && turnOf(p, first) > 2) return false;
  }
  if (next) {
    const q = octant(to, next);
    if (q >= 0 && turnOf(last, q) > 2) return false;
  }
  if (first !== last && turnOf(first, last) > 2) return false;
  return true;
}

/** Pulls a lattice polyline tight with octilinear shortcuts. */
export function shortcut(points: Point[], ok: SegmentCheck, lookahead = 48): Point[] {
  const pts = mergeCollinear(points);
  if (pts.length < 3) return pts;
  const out: Point[] = [pts[0]!];
  let i = 0;
  while (i < pts.length - 1) {
    let jumped = false;
    const from = pts[i]!;
    const prev = out.length >= 2 ? out[out.length - 2] : undefined;
    for (let j = Math.min(pts.length - 1, i + lookahead); j >= i + 2; j--) {
      const to = pts[j]!;
      const next = pts[j + 1];
      if (octant(from, to) >= 0) {
        if (turnsFine(prev, from, to, from, to, next) && ok(from, to)) {
          out.push(to);
          i = j;
          jumped = true;
          break;
        }
        continue;
      }
      for (const c of corners(from, to)) {
        if (turnsFine(prev, from, c, c, to, next) && ok(from, c) && ok(c, to)) {
          out.push(c, to);
          i = j;
          jumped = true;
          break;
        }
      }
      if (jumped) break;
    }
    if (!jumped) {
      out.push(pts[i + 1]!);
      i++;
    }
  }
  return mergeCollinear(out);
}

/** Cuts 90° corners into two 45° turns where the chamfer is clear. */
export function chamfer(points: Point[], ok: SegmentCheck, maxCut = 1): Point[] {
  const pts = mergeCollinear(points);
  if (pts.length < 3) return pts;
  const out: Point[] = [pts[0]!];
  for (let k = 1; k + 1 < pts.length; k++) {
    const a = out[out.length - 1]!;
    const p = pts[k]!;
    const b = pts[k + 1]!;
    const din = octant(a, p);
    const dout = octant(p, b);
    if (din < 0 || dout < 0 || turnOf(din, dout) !== 2) {
      out.push(p);
      continue;
    }
    // Lengths along the axes; leave half of each piece for the corner at its other end.
    const inLen = Math.max(Math.abs(p[0] - a[0]), Math.abs(p[1] - a[1]));
    const outLen = Math.max(Math.abs(b[0] - p[0]), Math.abs(b[1] - p[1]));
    const limit = Math.min(maxCut, (k === 1 ? inLen : inLen / 2), (k + 2 === pts.length ? outLen : outLen / 2));
    const vi = OCT[din]!;
    const vo = OCT[dout]!;
    let done = false;
    for (const f of [1, 0.5, 0.25]) {
      const t = Math.floor(limit * f * 100) / 100;
      if (t < 0.05) break;
      const c1: Point = [snap(p[0] - vi[0] * t), snap(p[1] - vi[1] * t)];
      const c2: Point = [snap(p[0] + vo[0] * t), snap(p[1] + vo[1] * t)];
      if (ok(c1, c2)) {
        out.push(c1, c2);
        done = true;
        break;
      }
    }
    if (!done) out.push(p);
  }
  out.push(pts[pts.length - 1]!);
  return mergeCollinear(out);
}

/**
 * The whole cleanup for one track run. Its ends may be pads' centers joined to the grid by a short
 * leg at any angle; the shortcuts start from them too, so most legs come out octilinear.
 */
export function simplifyRun(points: Point[], ok: SegmentCheck): Point[] {
  let pts = dedupe(points);
  if (pts.length < 2) return pts;
  pts = shortcut(pts, ok);
  pts = chamfer(pts, ok);
  return mergeCollinear(pts);
}
