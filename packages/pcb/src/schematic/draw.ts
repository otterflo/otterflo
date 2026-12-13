import type { Point, Schematic, SchematicSide, SchematicSymbol } from "../types.js";
import { SCH, isGroundName, isSmallKind, schematicTextWidth, type SymbolKind } from "./geometry.js";

/*
 * A laid-out schematic as plain shapes in schematic coordinates (+y down): lines, circles and
 * text, each tagged with what it belongs to (a part's ref, a net) and its role. The web view
 * turns them into SVG and the CLI's rasterizer into pixels, so both draw the same sheet; each
 * picks its own colors by role.
 */

export type ShapeRole =
  /** A symbol's outline and its glyph (a resistor's box, a capacitor's plates). */
  | "body"
  /** A pin's line. */
  | "pin"
  /** A wire between pins, or joining pins on one net. */
  | "wire"
  /** A net label's flag and a power symbol. */
  | "label"
  /** The cross on a pin with no net. */
  | "no-connect"
  /** A dot where wires meet. */
  | "junction";

export type TextRole = "ref" | "value" | "pin-name" | "pin-number" | "label" | "group";

export type SchematicShape =
  | { kind: "line"; points: Point[]; closed?: boolean; fill?: boolean; role: ShapeRole; ref?: string; net?: string }
  | { kind: "circle"; cx: number; cy: number; r: number; fill?: boolean; role: ShapeRole; ref?: string; net?: string }
  | {
      kind: "text";
      text: string;
      x: number;
      /** The text's vertical middle. */
      y: number;
      size: number;
      anchor: "start" | "middle" | "end";
      weight: 400 | 600;
      role: TextRole;
      ref?: string;
      net?: string;
    };

const DIR: Record<SchematicSide, Point> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

function kindOf(s: SchematicSymbol & { kind?: SymbolKind }): SymbolKind {
  if (s.kind) return s.kind;
  if (s.pins.length > 2) return "box";
  if (/^R\d/.test(s.ref)) return "resistor";
  if (/^C\d/.test(s.ref)) return "capacitor";
  if (/^L\d/.test(s.ref)) return "inductor";
  if (/^D\d/.test(s.ref)) return "diode";
  if (/^TP\d/.test(s.ref)) return "testpoint";
  return "box";
}

/** Every shape on the sheet, in drawing order: group captions, wires, symbols, labels. */
export function drawSchematic(schematic: Schematic & { groups?: { name: string; minX: number; minY: number }[] }): SchematicShape[] {
  const out: SchematicShape[] = [];
  for (const g of schematic.groups ?? []) out.push({ kind: "text", text: g.name, x: g.minX, y: g.minY + 6, size: SCH.text, anchor: "start", weight: 600, role: "group" });
  for (const w of schematic.wires) {
    out.push({ kind: "line", points: w.points, role: "wire", net: w.net });
    // Pins met along a wire (a row of ground pins) get a dot.
    for (const p of w.points.slice(1, -1)) out.push({ kind: "circle", cx: p[0], cy: p[1], r: 2.5, fill: true, role: "junction", net: w.net });
  }
  for (const s of schematic.symbols) drawSymbol(s, out);
  for (const l of schematic.labels) drawLabel(l, out);
  return out;
}

