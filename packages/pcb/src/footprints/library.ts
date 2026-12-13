import type { FootprintDef, PadDef, Point, SilkItem } from "../types.js";
import { CORNER_RATIO, COURTYARD_EXCESS, COURTYARD_EXCESS_THT, FILLETS, landPattern, roundTo, type LeadDims } from "./ipc.js";

/*
 * Our footprint library, generated from parameters. Names follow the package (R_0805, SOIC-8,
 * QFN-32, PinHeader_1x04_2.54). Pin 1 sits at the top left and pins count counterclockwise seen
 * from the top, as the packages number them. Footprint frame: millimeters, +y up, centered on the
 * part.
 */

const SILK = 0.15;
const r2 = (v: number) => Math.round(v * 1000) / 1000;

type Rect = { minX: number; minY: number; maxX: number; maxY: number };

function extentOf(pads: PadDef[], body: Rect): Rect {
  let minX = body.minX;
  let minY = body.minY;
  let maxX = body.maxX;
  let maxY = body.maxY;
  for (const p of pads) {
    minX = Math.min(minX, p.x - p.width / 2);
    maxX = Math.max(maxX, p.x + p.width / 2);
    minY = Math.min(minY, p.y - p.height / 2);
    maxY = Math.max(maxY, p.y + p.height / 2);
  }
  return { minX, minY, maxX, maxY };
}

function courtyardOf(pads: PadDef[], body: Rect, excess: number): Rect {
  const e = extentOf(pads, body);
  // Courtyards sit on a 0.05mm grid, as IPC rounds them.
  return {
    minX: r2(roundTo(e.minX - excess, 0.05)),
    minY: r2(roundTo(e.minY - excess, 0.05)),
    maxX: r2(roundTo(e.maxX + excess, 0.05)),
    maxY: r2(roundTo(e.maxY + excess, 0.05)),
  };
}

const line = (...points: Point[]): SilkItem => ({ kind: "line", points, width: SILK });
const dot = (x: number, y: number, r = 0.12): SilkItem => ({ kind: "circle", center: [x, y], radius: r, width: 0, fill: true });

function smdPad(number: string | number, x: number, y: number, width: number, height: number): PadDef {
  return { number: String(number), x: r2(x), y: r2(y), width: r2(width), height: r2(height), shape: "roundrect", cornerRatio: CORNER_RATIO };
}

// ---------------------------------------------------------------------------------------------
// Two-terminal chips: resistors, capacitors, LEDs, diodes

/** EIA sizes: length, width and termination, each min and max (mm). */
const CHIP_SIZES: Record<string, { metric: string; l: [number, number]; w: [number, number]; t: [number, number] }> = {
  "0402": { metric: "1005", l: [0.95, 1.05], w: [0.45, 0.55], t: [0.15, 0.35] },
  "0603": { metric: "1608", l: [1.45, 1.75], w: [0.65, 0.95], t: [0.2, 0.5] },
  "0805": { metric: "2012", l: [1.8, 2.2], w: [1.05, 1.45], t: [0.25, 0.75] },
  "1206": { metric: "3216", l: [3.0, 3.4], w: [1.4, 1.8], t: [0.25, 0.75] },
};

const CHIP_KINDS: Record<string, { label: string; polarity: boolean; pinNames?: Record<string, string> }> = {
  R: { label: "Resistor", polarity: false },
  C: { label: "Capacitor", polarity: false },
  L: { label: "Inductor", polarity: false },
  LED: { label: "LED", polarity: true, pinNames: { "1": "K", "2": "A" } },
  D: { label: "Diode", polarity: true, pinNames: { "1": "K", "2": "A" } },
};

