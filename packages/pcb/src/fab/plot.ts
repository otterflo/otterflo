import { textStrokes } from "../font.js";
import { boxOf, circlePolygon, makeShape, padShape, pointInPolygon, pointShapeDistance, rotatePoint, signedArea, type Shape } from "../geometry.js";
import type { Board, BoardPad, CopperLayer, Netlist, PadShape, Point, Side } from "../types.js";

/*
 * What each fab layer holds, as plain plotting operations: pads flashed with their shape, round
 * flashes, strokes drawn with a round tool, and filled regions, each in dark (add) or clear
 * (remove) polarity, applied in order. The Gerber writer turns them into apertures and draws, and
 * the PNG renderer rasterizes the very same operations, so the picture shows what the fab gets.
 * Board coordinates throughout: millimeters, origin bottom left, +y up, seen from the top (the
 * bottom layers are not mirrored, as fab files expect).
 */

export type Polarity = "dark" | "clear";

/** X2 aperture functions (the Gerber spec's `.AperFunction` values) used by the layers. */
export const FN = {
  smdPad: "SMDPad,CuDef",
  componentPad: "ComponentPad",
  viaPad: "ViaPad",
  conductor: "Conductor",
  profile: "Profile",
  clearance: "Other,Clearance",
  thermal: "Other,ThermalRelief",
  legend: "Other,Legend",
} as const;

export interface PadPrim {
  kind: "pad";
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  shape: PadShape;
  cornerRadius: number;
  fn: string;
  net?: string | null;
  ref?: string;
  pin?: string;
}

export interface CirclePrim {
  kind: "circle";
  x: number;
  y: number;
  diameter: number;
  fn: string;
  net?: string | null;
}

/** A polyline drawn with a round tool of `width` (round ends and joins). */
export interface StrokePrim {
  kind: "stroke";
  points: Point[];
  width: number;
  fn: string;
  net?: string | null;
}

/** A filled polygon (a Gerber region). The contour may touch itself along cut-in lines. */
export interface RegionPrim {
  kind: "region";
  contour: Point[];
  fn: string;
  net?: string | null;
}

export type Prim = PadPrim | CirclePrim | StrokePrim | RegionPrim;

export interface PlotOp {
  polarity: Polarity;
  prims: Prim[];
}

export interface CopperPlot {
  /** Zone fills: dark outlines, then clear and dark steps (empty without zones). */
  pour: PlotOp[];
  tracks: PlotOp[];
  vias: PlotOp[];
  pads: PlotOp[];
}

/** Silk lines stay this far outside the solder mask openings, on top of the mask margin. */
export const SILK_TO_MASK = 0.05;
/** Board outline (profile) line width. */
export const PROFILE_WIDTH = 0.1;
/** The thermal relief gap around pads in a zone of their net, at least the clearance. */
export const MIN_THERMAL_GAP = 0.25;

export function placedRefs(board: Board): Set<string> {
  return new Set(board.parts.filter((p) => p.placed).map((p) => p.ref));
}

/** The pads that are really on the board (their part is placed). */
export function boardPads(board: Board): BoardPad[] {
  const placed = placedRefs(board);
  return board.pads.filter((p) => placed.has(p.ref));
}

/**
 * A pad grown by `g` on every side. `exact` keeps the true offset shape (a rectangle grows into a
 * rounded rectangle, for clearances); otherwise a rectangle stays a larger rectangle (mask
 * openings, as fab houses expect them).
 */
export function grownPad(pad: Pick<BoardPad, "x" | "y" | "width" | "height" | "rotation" | "shape" | "cornerRadius">, g: number, exact: boolean): Omit<PadPrim, "kind" | "fn"> {
  const width = pad.width + 2 * g;
  const height = pad.height + 2 * g;
  if (pad.shape === "circle") {
    const d = Math.max(pad.width, pad.height) + 2 * g;
    return { x: pad.x, y: pad.y, width: d, height: d, rotation: pad.rotation, shape: "circle", cornerRadius: 0 };
  }
  if (pad.shape === "oval") return { x: pad.x, y: pad.y, width, height, rotation: pad.rotation, shape: "oval", cornerRadius: 0 };
  if (pad.shape === "roundrect") {
    return { x: pad.x, y: pad.y, width, height, rotation: pad.rotation, shape: "roundrect", cornerRadius: Math.max(0, pad.cornerRadius + g) };
  }
  if (exact && g > 0) return { x: pad.x, y: pad.y, width, height, rotation: pad.rotation, shape: "roundrect", cornerRadius: g };
  return { x: pad.x, y: pad.y, width, height, rotation: pad.rotation, shape: "rect", cornerRadius: 0 };
}

