import type { Box, NetlistPart, SchematicSide } from "../types.js";

/*
 * The generated schematic's units and the shared measures every renderer uses (the web view, the
 * CLI's rasterizer): text widths, the boxes symbols and labels take, what kind of symbol a part
 * draws as. Schematic coordinates are a page's: origin top left, +y down. Pins are 20 units apart
 * on a 10-unit grid and text is about 10 units high; renderers scale the whole sheet to fit.
 */

export const SCH = {
  grid: 10,
  /** Between neighboring pins of a box. */
  pitch: 20,
  /** A box's pin line, from its edge to the pin's end. */
  pinLength: 20,
  /** Pin names, net labels, values. */
  text: 10,
  /** Reference designators. */
  refText: 11,
  /** Pin numbers. */
  smallText: 7,
  /** A two-pin part from pin end to pin end. */
  smallSpan: 60,
  /** The wire between a box's pin and an inline part, and between inline parts. */
  wire: 20,
  /** Space between clusters of parts. */
  clusterGap: 60,
  /** Space around the sheet. */
  margin: 30,
} as const;

/** How wide a line of text is, in schematic units: a fixed estimate so every renderer agrees. */
export function schematicTextWidth(text: string, size: number): number {
  let w = 0;
  for (const ch of text) {
    if (/[MW@%]/.test(ch)) w += 0.86;
    else if (/[A-Z0-9#&+=?~<>$]/.test(ch)) w += 0.66;
    else if (/[il.,:;'|!I1()[\]]/.test(ch)) w += 0.32;
    else if (ch === " ") w += 0.3;
    else w += 0.56;
  }
  return Math.ceil(w * size);
}

export type SymbolKind = "resistor" | "capacitor" | "inductor" | "diode" | "led" | "testpoint" | "hole" | "connector" | "box";

/** What a part draws as, from its footprint (then its reference's letters). */
export function symbolKind(part: Pick<NetlistPart, "ref" | "footprint"> & { pins?: unknown[] }): SymbolKind {
  const fp = part.footprint ?? "";
  if (/^R_/.test(fp)) return "resistor";
  if (/^C_/.test(fp)) return "capacitor";
  if (/^L_/.test(fp)) return "inductor";
  if (/^LED_/.test(fp)) return "led";
  if (/^D_/.test(fp)) return "diode";
  if (/^TestPoint/.test(fp)) return "testpoint";
  if (/^MountingHole/.test(fp)) return "hole";
  if (/^PinHeader/.test(fp)) return "connector";
  if (part.pins && part.pins.length === 2) {
    if (/^R\d/.test(part.ref)) return "resistor";
    if (/^C\d/.test(part.ref)) return "capacitor";
    if (/^L\d/.test(part.ref)) return "inductor";
    if (/^(LED|D)\d/.test(part.ref)) return "diode";
  }
  return "box";
}

/** Two-pin parts draw as small symbols; the rest as boxes with pins on their sides. */
export function isSmallKind(kind: SymbolKind): boolean {
  return kind === "resistor" || kind === "capacitor" || kind === "inductor" || kind === "diode" || kind === "led" || kind === "testpoint" || kind === "hole";
}

const GROUND = /^(?:[ADP]?GND[AD]?|GND\w*|VSS[AD]?|VEE|0V|-\d+(?:\.\d+)?V\d*|-\d+V\d*)$/i;

/** Ground and negative rails hang down; every other power net points up. */
export function isGroundName(name: string): boolean {
  return GROUND.test(name.trim());
}

/** The box a net label takes, anchored at (x, y) and reaching out to `side`. */
export function labelBox(label: { net: string; x: number; y: number; side: SchematicSide; power: boolean }): Box {
  const w = schematicTextWidth(label.net, SCH.text);
  const { x, y, side } = label;
  if (label.power) {
    if (side === "up") {
      const half = Math.max(10, w / 2 + 2);
      return { minX: x - half, minY: y - 30, maxX: x + half, maxY: y };
    }
    if (side === "down") {
      const half = Math.max(10, w / 2 + 2);
      return { minX: x - half, minY: y, maxX: x + half, maxY: y + 32 };
    }
    const len = 14 + w + 2;
    return side === "right" ? { minX: x, minY: y - 8, maxX: x + len, maxY: y + 8 } : { minX: x - len, minY: y - 8, maxX: x, maxY: y + 8 };
  }
  if (side === "up" || side === "down") {
    const half = w / 2 + 5;
    return side === "up" ? { minX: x - half, minY: y - 22, maxX: x + half, maxY: y } : { minX: x - half, minY: y, maxX: x + half, maxY: y + 22 };
  }
  const len = 6 + w + 8;
  return side === "right" ? { minX: x, minY: y - 6, maxX: x + len, maxY: y + 6 } : { minX: x - len, minY: y - 6, maxX: x, maxY: y + 6 };
}

export function boxesOverlap(a: Box, b: Box, eps = 0.01): boolean {
  return a.minX < b.maxX - eps && b.minX < a.maxX - eps && a.minY < b.maxY - eps && b.minY < a.maxY - eps;
}

export function unionBox(boxes: Box[]): Box {
  if (!boxes.length) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return boxes.reduce((a, b) => ({ minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) }));
}

export const ceilTo = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;