function chip(kind: string, size: string): FootprintDef {
  const s = CHIP_SIZES[size]!;
  const k = CHIP_KINDS[kind]!;
  const dims: LeadDims = { span: s.l, termination: s.t, width: s.w };
  const lp = landPattern(dims, size === "0402" ? FILLETS.smallChip : FILLETS.chip);
  const pads = [smdPad(1, -lp.padCenter, 0, lp.padLength, lp.padWidth), smdPad(2, lp.padCenter, 0, lp.padLength, lp.padWidth)];
  const bl = (s.l[0] + s.l[1]) / 4;
  const bw = (s.w[0] + s.w[1]) / 4;
  const body = { minX: -bl, minY: -bw, maxX: bl, maxY: bw };
  const courtyard = courtyardOf(pads, body, COURTYARD_EXCESS);
  const silk: SilkItem[] = [];
  const yLine = r2(Math.max(lp.padWidth / 2, bw) + 0.15 + SILK / 2);
  const gapHalf = lp.padCenter - lp.padLength / 2;
  if (k.polarity) {
    // An open frame on the cathode side (pin 1, left).
    const xl = r2(-(lp.padCenter + lp.padLength / 2) - 0.25);
    const xr = r2(lp.padCenter + lp.padLength / 2);
    silk.push(line([xr, yLine], [xl, yLine], [xl, -yLine], [xr, -yLine]));
    courtyard.minX = Math.min(courtyard.minX, r2(xl - SILK));
  } else if (gapHalf - 0.15 > 0.12) {
    const x = r2(gapHalf - 0.15);
    silk.push(line([-x, yLine], [x, yLine]), line([-x, -yLine], [x, -yLine]));
  }
  return {
    name: `${kind}_${size}`,
    family: "chip",
    description: `${k.label}, ${size} (${s.metric} metric)`,
    pads,
    pinNames: k.pinNames,
    courtyard,
    body,
    silk,
    refAt: [0, r2(courtyard.maxY + 0.7)],
    throughHole: false,
  };
}

// ---------------------------------------------------------------------------------------------
// Gull-wing packages: SOT-23, SOIC, TSSOP

interface GullWing {
  span: [number, number];
  termination: [number, number];
  width: [number, number];
  pitch: number;
  body: { width: number; length: number };
}

const SOT23: GullWing = { span: [2.2, 2.6], termination: [0.3, 0.55], width: [0.3, 0.5], pitch: 0.95, body: { width: 1.3, length: 2.9 } };
const SOT23_6: GullWing = { span: [2.6, 3.0], termination: [0.3, 0.55], width: [0.3, 0.5], pitch: 0.95, body: { width: 1.6, length: 2.9 } };
const SOIC: Omit<GullWing, "body"> = { span: [5.8, 6.2], termination: [0.4, 1.27], width: [0.31, 0.51], pitch: 1.27 };
const TSSOP: Omit<GullWing, "body"> = { span: [6.2, 6.6], termination: [0.45, 0.75], width: [0.19, 0.3], pitch: 0.65 };

const SOIC_LENGTH: Record<number, number> = { 8: 4.9, 14: 8.65, 16: 9.9 };
const TSSOP_LENGTH: Record<number, number> = { 14: 5.0, 16: 5.0, 20: 6.5 };

/**
 * Pads for a two-row package: `left` pins down the left side from the top, then `right` pins up
 * the right side. `slotsPerSide` is the number of pin positions on a side (SOT-23-5 has 3 with
 * one empty on the right).
 */
function dualRow(pkg: GullWing, leftSlots: number[], rightSlots: number[], slotsPerSide: number, minGap?: number) {
  const lp = landPattern({ span: pkg.span, termination: pkg.termination, width: pkg.width }, FILLETS.gullWing, {
    minGap,
    maxWidth: pkg.pitch - 0.2,
  });
  const pads: PadDef[] = [];
  const top = ((slotsPerSide - 1) / 2) * pkg.pitch;
  leftSlots.forEach((number, i) => {
    if (number > 0) pads.push(smdPad(number, -lp.padCenter, top - i * pkg.pitch, lp.padLength, lp.padWidth));
  });
  rightSlots.forEach((number, i) => {
    if (number > 0) pads.push(smdPad(number, lp.padCenter, -top + i * pkg.pitch, lp.padLength, lp.padWidth));
  });
  return { pads, lp, top };
}

