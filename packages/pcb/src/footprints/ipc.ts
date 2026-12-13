/*
 * Land patterns from the IPC-7351 equations (the public form of them):
 *
 *   Z (outer extent of the pads) = Lmin + 2·Jt + √(CL² + F² + P²)
 *   G (inner gap between them)    = Smax − 2·Jh − √(CS² + F² + P²)
 *   X (pad width)                 = Wmin + 2·Js + √(CW² + F² + P²)
 *
 * L is the span over the terminations, S the span between them, W the termination's width, each
 * with its tolerance C (max − min; S's tolerance as the root sum of squares of L's and both
 * terminations'). J are the solder fillet goals at the toe, heel and side for the density level,
 * F the board's fabrication tolerance and P the placement accuracy. Results are rounded to 0.05mm,
 * as the standard rounds land dimensions. Our own code: no land pattern is copied from a library.
 */

export const FAB_TOLERANCE = 0.05;
export const PLACEMENT_TOLERANCE = 0.025;

export type Range = [min: number, max: number];

export interface LeadDims {
  /** Span over the terminations, end to end (L). */
  span: Range;
  /** One termination's length along the span (T). */
  termination: Range;
  /** Termination width (W). */
  width: Range;
}

export interface FilletGoals {
  toe: number;
  heel: number;
  side: number;
}

/** Nominal (density level B) fillet goals by lead style. */
export const FILLETS = {
  chip: { toe: 0.35, heel: 0, side: 0 },
  smallChip: { toe: 0.15, heel: 0, side: 0 },
  gullWing: { toe: 0.35, heel: 0.35, side: 0.03 },
  noLead: { toe: 0.3, heel: 0, side: -0.04 },
} satisfies Record<string, FilletGoals>;

const rss = (...v: number[]) => Math.sqrt(v.reduce((s, x) => s + x * x, 0));
export const roundTo = (value: number, step = 0.05) => Math.round(value / step) * step;

export interface LandPattern {
  /** Pad length along the span. */
  padLength: number;
  /** Pad width across it. */
  padWidth: number;
  /** Distance from the part's center to each pad's center along the span. */
  padCenter: number;
  /** Outer extent (Z) and inner gap (G) after rounding. */
  z: number;
  g: number;
}

export function landPattern(dims: LeadDims, goals: FilletGoals, opts: { minGap?: number; maxWidth?: number } = {}): LandPattern {
  const [lMin, lMax] = dims.span;
  const [tMin, tMax] = dims.termination;
  const [wMin, wMax] = dims.width;
  const cl = lMax - lMin;
  const ct = tMax - tMin;
  const cw = wMax - wMin;
  const sNom = (lMin + lMax) / 2 - (tMin + tMax);
  const cs = rss(cl, ct, ct);
  const sMax = sNom + cs / 2;
  const z = lMin + 2 * goals.toe + rss(cl, FAB_TOLERANCE, PLACEMENT_TOLERANCE);
  let g = sMax - 2 * goals.heel - rss(cs, FAB_TOLERANCE, PLACEMENT_TOLERANCE);
  if (opts.minGap !== undefined) g = Math.max(g, opts.minGap);
  let x = wMin + 2 * goals.side + rss(cw, FAB_TOLERANCE, PLACEMENT_TOLERANCE);
  if (opts.maxWidth !== undefined) x = Math.min(x, opts.maxWidth);
  const zr = roundTo(z);
  const gr = roundTo(g);
  return {
    padLength: roundTo((zr - gr) / 2),
    padWidth: roundTo(x),
    padCenter: roundTo((zr + gr) / 4, 0.025),
    z: zr,
    g: gr,
  };
}

/** Courtyard excess around the part for level B. */
export const COURTYARD_EXCESS = 0.25;
export const COURTYARD_EXCESS_THT = 0.5;
/** Rounded-rectangle corners: 25% of the pad's smaller side, at most 0.25mm. */
export const CORNER_RATIO = 0.25;