const padFn = (pad: BoardPad) => (pad.drill !== undefined ? FN.componentPad : FN.smdPad);

// ---------------------------------------------------------------------------------------------
// Copper

export function plotCopper(board: Board, layer: CopperLayer, warnings: string[] = []): CopperPlot {
  const pads = boardPads(board).filter((p) => p.layers.includes(layer));
  return {
    pour: plotPour(board, layer, warnings),
    tracks: [
      {
        polarity: "dark",
        prims: board.tracks.filter((t) => t.layer === layer).map((t): StrokePrim => ({ kind: "stroke", points: t.points, width: t.width, fn: FN.conductor, net: t.net })),
      },
    ],
    vias: [
      {
        polarity: "dark",
        prims: board.vias.map((v): CirclePrim => ({ kind: "circle", x: v.x, y: v.y, diameter: v.diameter, fn: FN.viaPad, net: v.net })),
      },
    ],
    pads: [
      {
        polarity: "dark",
        prims: pads.map((p): PadPrim => ({ kind: "pad", ...grownPad(p, 0, false), shape: p.shape, cornerRadius: p.cornerRadius, fn: padFn(p), net: p.net, ref: p.ref, pin: p.number })),
      },
    ],
  };
}

/** All of a copper layer's operations in the order a Gerber file plots them. */
export function copperOps(plot: CopperPlot): PlotOp[] {
  return [...plot.pour, ...plot.tracks, ...plot.vias, ...plot.pads].filter((op) => op.prims.length);
}

/**
 * Zone fills on one layer, by polarity: each zone's outline dark; then clear outside the board
 * and a band along its edge (edge clearance); clear a gap around the zone net's own pads that sit
 * in one of its zones and draw spokes across it, kept inside the zone (thermal reliefs); last,
 * clear every other net's copper grown by the
 * clearance, holes and keepouts. Clearing after the spokes means no spoke can come closer to
 * other copper than the rules allow. One net's zones per layer: zones of a second net on the same
 * layer are left out with a warning. Islands (pour that touches nothing) are kept.
 */