function icSilk(bodyW: number, bodyL: number, lp: { padCenter: number; padLength: number; padWidth: number }, pin1: Point): { silk: SilkItem[]; extra: Rect } {
  const hw = bodyW / 2;
  const hl = bodyL / 2;
  const y = r2(hl + SILK / 2 + 0.05);
  const silk: SilkItem[] = [line([-hw, y], [hw, y]), line([-hw, -y], [hw, -y])];
  const dx = r2(-(lp.padCenter + lp.padLength / 2) - 0.35);
  silk.push(dot(dx, pin1[1]));
  return { silk, extra: { minX: dx - 0.12, minY: -y, maxX: hw, maxY: y } };
}

function gullWing(name: string, description: string, pkg: GullWing, left: number[], right: number[], slots: number): FootprintDef {
  const { pads, lp } = dualRow(pkg, left, right, slots);
  const body = { minX: -pkg.body.width / 2, minY: -pkg.body.length / 2, maxX: pkg.body.width / 2, maxY: pkg.body.length / 2 };
  const pin1 = pads.find((p) => p.number === "1")!;
  const { silk } = icSilk(pkg.body.width, pkg.body.length, lp, [pin1.x, pin1.y]);
  const courtyard = courtyardOf(pads, body, COURTYARD_EXCESS);
  return { name, family: "gull-wing", description, pads, courtyard, body, silk, refAt: [0, r2(courtyard.maxY + 0.7)], throughHole: false };
}

function sot23(variant: "5" | "6"): FootprintDef {
  if (variant === "5") return gullWing("SOT-23-5", "SOT-23-5, 0.95mm pitch", SOT23_6, [1, 2, 3], [4, 0, 5], 3);
  return gullWing("SOT-23-6", "SOT-23-6, 0.95mm pitch", SOT23_6, [1, 2, 3], [4, 5, 6], 3);
}

function soic(pins: number, family: "SOIC" | "TSSOP"): FootprintDef {
  const base = family === "SOIC" ? SOIC : TSSOP;
  const half = pins / 2;
  const length = (family === "SOIC" ? SOIC_LENGTH : TSSOP_LENGTH)[pins]!;
  const width = family === "SOIC" ? 3.9 : 4.4;
  const left = Array.from({ length: half }, (_, i) => i + 1);
  const right = Array.from({ length: half }, (_, i) => half + i + 1);
  return gullWing(`${family}-${pins}`, `${family}, ${pins} pins, ${base.pitch}mm pitch, ${width}mm body`, { ...base, body: { width, length } }, left, right, half);
}

// ---------------------------------------------------------------------------------------------
// QFN: no leads, pins on four sides and an exposed pad

const QFN_SIZES: Record<number, { body: number; ep: number; pitch: number }> = {
  16: { body: 3, ep: 1.7, pitch: 0.5 },
  20: { body: 4, ep: 2.6, pitch: 0.5 },
  24: { body: 4, ep: 2.6, pitch: 0.5 },
  32: { body: 5, ep: 3.45, pitch: 0.5 },
};