function drawSymbol(s: SchematicSymbol & { kind?: SymbolKind }, out: SchematicShape[]) {
  const kind = kindOf(s);
  const ref = s.ref;
  const cx = s.x + s.width / 2;
  const cy = s.y + s.height / 2;
  if (!isSmallKind(kind)) {
    out.push({ kind: "line", points: [[s.x, s.y], [s.x + s.width, s.y], [s.x + s.width, s.y + s.height], [s.x, s.y + s.height]], closed: true, fill: true, role: "body", ref });
    const hasTopNames = s.pins.some((p) => p.side === "up" && p.name);
    const headerTop = s.y + (hasTopNames ? 16 : 0);
    out.push({ kind: "text", text: s.ref, x: cx, y: headerTop + 11, size: SCH.refText, anchor: "middle", weight: 600, role: "ref", ref });
    if (s.value) out.push({ kind: "text", text: s.value, x: cx, y: headerTop + 24, size: SCH.text, anchor: "middle", weight: 400, role: "value", ref });
    for (const p of s.pins) {
      const [dx, dy] = DIR[p.side];
      const edge: Point = [p.x - dx * SCH.pinLength, p.y - dy * SCH.pinLength];
      out.push({ kind: "line", points: [edge, [p.x, p.y]], role: "pin", ref, net: p.net ?? undefined });
      if (!p.net) noConnect(p.x, p.y, ref, out);
      if (p.side === "left" || p.side === "right") {
        if (p.name) out.push({ kind: "text", text: p.name, x: edge[0] - dx * 4, y: p.y, size: SCH.text, anchor: p.side === "left" ? "start" : "end", weight: 400, role: "pin-name", ref });
        out.push({ kind: "text", text: p.number, x: edge[0] + dx * 3, y: p.y - 5, size: SCH.smallText, anchor: p.side === "left" ? "end" : "start", weight: 400, role: "pin-number", ref });
      } else {
        if (p.name) out.push({ kind: "text", text: p.name, x: p.x, y: p.side === "up" ? s.y + 8 : s.y + s.height - 8, size: SCH.text, anchor: "middle", weight: 400, role: "pin-name", ref });
        out.push({ kind: "text", text: p.number, x: p.x + 3, y: p.side === "up" ? s.y - 7 : s.y + s.height + 7, size: SCH.smallText, anchor: "start", weight: 400, role: "pin-number", ref });
      }
    }
    return;
  }

  // Small parts: the pins reach from the body to their ends; the glyph sits in the body.
  const across = s.pins.length === 2 && s.pins.every((p) => p.side === "left" || p.side === "right");
  for (const p of s.pins) {
    const [dx, dy] = DIR[p.side];
    const edge: Point = across ? [dx < 0 ? s.x : s.x + s.width, p.y] : [p.x, dy < 0 ? s.y : s.y + s.height];
    out.push({ kind: "line", points: [edge, [p.x, p.y]], role: "pin", ref, net: p.net ?? undefined });
    if (!p.net) noConnect(p.x, p.y, ref, out);
  }
  glyph(kind, s, across, out);
  const valueW = s.value ? schematicTextWidth(s.value, SCH.text) : 0;
  if (across) {
    const refW = schematicTextWidth(ref, SCH.text);
    const split = cx - (refW + (valueW ? valueW + 6 : 0)) / 2 + refW;
    out.push({ kind: "text", text: ref, x: split, y: cy - 14, size: SCH.text, anchor: "end", weight: 600, role: "ref", ref });
    if (s.value) out.push({ kind: "text", text: s.value, x: split + 6, y: cy - 14, size: SCH.text, anchor: "start", weight: 400, role: "value", ref });
  } else {
    const twoLines = !!s.value && s.pins.length === 2;
    out.push({ kind: "text", text: ref, x: cx + 10, y: twoLines ? cy - 6 : cy, size: SCH.text, anchor: "start", weight: 600, role: "ref", ref });
    if (s.value) out.push({ kind: "text", text: s.value, x: cx + 10, y: twoLines ? cy + 6 : cy + 12, size: SCH.text, anchor: "start", weight: 400, role: "value", ref });
  }
}

function noConnect(x: number, y: number, ref: string, out: SchematicShape[]) {
  out.push({ kind: "line", points: [[x - 3, y - 3], [x + 3, y + 3]], role: "no-connect", ref });
  out.push({ kind: "line", points: [[x - 3, y + 3], [x + 3, y - 3]], role: "no-connect", ref });
}