export function plotPour(board: Board, layer: CopperLayer, warnings: string[] = []): PlotOp[] {
  const zones = board.zones.filter((z) => z.layer === layer && z.outline.length >= 3);
  if (!zones.length) return [];
  const net = zones[0]!.net;
  for (const z of zones) {
    if (z.net !== net) warnings.push(`zone ${z.net} on the ${layer} layer left unfilled: the ${layer} layer already pours ${net}, and one net per layer can pour`);
  }
  const mine = zones.filter((z) => z.net === net);
  const rules = board.rules;
  const c = rules.clearance;
  const pads = boardPads(board);
  if (!board.pads.some((p) => p.net === net)) warnings.push(`zone ${net} on the ${layer} layer: no pad is on net ${net}, so the pour connects nothing`);

  const ops: PlotOp[] = [];
  ops.push({ polarity: "dark", prims: mine.map((z): RegionPrim => ({ kind: "region", contour: closed(ccw(z.outline)), fn: FN.conductor, net })) });

  // Off the board, and edge clearance inside it.
  const extent = boxOf([...board.outline, ...mine.flatMap((z) => z.outline)]);
  ops.push({
    polarity: "clear",
    prims: [
      { kind: "region", contour: outsideContour(board.outline, extent, 5), fn: FN.clearance },
      { kind: "stroke", points: closed(board.outline), width: 2 * rules.edgeClearance, fn: FN.clearance },
    ],
  });

  // Thermal reliefs for the zone net's pads that sit in one of its zones, spokes kept inside it.
  const gap = Math.max(c, MIN_THERMAL_GAP);
  const own: { pad: BoardPad; zone: Point[] }[] = [];
  for (const p of pads) {
    if (p.net !== net || !p.layers.includes(layer)) continue;
    const zone = mine.find((z) => pointInPolygon([p.x, p.y], z.outline));
    if (zone) own.push({ pad: p, zone: zone.outline });
  }
  if (own.length) {
    ops.push({ polarity: "clear", prims: own.map(({ pad }): PadPrim => ({ kind: "pad", ...grownPad(pad, gap, true), fn: FN.thermal })) });
    const spokes: StrokePrim[] = [];
    for (const { pad: p, zone } of own) {
      const spoke = Math.min(rules.netWidths[net] ?? rules.trackWidth, Math.min(p.width, p.height));
      const along = (dx: number, dy: number, half: number) => {
        const reach = half + gap + spoke;
        const [ex, ey] = rotatePoint([dx * reach, dy * reach], p.rotation);
        const end: Point = [p.x + ex, p.y + ey];
        // Stop where the spoke leaves the zone, its round end inside; drop it if it then can't
        // cross the gap.
        const t = firstCrossing([p.x, p.y], end, zone);
        const length = t * reach - (t < 1 ? spoke / 2 : 0);
        if (length < half + gap) return;
        const k = length / reach;
        spokes.push({ kind: "stroke", points: [[p.x, p.y], [p.x + ex * k, p.y + ey * k]], width: spoke, fn: FN.thermal, net });
      };
      const hw = p.shape === "circle" ? Math.max(p.width, p.height) / 2 : p.width / 2;
      const hh = p.shape === "circle" ? hw : p.height / 2;
      along(1, 0, hw);
      along(-1, 0, hw);
      along(0, 1, hh);
      along(0, -1, hh);
    }
    if (spokes.length) ops.push({ polarity: "dark", prims: spokes });
  }

  // Everything that isn't the zone's net keeps the clearance.
  const clears: Prim[] = [];
  for (const p of pads) {
    if (!p.layers.length) {
      const d = (p.drill ?? p.width) + 2 * Math.max(c, rules.edgeClearance);
      clears.push({ kind: "circle", x: p.x, y: p.y, diameter: d, fn: FN.clearance });
      continue;
    }
    if (!p.layers.includes(layer) || p.net === net) continue;
    clears.push({ kind: "pad", ...grownPad(p, c, true), fn: FN.clearance });
  }
  for (const t of board.tracks) {
    if (t.layer === layer && t.net !== net) clears.push({ kind: "stroke", points: t.points, width: t.width + 2 * c, fn: FN.clearance });
  }
  for (const v of board.vias) {
    if (v.net !== net) clears.push({ kind: "circle", x: v.x, y: v.y, diameter: v.diameter + 2 * c, fn: FN.clearance });
  }
  for (const k of board.keepouts) {
    if ((k.layer === "both" || k.layer === layer) && k.polygon.length >= 3) clears.push({ kind: "region", contour: closed(ccw(k.polygon)), fn: FN.clearance });
  }
  if (clears.length) ops.push({ polarity: "clear", prims: clears });
  return ops;
}

/**
 * One contour covering a box around `extent` except the inside of `outline`: the box, a cut-in
 * from its left side to the outline's leftmost corner (nothing of the outline lies left of it, so
 * the cut crosses nothing), the outline the other way round, and back out.
 */
export function outsideContour(outline: Point[], extent: { minX: number; minY: number; maxX: number; maxY: number }, margin: number): Point[] {
  const poly = ccw(outline);
  let start = 0;
  for (let i = 1; i < poly.length; i++) if (poly[i]![0] < poly[start]![0] || (poly[i]![0] === poly[start]![0] && poly[i]![1] < poly[start]![1])) start = i;
  const p0 = poly[start]!;
  const L = Math.min(extent.minX, p0[0]) - margin;
  const B = extent.minY - margin;
  const R = extent.maxX + margin;
  const T = extent.maxY + margin;
  const inner: Point[] = [p0];
  for (let k = 1; k < poly.length; k++) inner.push(poly[(start - k + poly.length) % poly.length]!);
  inner.push(p0);
  return [[L, p0[1]], [L, B], [R, B], [R, T], [L, T], [L, p0[1]], ...inner, [L, p0[1]]];
}

/** Where segment a→b first crosses a polygon's edge, as t in 0…1 (1 when it never does). */
function firstCrossing(a: Point, b: Point, poly: Point[]): number {
  let best = 1;
  const rx = b[0] - a[0];
  const ry = b[1] - a[1];
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    const sx = q[0] - p[0];
    const sy = q[1] - p[1];
    const den = rx * sy - ry * sx;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((p[0] - a[0]) * sy - (p[1] - a[1]) * sx) / den;
    const u = ((p[0] - a[0]) * ry - (p[1] - a[1]) * rx) / den;
    if (t > 1e-9 && t < best && u >= 0 && u <= 1) best = t;
  }
  return best;
}

