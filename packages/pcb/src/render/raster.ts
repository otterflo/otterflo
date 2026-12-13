import type { Point } from "../types.js";

/*
 * A scanline polygon rasterizer with anti-aliasing: each pixel row is sampled on SUB sub-rows,
 * and on each sub-row the spans inside the polygons (nonzero winding, so overlapping shapes of
 * one fill join) add their exact horizontal coverage. A fill composes into a coverage layer
 * (0…1 per pixel), adding (dark) or removing (clear), which is how the fab layers' polarity steps
 * replay. Layers are then painted onto an RGB image with a color and an opacity, or onto a
 * transparent RGBA canvas (previews).
 */

const SUB = 5;

export class Layer {
  readonly data: Float32Array;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.data = new Float32Array(width * height);
  }
}

interface Edge {
  y0: number;
  y1: number;
  x0: number;
  slope: number;
  dir: number;
}

/**
 * Fills polygons (pixel coordinates, y down) into a layer. `mode` "dark" adds coverage, "clear"
 * removes it; `alpha` scales the coverage (1 = opaque).
 */
export function fill(layer: Layer, contours: Point[][], mode: "dark" | "clear" = "dark", alpha = 1): void {
  const { width, height, data } = layer;
  const edges: Edge[] = [];
  let minY = Infinity;
  let maxY = -Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  for (const c of contours) {
    const n = c.length;
    if (n < 3) continue;
    for (let i = 0; i < n; i++) {
      const a = c[i]!;
      const b = c[(i + 1) % n]!;
      if (a[0] < minX) minX = a[0];
      if (a[0] > maxX) maxX = a[0];
      if (a[1] === b[1]) continue;
      const dir = b[1] > a[1] ? 1 : -1;
      const [p, q] = dir > 0 ? [a, b] : [b, a];
      edges.push({ y0: p[1], y1: q[1], x0: p[0], slope: (q[0] - p[0]) / (q[1] - p[1]), dir });
      if (p[1] < minY) minY = p[1];
      if (q[1] > maxY) maxY = q[1];
    }
  }
  if (!edges.length) return;
  const rowStart = Math.max(0, Math.floor(minY));
  const rowEnd = Math.min(height, Math.ceil(maxY));
  if (rowStart >= rowEnd) return;
  const colStart = Math.max(0, Math.floor(minX));
  const colEnd = Math.min(width, Math.ceil(maxX) + 1);
  if (colStart >= colEnd) return;
  edges.sort((e, f) => e.y0 - f.y0);

  const span = colEnd - colStart;
  const partial = new Float32Array(span + 2);
  const run = new Float32Array(span + 2);
  const w = 1 / SUB;
  let next = 0;
  let active: Edge[] = [];
  const xs: number[] = [];
  const ds: number[] = [];
  const order: number[] = [];

  const addSpan = (xa: number, xb: number) => {
    xa = Math.max(colStart, xa) - colStart;
    xb = Math.min(colEnd, xb) - colStart;
    if (xb <= xa) return;
    const ia = Math.floor(xa);
    const ib = Math.floor(xb);
    if (ia === ib) {
      partial[ia]! += (xb - xa) * w;
      return;
    }
    partial[ia]! += (ia + 1 - xa) * w;
    run[ia + 1]! += w;
    run[ib]! -= w;
    partial[ib]! += (xb - ib) * w;
  };

  for (let row = rowStart; row < rowEnd; row++) {
    partial.fill(0);
    run.fill(0);
    let any = false;
    for (let s = 0; s < SUB; s++) {
      const sy = row + (s + 0.5) / SUB;
      while (next < edges.length && edges[next]!.y0 <= sy) active.push(edges[next++]!);
      if (active.length) active = active.filter((e) => e.y1 > sy);
      if (!active.length) continue;
      xs.length = 0;
      ds.length = 0;
      for (const e of active) {
        if (e.y0 > sy) continue;
        xs.push(e.x0 + (sy - e.y0) * e.slope);
        ds.push(e.dir);
      }
      order.length = xs.length;
      for (let i = 0; i < xs.length; i++) order[i] = i;
      order.sort((i, j) => xs[i]! - xs[j]!);
      let winding = 0;
      let start = 0;
      for (const i of order) {
        const before = winding;
        winding += ds[i]!;
        if (before === 0 && winding !== 0) start = xs[i]!;
        else if (before !== 0 && winding === 0) {
          addSpan(start, xs[i]!);
          any = true;
        }
      }
    }
    if (!any) continue;
    let r = 0;
    const base = row * width + colStart;
    for (let x = 0; x < span; x++) {
      r += run[x]!;
      let c = partial[x]! + r;
      if (c <= 1e-6) continue;
      if (c > 1) c = 1;
      c *= alpha;
      const i = base + x;
      if (mode === "dark") data[i] = data[i]! + c * (1 - data[i]!);
      else data[i] = data[i]! * (1 - c);
    }
  }
}

/** An RGB image (8 bits per channel) to paint layers onto. */
export class Image {
  readonly rgb: Uint8Array;
  constructor(
    readonly width: number,
    readonly height: number,
    background: RGB,
  ) {
    this.rgb = new Uint8Array(width * height * 3);
    for (let i = 0; i < width * height; i++) {
      this.rgb[i * 3] = background[0];
      this.rgb[i * 3 + 1] = background[1];
      this.rgb[i * 3 + 2] = background[2];
    }
  }

