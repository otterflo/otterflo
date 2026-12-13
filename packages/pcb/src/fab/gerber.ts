import { normalizeAngle, rotatePoint } from "../geometry.js";
import type { Point } from "../types.js";
import type { PadPrim, PlotOp, Prim } from "./plot.js";

/*
 * Gerber RS-274X with X2 attributes, written from the public Gerber Layer Format Specification:
 * millimeters, coordinates as integers in 4.6 format (a micrometer is 1000 units), absolute,
 * leading zeros left out. Pads are flashes: standard circle, rectangle and obround apertures when
 * they sit at a right angle, and three aperture macros of our own for other angles and rounded
 * rectangles (built from corner points, so no reader has to rotate a primitive). Strokes are
 * linear draws with a circle aperture, regions are G36/G37 contours, and polarity changes with
 * %LPD%/%LPC%. Copper objects carry .N (net), .P (pad) and .C (component) attributes.
 */

export interface GerberLayer {
  /** X2 file function, such as "Copper,L1,Top" or "Soldermask,Bot". */
  fileFunction: string;
  /** "Negative" for solder mask (the image is the openings). */
  polarity?: "Positive" | "Negative";
  /** A short human line for the G04 comment. */
  title: string;
  ops: PlotOp[];
  /** Write object attributes (nets, pads): copper layers. */
  objectAttributes?: boolean;
}

const MACROS: Record<string, string> = {
  OFRoundRect: [
    "%AMOFRoundRect*",
    "0 Rounded rectangle, corner diameter then four corner centers*",
    "1,1,$1,$2,$3*",
    "1,1,$1,$4,$5*",
    "1,1,$1,$6,$7*",
    "1,1,$1,$8,$9*",
    "4,1,4,$2,$3,$4,$5,$6,$7,$8,$9,$2,$3,0*",
    "20,1,$1,$2,$3,$4,$5,0*",
    "20,1,$1,$4,$5,$6,$7,0*",
    "20,1,$1,$6,$7,$8,$9,0*",
    "20,1,$1,$8,$9,$2,$3,0*%",
  ].join("\n"),
  OFRect: ["%AMOFRect*", "0 Rectangle at any angle, four corners*", "4,1,4,$1,$2,$3,$4,$5,$6,$7,$8,$1,$2,0*%"].join("\n"),
  OFOval: ["%AMOFOval*", "0 Oval at any angle, diameter then both ends*", "1,1,$1,$2,$3*", "1,1,$1,$4,$5*", "20,1,$1,$2,$3,$4,$5,0*%"].join("\n"),
};

/** A decimal for aperture and macro parameters: up to six places, no trailing zeros. */
export function num(v: number): string {
  const r = Math.round(v * 1e6) / 1e6;
  if (Object.is(r, -0) || r === 0) return "0";
  return r.toFixed(6).replace(/\.?0+$/, "");
}

/** A coordinate in 4.6 format: an integer of millionths of a millimeter. */
export function coord(v: number): string {
  const n = Math.round(v * 1e6);
  return n === 0 ? "0" : String(n);
}

/**
 * An attribute field: the spec reserves `,`, `*` and `%` (and the escape `\` itself), so anything
 * outside a safe set is written as `\uXXXX`.
 */