function qfn(pins: number): FootprintDef {
  const s = QFN_SIZES[pins]!;
  const perSide = pins / 4;
  const lp = landPattern(
    { span: [s.body - 0.1, s.body + 0.1], termination: [0.3, 0.5], width: [0.18, 0.3] },
    FILLETS.noLead,
    { minGap: s.ep + 0.5, maxWidth: s.pitch - 0.22 },
  );
  const pads: PadDef[] = [];
  const top = ((perSide - 1) / 2) * s.pitch;
  let n = 1;
  // Left side, top to bottom; bottom, left to right; right, bottom to top; top, right to left.
  for (let i = 0; i < perSide; i++) pads.push(smdPad(n++, -lp.padCenter, top - i * s.pitch, lp.padLength, lp.padWidth));
  for (let i = 0; i < perSide; i++) pads.push(smdPad(n++, -top + i * s.pitch, -lp.padCenter, lp.padWidth, lp.padLength));
  for (let i = 0; i < perSide; i++) pads.push(smdPad(n++, lp.padCenter, -top + i * s.pitch, lp.padLength, lp.padWidth));
  for (let i = 0; i < perSide; i++) pads.push(smdPad(n++, top - i * s.pitch, lp.padCenter, lp.padWidth, lp.padLength));
  const ep = smdPad(n, 0, 0, s.ep, s.ep);
  ep.cornerRatio = 0.05;
  pads.push(ep);
  const h = s.body / 2;
  const body = { minX: -h, minY: -h, maxX: h, maxY: h };
  // Corner marks outside the pads, and the pin 1 dot.
  const c = r2(h + 0.1);
  const inner = r2(top + lp.padWidth / 2 + 0.25);
  const silk: SilkItem[] = [];
  for (const [sx, sy] of [
    [1, 1],
    [1, -1],
    [-1, -1],
  ] as const) {
    if (c - inner > 0.1) silk.push(line([sx * inner, sy * c], [sx * c, sy * c], [sx * c, sy * inner]));
  }
  const outer = lp.padCenter + lp.padLength / 2;
  silk.push(dot(r2(-outer - 0.3), r2(top + 0.3)));
  const courtyard = courtyardOf(pads, body, COURTYARD_EXCESS);
  return {
    name: `QFN-${pins}`,
    family: "qfn",
    description: `QFN, ${pins} pins, ${s.body}×${s.body}mm, ${s.pitch}mm pitch, ${s.ep}mm exposed pad (pin ${n}, also "EP")`,
    pads,
    pinAliases: { EP: String(n) },
    courtyard,
    body,
    silk,
    refAt: [0, r2(courtyard.maxY + 0.7)],
    throughHole: false,
  };
}

// ---------------------------------------------------------------------------------------------
// Through-hole: pin headers, mounting holes; test points

const HEADER_PAD = 1.7;
const HEADER_DRILL = 1.0;

function pinHeader(rows: 1 | 2, count: number, pitch: number): FootprintDef {
  const pads: PadDef[] = [];
  const perColumn = rows === 1 ? count : count / 2;
  const top = ((perColumn - 1) / 2) * pitch;
  const left = rows === 1 ? 0 : -pitch / 2;
  for (let i = 0; i < count; i++) {
    const col = rows === 1 ? 0 : i % 2;
    const row = rows === 1 ? i : Math.floor(i / 2);
    pads.push({
      number: String(i + 1),
      x: r2(left + col * pitch),
      y: r2(top - row * pitch),
      width: HEADER_PAD,
      height: HEADER_PAD,
      shape: i === 0 ? "rect" : "circle",
      drill: HEADER_DRILL,
      plated: true,
    });
  }
  const hw = (rows * pitch) / 2;
  const hh = (perColumn * pitch) / 2;
  const body = { minX: -hw, minY: -hh, maxX: hw, maxY: hh };
  const o = { x: r2(hw + 0.12), y: r2(hh + 0.12) };
  const silk: SilkItem[] = [
    { kind: "line", points: [[-o.x, -o.y], [o.x, -o.y], [o.x, o.y], [-o.x, o.y]], width: SILK, closed: true },
    dot(r2(-o.x - 0.45), r2(top)),
  ];
  const courtyard = courtyardOf(pads, body, COURTYARD_EXCESS_THT);
  const n = String(perColumn).padStart(2, "0");
  return {
    name: `PinHeader_${rows}x${n}_${pitch.toFixed(2)}`,
    family: "pin-header",
    description: `Pin header, ${rows} row${rows === 2 ? "s" : ""} of ${perColumn}, ${pitch.toFixed(2)}mm pitch, through-hole`,
    pads,
    courtyard,
    body,
    silk,
    refAt: [0, r2(courtyard.maxY + 0.7)],
    throughHole: true,
  };
}

const HOLES: Record<string, { drill: number; head: number }> = {
  M2: { drill: 2.2, head: 3.8 },
  "M2.5": { drill: 2.7, head: 4.5 },
  M3: { drill: 3.2, head: 5.5 },
};