  /** Paints a color through a layer's coverage, times `opacity`. */
  paint(layer: Layer, color: RGB, opacity = 1): void {
    const { data } = layer;
    const rgb = this.rgb;
    for (let i = 0; i < data.length; i++) {
      const a = data[i]! * opacity;
      if (a <= 0.002) continue;
      const j = i * 3;
      rgb[j] = Math.round(rgb[j]! + (color[0] - rgb[j]!) * a);
      rgb[j + 1] = Math.round(rgb[j + 1]! + (color[1] - rgb[j + 1]!) * a);
      rgb[j + 2] = Math.round(rgb[j + 2]! + (color[2] - rgb[j + 2]!) * a);
    }
  }
}

/**
 * An RGBA image that starts transparent: layers paint over what is there (premultiplied while
 * painting, so anti-aliased edges keep their own color over nothing) and can erase it, for holes.
 * `rgba()` gives the 8-bit, straight-alpha pixels PNG stores.
 */
export class Canvas {
  /** Premultiplied red, green, blue (0…255) and alpha (0…1) per pixel. */
  readonly data: Float32Array;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.data = new Float32Array(width * height * 4);
  }

  /** Paints a color through a layer's coverage, times `opacity`, over what is there. */
  paint(layer: Layer, color: RGB, opacity = 1): void {
    const { data: cover } = layer;
    const d = this.data;
    for (let i = 0; i < cover.length; i++) {
      const a = cover[i]! * opacity;
      if (a <= 0.002) continue;
      const j = i * 4;
      const keep = 1 - a;
      d[j] = color[0] * a + d[j]! * keep;
      d[j + 1] = color[1] * a + d[j + 1]! * keep;
      d[j + 2] = color[2] * a + d[j + 2]! * keep;
      d[j + 3] = a + d[j + 3]! * keep;
    }
  }

  /** Takes away what is painted through a layer's coverage, back toward transparent. */
  erase(layer: Layer): void {
    const { data: cover } = layer;
    const d = this.data;
    for (let i = 0; i < cover.length; i++) {
      const a = cover[i]!;
      if (a <= 0.002) continue;
      const j = i * 4;
      const keep = 1 - a;
      d[j] = d[j]! * keep;
      d[j + 1] = d[j + 1]! * keep;
      d[j + 2] = d[j + 2]! * keep;
      d[j + 3] = d[j + 3]! * keep;
    }
  }

  /** 8-bit RGBA, not premultiplied; fully transparent pixels are 0, 0, 0, 0. */
  rgba(): Uint8Array {
    const d = this.data;
    const out = new Uint8Array(this.width * this.height * 4);
    for (let j = 0; j < d.length; j += 4) {
      const a = d[j + 3]!;
      const alpha = Math.round(a * 255);
      if (alpha === 0) continue;
      out[j] = Math.min(255, Math.round(d[j]! / a));
      out[j + 1] = Math.min(255, Math.round(d[j + 1]! / a));
      out[j + 2] = Math.min(255, Math.round(d[j + 2]! / a));
      out[j + 3] = alpha;
    }
    return out;
  }
}

export type RGB = [number, number, number];

export function hex(color: string): RGB {
  const v = color.replace("#", "");
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

// ---------------------------------------------------------------------------------------------
// Shapes as polygons (any coordinates; `tol` is the largest gap allowed between a curve and its
// chords, in the same units)

function arcSegments(r: number, tol: number): number {
  if (r <= tol) return 8;
  const n = Math.ceil(Math.PI / Math.acos(1 - tol / r));
  return Math.max(8, Math.min(256, n));
}

export function circle(cx: number, cy: number, r: number, tol: number): Point[] {
  const n = arcSegments(r, tol);
  const out: Point[] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return out;
}

/** A segment with round ends: two half circles joined, counterclockwise. */
export function capsule(a: Point, b: Point, r: number, tol: number): Point[] {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return circle(a[0], a[1], r, tol);
  const base = Math.atan2(dy, dx);
  const half = Math.max(4, Math.ceil(arcSegments(r, tol) / 2));
  const out: Point[] = [];
  for (let i = 0; i <= half; i++) {
    const t = base - Math.PI / 2 + (Math.PI * i) / half;
    out.push([b[0] + r * Math.cos(t), b[1] + r * Math.sin(t)]);
  }
  for (let i = 0; i <= half; i++) {
    const t = base + Math.PI / 2 + (Math.PI * i) / half;
    out.push([a[0] + r * Math.cos(t), a[1] + r * Math.sin(t)]);
  }
  return out;
}

/** A polyline stroked with round ends and joins, as one capsule per segment. */
export function stroke(points: Point[], width: number, tol: number): Point[][] {
  const r = width / 2;
  if (points.length === 1) return [circle(points[0]![0], points[0]![1], r, tol)];
  const out: Point[][] = [];
  for (let i = 0; i + 1 < points.length; i++) out.push(capsule(points[i]!, points[i + 1]!, r, tol));
  return out;
}

/** Signed area, positive counterclockwise (y up). */
export function area(points: Point[]): number {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/** The same polygon counterclockwise, so shapes of one fill add up instead of canceling. */
export function counterclockwise(points: Point[]): Point[] {
  return area(points) < 0 ? points.slice().reverse() : points;
}