export function attrValue(text: string): string {
  let out = "";
  for (const ch of text) {
    if (/[A-Za-z0-9 _.+\-/()$~#:!?=<>@[\]{}|^]/.test(ch)) out += ch;
    else {
      for (const unit of ch.split("").map((c) => c.charCodeAt(0))) out += `\\u${unit.toString(16).toUpperCase().padStart(4, "0")}`;
    }
  }
  return out;
}

interface Aperture {
  /** The template after the D code: "C,0.25", "OFRoundRect,0.2X…". */
  template: string;
  macro?: string;
}

const rel = (p: Point): string => `${num(p[0])}X${num(p[1])}`;

/** The aperture that flashes a pad at its center. */
export function padAperture(p: Pick<PadPrim, "width" | "height" | "rotation" | "shape" | "cornerRadius">): Aperture {
  const w = p.width;
  const h = p.height;
  const rot = normalizeAngle(p.rotation);
  const quarter = Math.round(rot / 90);
  const right = Math.abs(rot - quarter * 90) < 1e-6;
  const swap = right && quarter % 2 === 1;
  const [aw, ah] = swap ? [h, w] : [w, h];

  const rect = (): Aperture => {
    if (right) return { template: `R,${num(aw)}X${num(ah)}` };
    const corners: Point[] = [
      [-w / 2, -h / 2],
      [w / 2, -h / 2],
      [w / 2, h / 2],
      [-w / 2, h / 2],
    ].map((c) => rotatePoint(c as Point, rot));
    return { template: `OFRect,${corners.map(rel).join("X")}`, macro: "OFRect" };
  };
  const oval = (): Aperture => {
    if (Math.abs(w - h) < 1e-9) return { template: `C,${num(w)}` };
    if (right) return { template: `O,${num(aw)}X${num(ah)}` };
    const d = Math.min(w, h);
    const half = (Math.max(w, h) - d) / 2;
    const end = rotatePoint(w >= h ? [half, 0] : [0, half], rot);
    return { template: `OFOval,${num(d)}X${rel([-end[0], -end[1]])}X${rel(end)}`, macro: "OFOval" };
  };

  if (p.shape === "circle") return { template: `C,${num(Math.max(w, h))}` };
  if (p.shape === "rect") return rect();
  if (p.shape === "oval") return oval();
  const r = Math.min(p.cornerRadius, w / 2, h / 2);
  if (r < 1e-6) return rect();
  if (r >= Math.min(w, h) / 2 - 1e-6) return oval();
  const ix = w / 2 - r;
  const iy = h / 2 - r;
  const corners: Point[] = [
    [-ix, -iy],
    [ix, -iy],
    [ix, iy],
    [-ix, iy],
  ].map((c) => rotatePoint(c as Point, rot));
  return { template: `OFRoundRect,${num(2 * r)}X${corners.map(rel).join("X")}`, macro: "OFRoundRect" };
}

function dedupe(points: Point[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || coord(last[0]) !== coord(p[0]) || coord(last[1]) !== coord(p[1])) out.push(p);
  }
  return out;
}

const xy = (p: Point) => `X${coord(p[0])}Y${coord(p[1])}`;

export function writeGerber(layer: GerberLayer): string {
  // First pass: every aperture, with its function, gets a D code (10 and up).
  const apertures = new Map<string, { code: number; fn: string; ap: Aperture }>();
  const apertureOf = (prim: Prim): string | null => {
    let ap: Aperture;
    if (prim.kind === "pad") ap = padAperture(prim);
    else if (prim.kind === "circle") ap = { template: `C,${num(prim.diameter)}` };
    else if (prim.kind === "stroke") ap = { template: `C,${num(prim.width)}` };
    else return null;
    const key = `${prim.fn}|${ap.template}`;
    if (!apertures.has(key)) apertures.set(key, { code: 10 + apertures.size, fn: prim.fn, ap });
    return key;
  };
  for (const op of layer.ops) for (const prim of op.prims) apertureOf(prim);

  const lines: string[] = [];
  lines.push(`G04 Otterflo PCB: ${layer.title.replace(/[*%]/g, "")}*`);
  lines.push("%TF.GenerationSoftware,Otterflo,otterflo-pcb*%");
  lines.push("%TF.SameCoordinates,Original*%");
  lines.push(`%TF.FileFunction,${layer.fileFunction}*%`);
  lines.push(`%TF.FilePolarity,${layer.polarity ?? "Positive"}*%`);
  lines.push("%TF.Part,Single*%");
  lines.push("%FSLAX46Y46*%");
  lines.push("%MOMM*%");
  lines.push("%LPD*%");
  lines.push("G01*");
  const used = new Set([...apertures.values()].map((a) => a.ap.macro).filter((m): m is string => !!m));
  for (const name of Object.keys(MACROS)) if (used.has(name)) lines.push(MACROS[name]!);
  let currentFn: string | null = null;
  for (const { code, fn, ap } of apertures.values()) {
    if (fn !== currentFn) {
      lines.push(`%TA.AperFunction,${fn}*%`);
      currentFn = fn;
    }
    lines.push(`%ADD${code}${ap.template}*%`);
  }
  if (apertures.size) lines.push("%TD*%");
  currentFn = null;

  // Object attributes, written only when they change.
  const objectAttrs = { N: undefined as string | undefined, P: undefined as string | undefined, C: undefined as string | undefined };
  const setAttrs = (want: { N?: string; P?: string; C?: string }) => {
    if (!layer.objectAttributes) return;
    for (const k of ["N", "P", "C"] as const) {
      if (objectAttrs[k] === want[k]) continue;
      lines.push(want[k] === undefined ? `%TD.${k}*%` : `%TO.${k},${want[k]}*%`);
      objectAttrs[k] = want[k];
    }
  };
  const netAttr = (net: string | null | undefined, dark: boolean) => (dark && net ? attrValue(net) : undefined);

  let polarity: "dark" | "clear" = "dark";
  let aperture = -1;
  const select = (prim: Prim) => {
    const key = apertureOf(prim)!;
    const code = apertures.get(key)!.code;
    if (code !== aperture) {
      lines.push(`D${code}*`);
      aperture = code;
    }
  };

  for (const op of layer.ops) {
    if (!op.prims.length) continue;
    if (op.polarity !== polarity) {
      lines.push(op.polarity === "dark" ? "%LPD*%" : "%LPC*%");
      polarity = op.polarity;
    }
    const dark = op.polarity === "dark";
    for (const prim of op.prims) {
      if (prim.kind === "pad") {
        setAttrs({ N: netAttr(prim.net, dark), P: dark && prim.ref && prim.pin ? `${attrValue(prim.ref)},${attrValue(prim.pin)}` : undefined, C: dark && prim.ref ? attrValue(prim.ref) : undefined });
        select(prim);
        lines.push(`${xy([prim.x, prim.y])}D03*`);
      } else if (prim.kind === "circle") {
        setAttrs({ N: netAttr(prim.net, dark) });
        select(prim);
        lines.push(`${xy([prim.x, prim.y])}D03*`);
      } else if (prim.kind === "stroke") {
        const pts = dedupe(prim.points);
        if (!pts.length) continue;
        setAttrs({ N: netAttr(prim.net, dark) });
        select(prim);
        if (pts.length === 1) {
          lines.push(`${xy(pts[0]!)}D03*`);
          continue;
        }
        lines.push(`${xy(pts[0]!)}D02*`);
        for (let i = 1; i < pts.length; i++) lines.push(`${xy(pts[i]!)}D01*`);
      } else {
        const pts = dedupe(prim.contour);
        if (pts.length > 1 && coord(pts[0]![0]) === coord(pts[pts.length - 1]![0]) && coord(pts[0]![1]) === coord(pts[pts.length - 1]![1])) pts.pop();
        if (pts.length < 3) continue;
        setAttrs({ N: netAttr(prim.net, dark) });
        if (prim.fn !== currentFn) {
          lines.push(`%TA.AperFunction,${prim.fn}*%`);
          currentFn = prim.fn;
        }
        lines.push("G36*");
        lines.push(`${xy(pts[0]!)}D02*`);
        for (let i = 1; i < pts.length; i++) lines.push(`${xy(pts[i]!)}D01*`);
        lines.push(`${xy(pts[0]!)}D01*`);
        lines.push("G37*");
      }
    }
  }
  if (polarity !== "dark") lines.push("%LPD*%");
  if (currentFn !== null || Object.values(objectAttrs).some((v) => v !== undefined)) lines.push("%TD*%");
  lines.push("M02*");
  return lines.join("\n") + "\n";
}