function mountingHole(size: string, withPad: boolean): FootprintDef {
  const h = HOLES[size]!;
  const pad: PadDef = withPad
    ? { number: "1", x: 0, y: 0, width: h.head, height: h.head, shape: "circle", drill: h.drill, plated: true }
    : { number: "1", x: 0, y: 0, width: h.drill, height: h.drill, shape: "circle", drill: h.drill, plated: false, npth: true };
  const r = h.head / 2;
  const body = { minX: -r, minY: -r, maxX: r, maxY: r, round: true };
  const courtyard = courtyardOf([pad], body, COURTYARD_EXCESS);
  return {
    name: `MountingHole_${size}${withPad ? "_Pad" : ""}`,
    family: "mounting-hole",
    description: `Mounting hole for ${size} screws, ${h.drill}mm drill${withPad ? `, plated with a ${h.head}mm pad` : ", not plated"}`,
    pads: [pad],
    courtyard,
    body,
    silk: [{ kind: "circle", center: [0, 0], radius: r2(r + 0.15), width: SILK }],
    refAt: [0, r2(courtyard.maxY + 0.7)],
    throughHole: true,
  };
}

function testPoint(diameter: number): FootprintDef {
  const pad: PadDef = { number: "1", x: 0, y: 0, width: diameter, height: diameter, shape: "circle" };
  const r = diameter / 2;
  const body = { minX: -r, minY: -r, maxX: r, maxY: r, round: true };
  const courtyard = courtyardOf([pad], body, COURTYARD_EXCESS);
  const label = Number.isInteger(diameter * 10) ? diameter.toFixed(1) : String(diameter);
  return {
    name: diameter === 1.5 ? "TestPoint" : `TestPoint_${label}`,
    family: "test-point",
    description: `Test point, a ${diameter}mm round pad`,
    pads: [pad],
    courtyard,
    body,
    silk: [{ kind: "circle", center: [0, 0], radius: r2(r + 0.25), width: SILK }],
    refAt: [0, r2(courtyard.maxY + 0.7)],
    throughHole: false,
  };
}

// ---------------------------------------------------------------------------------------------
// Names

/** SOT-23 (3 pins): the right pin centered. */
function sot23Three(): FootprintDef {
  const { pads, lp } = dualRow(SOT23, [1, 0, 2], [0, 3, 0], 3);
  const pkg = SOT23;
  const body = { minX: -pkg.body.width / 2, minY: -pkg.body.length / 2, maxX: pkg.body.width / 2, maxY: pkg.body.length / 2 };
  const pin1 = pads.find((p) => p.number === "1")!;
  const { silk } = icSilk(pkg.body.width, pkg.body.length, lp, [pin1.x, pin1.y]);
  const courtyard = courtyardOf(pads, body, COURTYARD_EXCESS);
  return { name: "SOT-23", family: "gull-wing", description: "SOT-23, 3 pins, 0.95mm pitch", pads, courtyard, body, silk, refAt: [0, r2(courtyard.maxY + 0.7)], throughHole: false };
}

/** Every family with its parameters, for docs and suggestions. */
export const FAMILIES: { pattern: string; params: string; examples: string[] }[] = [
  { pattern: "R_<size>, C_<size>, L_<size>", params: "size: 0402, 0603, 0805, 1206", examples: ["R_0402", "R_0603", "R_0805", "R_1206", "C_0402", "C_0603", "C_0805", "C_1206", "L_0805"] },
  { pattern: "LED_<size>, D_<size>", params: "size: 0402, 0603, 0805, 1206; pin 1 is the cathode (K), pin 2 the anode (A)", examples: ["LED_0603", "LED_0805", "LED_1206", "D_0805"] },
  { pattern: "SOT-23, SOT-23-5, SOT-23-6", params: "0.95mm pitch", examples: ["SOT-23", "SOT-23-5", "SOT-23-6"] },
  { pattern: "SOIC-<pins>", params: "pins: 8, 14, 16; 1.27mm pitch", examples: ["SOIC-8", "SOIC-14", "SOIC-16"] },
  { pattern: "TSSOP-<pins>", params: "pins: 14, 16, 20; 0.65mm pitch", examples: ["TSSOP-14", "TSSOP-16", "TSSOP-20"] },
  { pattern: "QFN-<pins>", params: 'pins: 16, 20, 24, 32; 0.5mm pitch; exposed pad is pin <pins>+1, also "EP"', examples: ["QFN-16", "QFN-20", "QFN-24", "QFN-32"] },
  { pattern: "PinHeader_1x<N>_2.54, PinHeader_2x<N>_2.54", params: "N: 1 to 40 per row (1x04 or 1x4); 2.54mm pitch; pin 1 square", examples: ["PinHeader_1x02_2.54", "PinHeader_1x04_2.54", "PinHeader_2x05_2.54"] },
  { pattern: "MountingHole_<size>, MountingHole_<size>_Pad", params: "size: M2, M2.5, M3; plain holes are not plated", examples: ["MountingHole_M2", "MountingHole_M2.5", "MountingHole_M3", "MountingHole_M3_Pad"] },
  { pattern: "TestPoint, TestPoint_<diameter>", params: "diameter in mm, 0.5 to 3 (TestPoint is 1.5)", examples: ["TestPoint", "TestPoint_1.0", "TestPoint_2.0"] },
];