function ccw(points: Point[]): Point[] {
  const open = points.length > 1 && samePoint(points[0]!, points[points.length - 1]!) ? points.slice(0, -1) : points.slice();
  return signedArea(open) < 0 ? open.reverse() : open;
}

function closed(points: Point[]): Point[] {
  if (points.length && !samePoint(points[0]!, points[points.length - 1]!)) return [...points, points[0]!];
  return points.slice();
}

function samePoint(a: Point, b: Point): boolean {
  return Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
}

// ---------------------------------------------------------------------------------------------
// Solder mask, paste, outline

/** Mask openings: pads grown by the mask margin, non-plated holes; vias stay tented (covered). */
export function plotMask(board: Board, side: Side): PlotOp[] {
  const m = board.rules.maskMargin;
  const prims: Prim[] = [];
  for (const p of boardPads(board)) {
    if (!p.layers.length) {
      prims.push({ kind: "circle", x: p.x, y: p.y, diameter: (p.drill ?? p.width) + 2 * m, fn: FN.componentPad });
      continue;
    }
    if (p.layers.includes(side)) prims.push({ kind: "pad", ...grownPad(p, m, false), fn: padFn(p), ref: p.ref, pin: p.number });
  }
  return [{ polarity: "dark", prims }];
}

/** Paste (the stencil): surface-mount pads at their own size, on parts that get populated. */
export function plotPaste(board: Board, netlist: Netlist, side: Side): PlotOp[] {
  const dnp = new Set(netlist.parts.filter((p) => p.dnp).map((p) => p.ref));
  const prims: Prim[] = boardPads(board)
    .filter((p) => p.drill === undefined && p.layers.includes(side) && !dnp.has(p.ref))
    .map((p): PadPrim => ({ kind: "pad", ...grownPad(p, 0, false), fn: FN.smdPad, ref: p.ref, pin: p.number }));
  return [{ polarity: "dark", prims }];
}

/** The board's edge, the profile fab houses cut along. */
export function plotOutline(board: Board): PlotOp[] {
  return [{ polarity: "dark", prims: [{ kind: "stroke", points: closed(board.outline), width: PROFILE_WIDTH, fn: FN.profile }] }];
}

// ---------------------------------------------------------------------------------------------
// Silkscreen, clipped away from the solder mask openings

interface Clip {
  shape: Shape;
  /** Distance kept from the shape's core, before the stroke's own half width. */
  keep: number;
}

/** Lines, circles and text strokes of one side's silkscreen, with every piece over a pad cut out. */
export function plotSilk(board: Board, side: Side): PlotOp[] {
  const placed = placedRefs(board);
  const m = board.rules.maskMargin;
  const clips: Clip[] = [];
  for (const p of boardPads(board)) {
    if (!p.layers.length) {
      const shape = makeShape([[p.x, p.y]], (p.drill ?? p.width) / 2);
      clips.push({ shape, keep: shape.radius + m + SILK_TO_MASK });
    } else if (p.layers.includes(side)) {
      const shape = padShape(p);
      clips.push({ shape, keep: shape.radius + m + SILK_TO_MASK });
    }
  }
  const prims: Prim[] = [];
  const addStroke = (points: Point[], width: number) => {
    for (const piece of clipPolyline(points, width, clips)) prims.push({ kind: "stroke", points: piece, width, fn: FN.legend });
  };
  for (const s of board.silk) {
    if (s.layer !== side) continue;
    if (s.ref && !placed.has(s.ref)) continue;
    const item = s.item;
    if (item.kind === "line") {
      addStroke(item.closed ? closed(item.points) : item.points, item.width);
    } else if (item.kind === "circle") {
      if (item.fill) {
        const r = item.radius + item.width / 2;
        const clear = clips.every((cl) => pointShapeDistance(item.center, cl.shape) + cl.shape.radius >= cl.keep + r);
        if (clear) prims.push({ kind: "circle", x: item.center[0], y: item.center[1], diameter: 2 * r, fn: FN.legend });
      } else {
        const segments = Math.max(24, Math.ceil((2 * Math.PI * item.radius) / 0.1));
        addStroke(closed(circlePolygon(item.center[0], item.center[1], item.radius, segments)), item.width);
      }
    } else {
      for (const stroke of textStrokes(item.text, item.at, item.size, item.rotation, side === "bottom")) addStroke(stroke, item.width);
    }
  }
  return [{ polarity: "dark", prims }];
}