/** The part's own drawing inside its body, across (pins left and right) or standing (up and down). */
function glyph(kind: SymbolKind, s: SchematicSymbol, across: boolean, out: SchematicShape[]) {
  const ref = s.ref;
  const cx = s.x + s.width / 2;
  const cy = s.y + s.height / 2;
  // Points written for a part lying across, turned when it stands.
  const at = (u: number, v: number): Point => (across ? [cx + u, cy + v] : [cx + v, cy + u]);
  const line = (pts: [number, number][], extra: { closed?: boolean; fill?: boolean } = {}) =>
    out.push({ kind: "line", points: pts.map(([u, v]) => at(u, v)), role: "body", ref, ...extra });
  const len = across ? s.width : s.height;
  const half = len / 2;
  switch (kind) {
    case "resistor":
      line([[-half, -5], [half, -5], [half, 5], [-half, 5]], { closed: true, fill: true });
      break;
    case "inductor": {
      const bumps = 4;
      const w = len / bumps;
      for (let i = 0; i < bumps; i++) {
        const pts: [number, number][] = [];
        for (let k = 0; k <= 8; k++) {
          const a = Math.PI - (Math.PI * k) / 8;
          pts.push([-half + w * i + w / 2 + (Math.cos(a) * w) / 2, -Math.sin(a) * (w / 2)]);
        }
        line(pts);
      }
      break;
    }
    case "capacitor":
      line([[-half, 0], [-3, 0]]);
      line([[3, 0], [half, 0]]);
      line([[-3, -7], [-3, 7]]);
      line([[3, -7], [3, 7]]);
      break;
    case "diode":
    case "led": {
      // Current flows from the anode to the cathode: the triangle points at the cathode bar. The
      // cathode is the pin named K (pin 1 by our footprints' numbering).
      const cathode = s.pins.find((p) => /^(K|cathode)$/i.test(p.name ?? "")) ?? s.pins[0]!;
      const cathodeSign = across ? Math.sign(cathode.x - cx) || 1 : Math.sign(cathode.y - cy) || 1;
      const k = cathodeSign * 5;
      line([[-half, 0], [-5, 0]]);
      line([[5, 0], [half, 0]]);
      line([[-k, -6], [k, 0], [-k, 6]], { closed: true, fill: true });
      line([[k, -6], [k, 6]]);
      if (kind === "led") {
        // Two arrows of light leaving it, away from the text: under it lying across, left of it standing.
        const v = across ? 1 : -1;
        for (const off of [-3, 2]) {
          out.push({ kind: "line", points: [at(off, v * 8), at(off + 4, v * 13)], role: "body", ref });
          out.push({ kind: "line", points: [at(off + 1.5, v * 13), at(off + 4, v * 13), at(off + 4, v * 10.5)], role: "body", ref });
        }
      }
      break;
    }
    case "testpoint":
      out.push({ kind: "circle", cx, cy, r: 5, role: "body", ref, fill: true });
      break;
    case "hole":
      // A ring with its hole.
      out.push({ kind: "circle", cx, cy, r: 6, role: "body", ref });
      out.push({ kind: "circle", cx, cy, r: 2.5, role: "body", ref });
      break;
    default:
      line([[-half, -5], [half, -5], [half, 5], [-half, 5]], { closed: true, fill: true });
  }
}

function drawLabel(l: Schematic["labels"][number], out: SchematicShape[]) {
  const { x, y, side, net } = l;
  const w = schematicTextWidth(net, SCH.text);
  if (l.power) {
    const ground = isGroundName(net);
    const [dx, dy] = DIR[side];
    // A short stem, then the rail's mark across it, then the name beyond.
    const stem = 8;
    const sx = x + dx * stem;
    const sy = y + dy * stem;
    out.push({ kind: "line", points: [[x, y], [sx, sy]], role: "label", net });
    // Perpendicular direction for bars.
    const px = dy !== 0 ? 1 : 0;
    const py = dx !== 0 ? 1 : 0;
    if (ground) {
      for (const [k, wide] of [[0, 8], [3, 5], [6, 2]] as const) {
        const bx = sx + dx * k;
        const by = sy + dy * k;
        out.push({ kind: "line", points: [[bx - px * wide, by - py * wide], [bx + px * wide, by + py * wide]], role: "label", net });
      }
    } else {
      out.push({ kind: "line", points: [[sx - px * 7, sy - py * 7], [sx + px * 7, sy + py * 7]], role: "label", net });
    }
    const gap = ground ? 16 : 7;
    if (side === "up") out.push({ kind: "text", text: net, x, y: sy - gap - 1, size: SCH.text, anchor: "middle", weight: 600, role: "label", net });
    else if (side === "down") out.push({ kind: "text", text: net, x, y: sy + gap + 2, size: SCH.text, anchor: "middle", weight: 600, role: "label", net });
    else out.push({ kind: "text", text: net, x: sx + dx * (gap - 2), y, size: SCH.text, anchor: side === "right" ? "start" : "end", weight: 600, role: "label", net });
    return;
  }
  if (side === "left" || side === "right") {
    // A flag pointing at the pin.
    const d = side === "right" ? 1 : -1;
    const len = 6 + w + 8;
    out.push({ kind: "line", points: [[x, y], [x + d * 6, y - 6], [x + d * len, y - 6], [x + d * len, y + 6], [x + d * 6, y + 6]], closed: true, role: "label", net });
    out.push({ kind: "text", text: net, x: x + d * 10, y, size: SCH.text, anchor: side === "right" ? "start" : "end", weight: 400, role: "label", net });
    return;
  }
  const d = side === "down" ? 1 : -1;
  const half = w / 2 + 5;
  out.push({ kind: "line", points: [[x, y], [x, y + d * 8]], role: "label", net });
  const top = y + d * 8;
  const far = y + d * 22;
  out.push({ kind: "line", points: [[x - half, top], [x + half, top], [x + half, far], [x - half, far]], closed: true, role: "label", net });
  out.push({ kind: "text", text: net, x, y: (top + far) / 2, size: SCH.text, anchor: "middle", weight: 400, role: "label", net });
}