const cache = new Map<string, FootprintDef>();

function build(name: string): FootprintDef | null {
  let m = /^(R|C|L|LED|D)_(0402|0603|0805|1206)$/.exec(name);
  if (m) return chip(m[1]!, m[2]!);
  if (name === "SOT-23" || name === "SOT-23-3") return sot23Three();
  m = /^SOT-23-(5|6)$/.exec(name);
  if (m) return sot23(m[1] as "5" | "6");
  m = /^SOIC-(8|14|16)$/.exec(name);
  if (m) return soic(Number(m[1]), "SOIC");
  m = /^TSSOP-(14|16|20)$/.exec(name);
  if (m) return soic(Number(m[1]), "TSSOP");
  m = /^QFN-(16|20|24|32)$/.exec(name);
  if (m) return qfn(Number(m[1]));
  m = /^PinHeader_([12])x0*(\d{1,2})_2\.54$/.exec(name);
  if (m) {
    const rows = Number(m[1]) as 1 | 2;
    const n = Number(m[2]);
    if (n >= 1 && n <= 40) return pinHeader(rows, rows * n, 2.54);
    return null;
  }
  m = /^MountingHole_(M2|M2\.5|M3)(_Pad)?$/.exec(name);
  if (m) return mountingHole(m[1]!, !!m[2]);
  if (name === "TestPoint") return testPoint(1.5);
  m = /^TestPoint_(\d+(?:\.\d+)?)$/.exec(name);
  if (m) {
    const d = Number(m[1]);
    if (d >= 0.5 && d <= 3) return testPoint(d);
  }
  return null;
}

/** The footprint by name, or null. */
export function findFootprint(name: string): FootprintDef | null {
  if (typeof name !== "string") return null;
  const key = name.trim();
  if (cache.has(key)) return cache.get(key)!;
  const fp = build(key);
  if (fp) cache.set(key, fp);
  return fp;
}

/** Every concrete name the library answers to, the parametric families at their common sizes. */
export function footprintNames(): string[] {
  return FAMILIES.flatMap((f) => f.examples).concat(["PinHeader_1x01_2.54", "PinHeader_1x03_2.54", "PinHeader_1x06_2.54", "PinHeader_1x08_2.54", "PinHeader_2x03_2.54", "PinHeader_2x10_2.54"]);
}

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j]!;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length]!;
}

/** Names close to an unknown one, nearest first. */
export function closeFootprints(name: string, count = 5): string[] {
  const key = String(name).toLowerCase().replace(/[\s-]+/g, "_");
  const names = [...new Set(footprintNames())];
  return names
    .map((n) => ({ n, d: editDistance(key, n.toLowerCase().replace(/[\s-]+/g, "_")) - (n.toLowerCase().startsWith(key.slice(0, 3)) ? 1 : 0) }))
    .sort((a, b) => a.d - b.d || a.n.localeCompare(b.n))
    .slice(0, count)
    .map((x) => x.n);
}