/** Splits a polyline into the pieces that keep clear of every clip shape. */
export function clipPolyline(points: Point[], width: number, clips: Clip[]): Point[][] {
  const half = width / 2;
  const out: Point[][] = [];
  let current: Point[] | null = null;
  const flush = () => {
    if (current && current.length) out.push(current);
    current = null;
  };
  if (points.length === 1) {
    const p = points[0]!;
    if (clips.every((cl) => coreDistance(p, cl.shape) >= cl.keep + half)) out.push([p]);
    return out;
  }
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const kept = keptIntervals(a, b, half, clips);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (const [t0, t1] of kept) {
      const p0 = lerp(a, b, t0);
      const p1 = lerp(a, b, t1);
      if (len > 0 && (t1 - t0) * len < 1e-3 && !(t0 === 0 && t1 === 1)) continue;
      if (current && t0 === 0) current.push(p1);
      else {
        flush();
        current = t0 === t1 ? [p0] : [p0, p1];
      }
      if (t1 !== 1) flush();
    }
    if (!kept.length || kept[kept.length - 1]![1] !== 1) flush();
  }
  flush();
  return out;
}

function lerp(a: Point, b: Point, t: number): Point {
  if (t === 0) return a;
  if (t === 1) return b;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

function coreDistance(p: Point, s: Shape): number {
  return pointShapeDistance(p, s) + s.radius;
}

/**
 * The parts of segment a→b (as t in 0…1) at least `keep + half` from every clip's core. The
 * distance from a point moving along a line to a convex core is convex in t, so the part too close
 * to one clip is a single interval: find the closest t by golden-section search, then each edge of
 * the interval by bisection.
 */
function keptIntervals(a: Point, b: Point, half: number, clips: Clip[]): [number, number][] {
  const cuts: [number, number][] = [];
  const minX = Math.min(a[0], b[0]);
  const maxX = Math.max(a[0], b[0]);
  const minY = Math.min(a[1], b[1]);
  const maxY = Math.max(a[1], b[1]);
  for (const cl of clips) {
    const need = cl.keep + half;
    const reach = need - cl.shape.radius;
    const box = cl.shape.box;
    if (minX > box.maxX + reach || maxX < box.minX - reach || minY > box.maxY + reach || maxY < box.minY - reach) continue;
    const f = (t: number) => coreDistance(lerp(a, b, t), cl.shape);
    let lo = 0;
    let hi = 1;
    const g = (Math.sqrt(5) - 1) / 2;
    let x1 = hi - g * (hi - lo);
    let x2 = lo + g * (hi - lo);
    let f1 = f(x1);
    let f2 = f(x2);
    for (let k = 0; k < 48; k++) {
      if (f1 <= f2) {
        hi = x2;
        x2 = x1;
        f2 = f1;
        x1 = hi - g * (hi - lo);
        f1 = f(x1);
      } else {
        lo = x1;
        x1 = x2;
        f1 = f2;
        x2 = lo + g * (hi - lo);
        f2 = f(x2);
      }
    }
    let tMin = (lo + hi) / 2;
    let fMin = f(tMin);
    for (const t of [0, 1]) {
      const v = f(t);
      if (v < fMin) {
        fMin = v;
        tMin = t;
      }
    }
    if (fMin >= need) continue;
    const edge = (inside: number, outside: number) => {
      if (f(outside) < need) return outside;
      let i = inside;
      let o = outside;
      for (let k = 0; k < 44; k++) {
        const mid = (i + o) / 2;
        if (f(mid) < need) i = mid;
        else o = mid;
      }
      return o;
    };
    cuts.push([edge(tMin, 0), edge(tMin, 1)]);
  }
  if (!cuts.length) return [[0, 1]];
  cuts.sort((x, y) => x[0] - y[0]);
  const kept: [number, number][] = [];
  let t = 0;
  for (const [c0, c1] of cuts) {
    if (c0 > t) kept.push([t, c0]);
    t = Math.max(t, c1);
  }
  if (t < 1) kept.push([t, 1]);
  return kept;
}
