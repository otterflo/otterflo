import type { Box, Netlist, NetlistNet, NetlistPart, NetlistPin, Point, Schematic, SchematicSide, SchematicSymbol } from "../types.js";
import { SCH, ceilTo, isGroundName, isSmallKind, labelBox, schematicTextWidth, symbolKind, unionBox, type SymbolKind } from "./geometry.js";

/*
 * A readable schematic generated from the netlist. Not an editor: nothing here is saved, so the
 * same circuit always draws the same sheet.
 *
 * - Every part with three or more pins (chips, connectors) is a box: power pins on top, ground
 *   pins at the bottom, inputs on the left, outputs on the right, the rest shared between the
 *   sides in pin order. Its reference and value sit inside at the top.
 * - A two-pin part (resistor, capacitor, LED…) on a net that only joins it to one box pin is
 *   drawn in line with that pin, wired straight to it, and so is the next two-pin part after it
 *   (an LED after its resistor). Every other pin gets a net label; power nets get power symbols,
 *   up for supplies and down for ground.
 * - The other small parts (decoupling capacitors, pull-ups on shared nets) sit in rows under the
 *   box they share the most nets with. Parts that share nothing with a box group by the nets
 *   they share with each other.
 * - Clusters are packed in rows, in the circuit's order. Nothing overlaps: every symbol, label
 *   and text takes a box (./geometry.ts) and placement keeps the boxes apart.
 */

export interface LaidOutSymbol extends SchematicSymbol {
  /** What it draws as (./geometry.ts `symbolKind`). */
  kind: SymbolKind;
}

/** A named group of symbols on the sheet ("Mechanical"), its caption at its top left. */
export interface SchematicGroup {
  name: string;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface LaidOutSchematic extends Schematic {
  symbols: LaidOutSymbol[];
  /** Captioned groups: the mechanical parts (no connected pins) at the bottom. */
  groups: SchematicGroup[];
}

/** How far under a group's top its symbols start: room for its caption. */
export const GROUP_CAPTION = 22;

type Label = Schematic["labels"][number];
type Wire = Schematic["wires"][number];
type SymPin = SchematicSymbol["pins"][number];

const SUPPLY_PIN = /^(?:V(?:CC|DD|IN|BAT|BUS|SYS|REF|IO|CORE|PP|S|\+)\w*|[AD]VDD\w*|VDD[AD]\w*|\+?\d+V\d*|V\d+V\d*|PWR|POWER)$/i;
const GROUND_PIN = /^(?:[ADP]?GND\w*|VSS\w*|VEE|0V)$/i;
const OUTPUT_PIN = /^(?:OUT\w*|\w*_?OUT|Q\d*|~?Q|DO(?:UT)?|INT\w*|~?IRQ|ALERT|PG(?:OOD)?|LX|SW|BUSY|RDY|READY|DRDY)$/i;
const INPUT_PIN = /^(?:IN\w*|\w*_?IN|DIN?|~?EN\w*|CE|~?RST\w*|~?RESET|NRST|CLK(?:IN)?|XTAL\w*|XI|XO|OSC\w*|BOOT\w*|FB|ADJ|SET|MODE|SEL\w*|A\d|ADDR\w*)$/i;

/** Pins of one bus stay together on one side: I2C, SPI, a UART, USB's data pair. */
function busOf(name: string): string | null {
  const n = name.toUpperCase().replace(/^~/, "");
  const m = /^(?:(I2C|SPI|UART|USART|USB)\d*_)?(.+?)$/.exec(n)!;
  const prefix = m[1] ?? "";
  const base = m[2]!;
  if (/^(?:SDA|SCL)\d?$/.test(base)) return `i2c${prefix}`;
  if (/^(?:MOSI|MISO|COPI|CIPO|SCK|SCLK|N?CS\d?|N?SS|SDI|SDO)$/.test(base)) return `spi${prefix}`;
  if (/^U?(?:TXD?|RXD?|RTS|CTS)\d?$/.test(base)) return `uart${prefix}`;
  if (/^(?:D[+-]|DP|DM|DN)$/.test(base)) return `usb${prefix}`;
  return null;
}

interface Ctx {
  nets: Map<string, NetlistNet>;
  small: Map<string, NetlistPart>;
  used: Set<string>;
}

/** Items stacked beside a box's side: their vertical extent, the column they sit in, their length out from the column's start. */
interface SideItem {
  y: number;
  top: number;
  bottom: number;
  column: number;
  /** Length from the column's start, outward. */
  length: number;
  draw(columnStart: number, out: Builder): void;
}

interface ChainLink {
  part: NetlistPart;
  near: NetlistPin;
  far: NetlistPin;
}

/** Collects one cluster's pieces in its own coordinates, then moves them onto the sheet. */
class Builder {
  symbols: LaidOutSymbol[] = [];
  wires: Wire[] = [];
  labels: Label[] = [];
  boxes: Box[] = [];

  label(net: string, x: number, y: number, side: SchematicSide, power: boolean) {
    const l: Label = { net, x, y, side, power };
    this.labels.push(l);
    this.boxes.push(labelBox(l));
  }

  symbol(s: LaidOutSymbol) {
    this.symbols.push(s);
    this.boxes.push(...symbolBoxes(s));
  }

  wire(net: string, points: Point[]) {
    this.wires.push({ net, points });
    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    this.boxes.push({ minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) });
  }

  bbox(): Box {
    return unionBox(this.boxes);
  }

  moveInto(target: Builder, dx: number, dy: number) {
    for (const s of this.symbols) {
      target.symbols.push({ ...s, x: s.x + dx, y: s.y + dy, pins: s.pins.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })) });
    }
    for (const w of this.wires) target.wires.push({ net: w.net, points: w.points.map(([x, y]) => [x + dx, y + dy] as Point) });
    for (const l of this.labels) target.labels.push({ ...l, x: l.x + dx, y: l.y + dy });
    for (const b of this.boxes) target.boxes.push({ minX: b.minX + dx, minY: b.minY + dy, maxX: b.maxX + dx, maxY: b.maxY + dy });
  }
}

const natural = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

function netOf(ctx: Ctx, pin: NetlistPin): NetlistNet | null {
  return pin.net ? (ctx.nets.get(pin.net) ?? null) : null;
}

function isPowerNet(ctx: Ctx, name: string | null): boolean {
  return !!name && !!ctx.nets.get(name)?.power;
}

// ---------------------------------------------------------------------------------------------
// Boxes (chips and connectors)

function boxSides(ctx: Ctx, part: NetlistPart, kind: SymbolKind): Map<string, SchematicSide> {
  const sides = new Map<string, SchematicSide>();
  const pins = part.pins.slice().sort((a, b) => natural(a.number, b.number));
  if (kind === "connector") {
    const dual = /^PinHeader_2x/.test(part.footprint);
    for (const p of pins) sides.set(p.number, dual && Number(p.number) % 2 === 1 ? "left" : "right");
    return sides;
  }
  const unknown: NetlistPin[] = [];
  const buses = new Map<string, NetlistPin[]>();
  let left = 0;
  for (const p of pins) {
    const net = netOf(ctx, p);
    const name = (p.name ?? "").trim();
    let side: SchematicSide | null = null;
    if (net?.power) side = isGroundName(net.name) ? "down" : "up";
    else if (name && GROUND_PIN.test(name)) side = "down";
    else if (name && SUPPLY_PIN.test(name)) side = "up";
    else if (name && busOf(name)) {
      const key = busOf(name)!;
      const list = buses.get(key) ?? [];
      if (!list.length) {
        buses.set(key, list);
        unknown.push(p);
      }
      list.push(p);
      continue;
    } else if (name && OUTPUT_PIN.test(name)) side = "right";
    else if (name && INPUT_PIN.test(name)) side = "left";
    if (side) {
      sides.set(p.number, side);
      if (side === "left") left++;
    } else unknown.push(p);
  }
  // The rest share the sides so the box stays square-ish, in pin order: the first ones left. A
  // bus moves as one.
  const units = unknown.map((p) => {
    const key = p.name ? busOf(p.name) : null;
    return key ? buses.get(key)! : [p];
  });
  const fixed = [...sides.values()].filter((v) => v === "left" || v === "right").length;
  const total = fixed + units.reduce((n, u) => n + u.length, 0);
  const leftNeeded = Math.max(0, Math.ceil(total / 2) - left);
  let toLeft = 0;
  for (const unit of units) {
    const side: SchematicSide = toLeft + unit.length <= leftNeeded ? "left" : "right";
    if (side === "left") toLeft += unit.length;
    for (const p of unit) sides.set(p.number, side);
  }
  return sides;
}

interface BoxLayout {
  symbol: LaidOutSymbol;
  bySide: Record<SchematicSide, SymPin[]>;
}

/** Places a box's pins. Its body's top left is (0, 0). */
function layoutBox(ctx: Ctx, part: NetlistPart, kind: SymbolKind): BoxLayout {
  const sides = boxSides(ctx, part, kind);
  const pins = part.pins.slice().sort((a, b) => natural(a.number, b.number));
  const bySideRaw: Record<SchematicSide, NetlistPin[]> = { left: [], right: [], up: [], down: [] };
  for (const p of pins) bySideRaw[sides.get(p.number)!].push(p);
  // Top and bottom pins on the same net sit together, so one wire joins them under one symbol.
  const netOrder = (list: NetlistPin[]) => {
    const first = new Map<string, number>();
    list.forEach((p, i) => {
      const key = p.net ?? `~${p.number}`;
      if (!first.has(key)) first.set(key, i);
    });
    return list
      .map((p, i) => ({ p, i, g: first.get(p.net ?? `~${p.number}`)! }))
      .sort((a, b) => a.g - b.g || a.i - b.i)
      .map((x) => x.p);
  };
  bySideRaw.up = netOrder(bySideRaw.up);
  bySideRaw.down = netOrder(bySideRaw.down);

  const nameW = (p: NetlistPin) => (p.name ? schematicTextWidth(p.name, SCH.text) : 0);
  const maxName = (list: NetlistPin[]) => list.reduce((m, p) => Math.max(m, nameW(p)), 0);

  // Positions along the top and bottom: room for each pin's name, and for neighboring groups' symbols.
  const along = (list: NetlistPin[], side: "up" | "down"): number[] => {
    const xs: number[] = [];
    let groupStart = 0;
    let groupHalf = 0;
    list.forEach((p, i) => {
      const half = p.net ? labelBox({ net: p.net, x: 0, y: 0, side, power: isPowerNet(ctx, p.net) }).maxX : 6;
      if (i === 0) {
        xs.push(0);
        groupStart = 0;
        groupHalf = half;
        return;
      }
      const prev = list[i - 1]!;
      let x = xs[i - 1]! + Math.max(SCH.pitch, ceilTo((nameW(prev) + nameW(p)) / 2 + 8, SCH.grid));
      const sameGroup = !!p.net && p.net === prev.net;
      if (!sameGroup) {
        x = Math.max(x, ceilTo(groupStart + groupHalf + half + 6, SCH.grid));
        groupStart = x;
        groupHalf = half;
      }
      xs.push(x);
    });
    return xs;
  };
  const upX = along(bySideRaw.up, "up");
  const downX = along(bySideRaw.down, "down");
  const upSpan = upX.length ? upX[upX.length - 1]! : 0;
  const downSpan = downX.length ? downX[downX.length - 1]! : 0;
  const upEdge = bySideRaw.up.length ? Math.max(nameW(bySideRaw.up[0]!), nameW(bySideRaw.up[bySideRaw.up.length - 1]!)) / 2 + 10 : 0;
  const downEdge = bySideRaw.down.length ? Math.max(nameW(bySideRaw.down[0]!), nameW(bySideRaw.down[bySideRaw.down.length - 1]!)) / 2 + 10 : 0;

  const refW = schematicTextWidth(part.ref, SCH.refText);
  const valueW = part.value ? schematicTextWidth(part.value, SCH.text) : 0;
  const leftW = maxName(bySideRaw.left);
  const rightW = maxName(bySideRaw.right);
  const width = Math.max(
    60,
    ceilTo(leftW + rightW + (leftW && rightW ? 24 : 16), 20),
    ceilTo(Math.max(refW, valueW) + 20, 20),
    ceilTo(upSpan + 2 * Math.max(10, upEdge), 20),
    ceilTo(downSpan + 2 * Math.max(10, downEdge), 20),
  );
  const topNames = bySideRaw.up.some((p) => p.name) ? 16 : 0;
  const bottomNames = bySideRaw.down.some((p) => p.name) ? 16 : 0;
  const header = part.value ? 34 : 22;
  const sideTop = ceilTo(topNames + header, SCH.grid);
  const rows = Math.max(bySideRaw.left.length, bySideRaw.right.length);
  const height = ceilTo(sideTop + Math.max(rows * SCH.pitch, SCH.grid) + bottomNames, SCH.grid);

  const bySide: Record<SchematicSide, SymPin[]> = { left: [], right: [], up: [], down: [] };
  const pin = (p: NetlistPin, side: SchematicSide, x: number, y: number): SymPin => ({ number: p.number, name: p.name, x, y, side, net: p.net });
  bySideRaw.left.forEach((p, i) => bySide.left.push(pin(p, "left", -SCH.pinLength, sideTop + SCH.grid + i * SCH.pitch)));
  bySideRaw.right.forEach((p, i) => bySide.right.push(pin(p, "right", width + SCH.pinLength, sideTop + SCH.grid + i * SCH.pitch)));
  const upStart = Math.floor((width - upSpan) / 2 / SCH.grid) * SCH.grid;
  bySideRaw.up.forEach((p, i) => bySide.up.push(pin(p, "up", upStart + upX[i]!, -SCH.pinLength)));
  const downStart = Math.floor((width - downSpan) / 2 / SCH.grid) * SCH.grid;
  bySideRaw.down.forEach((p, i) => bySide.down.push(pin(p, "down", downStart + downX[i]!, height + SCH.pinLength)));

  const ordered = [...bySide.up, ...bySide.left, ...bySide.right, ...bySide.down];
  const symbol: LaidOutSymbol = { ref: part.ref, value: part.value, kind, x: 0, y: 0, width, height, pins: ordered };
  return { symbol, bySide };
}

// ---------------------------------------------------------------------------------------------
// Two-pin parts

/** A small part drawn across, its pin `near` at (x, y), reaching toward `dir` (+1 right, -1 left). */
function inlineSymbol(part: NetlistPart, kind: SymbolKind, near: NetlistPin, far: NetlistPin, x: number, y: number, dir: 1 | -1): LaidOutSymbol {
  const farX = x + dir * SCH.smallSpan;
  const bodyMin = Math.min(x, farX) + 15;
  const h = bodyHeight(kind);
  return {
    ref: part.ref,
    value: part.value,
    kind,
    x: bodyMin,
    y: y - h / 2,
    width: SCH.smallSpan - 30,
    height: h,
    pins: [
      { number: near.number, name: near.name, x, y, side: dir > 0 ? "left" : "right", net: near.net },
      { number: far.number, name: far.name, x: farX, y, side: dir > 0 ? "right" : "left", net: far.net },
    ],
  };
}

function bodyHeight(kind: SymbolKind): number {
  if (kind === "capacitor") return 14;
  if (kind === "led" || kind === "diode") return 12;
  return 10;
}

/** A small part drawn standing up, centered on (cx, cy): pin `top` up, `bottom` down. */
function standingSymbol(part: NetlistPart, kind: SymbolKind, top: NetlistPin | null, bottom: NetlistPin | null, cx: number, cy: number): LaidOutSymbol {
  if (!top) {
    // No pins at all (a plain mounting hole).
    return { ref: part.ref, value: part.value, kind, x: cx - 6, y: cy - 6, width: 12, height: 12, pins: [] };
  }
  if (!bottom) {
    // One pin (a test point, a mounting hole's pad): a ring with its pin hanging down.
    return {
      ref: part.ref,
      value: part.value,
      kind,
      x: cx - 6,
      y: cy - 6,
      width: 12,
      height: 12,
      pins: [{ number: top.number, name: top.name, x: cx, y: cy + 20, side: "down", net: top.net }],
    };
  }
  const h = bodyHeight(kind);
  return {
    ref: part.ref,
    value: part.value,
    kind,
    x: cx - h / 2,
    y: cy - 15,
    width: h,
    height: 30,
    pins: [
      { number: top.number, name: top.name, x: cx, y: cy - SCH.smallSpan / 2, side: "up", net: top.net },
      { number: bottom.number, name: bottom.name, x: cx, y: cy + SCH.smallSpan / 2, side: "down", net: bottom.net },
    ],
  };
}

/** Which way up a standing part goes: supplies up, ground down, an LED's anode up. */
function standingOrder(ctx: Ctx, part: NetlistPart, kind: SymbolKind): [NetlistPin, NetlistPin] {
  const [a, b] = part.pins as [NetlistPin, NetlistPin];
  const rank = (p: NetlistPin) => {
    const net = netOf(ctx, p);
    if (net?.power) return isGroundName(net.name) ? 2 : 0;
    return 1;
  };
  if (rank(a) !== rank(b)) return rank(a) < rank(b) ? [a, b] : [b, a];
  if (kind === "led" || kind === "diode") {
    const anode = part.pins.find((p) => /^(A|anode)$/i.test(p.name ?? "")) ?? b;
    return anode === a ? [a, b] : [b, a];
  }
  return [a, b];
}

/** A small part's reference and value, side by side over it when it lies across. */
function acrossTextWidth(ref: string, value?: string): number {
  return schematicTextWidth(ref, SCH.text) + (value ? schematicTextWidth(value, SCH.text) + 6 : 0);
}

/** How far under its center line a part lying across reaches (an LED's light arrows). */
function acrossBottom(kind: SymbolKind): number {
  return kind === "led" ? 14 : 8;
}

/**
 * The boxes a symbol takes with its pins and text: what placement keeps apart. A part lying
 * across has two, its body with its pins and its text over them.
 */
export function symbolBoxes(s: SchematicSymbol & { kind?: SymbolKind }): Box[] {
  const kind = s.kind ?? "box";
  const cx = s.x + s.width / 2;
  const cy = s.y + s.height / 2;
  const refW = schematicTextWidth(s.ref, SCH.text);
  const valueW = s.value ? schematicTextWidth(s.value, SCH.text) : 0;
  if (!isSmallKind(kind)) {
    const xs = [s.x, s.x + s.width, ...s.pins.map((p) => p.x)];
    const ys = [s.y, s.y + s.height, ...s.pins.map((p) => p.y)];
    // Top and bottom pins' numbers sit right of their lines.
    const numbers = s.pins
      .filter((p) => p.side === "up" || p.side === "down")
      .map((p) => ({ minX: p.x, minY: Math.min(p.y, s.y + (p.side === "up" ? 0 : s.height)), maxX: p.x + 3 + schematicTextWidth(p.number, SCH.smallText), maxY: Math.max(p.y, s.y + (p.side === "up" ? 0 : s.height)) }));
    return [{ minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) }, ...numbers];
  }
  if (s.pins.length <= 1) {
    // A ring (a mounting hole, a test point), its pin hanging down when it has one.
    const textBottom = s.value ? cy + 18 : cy + 6;
    return [{ minX: s.x - 1, minY: Math.min(s.y - 1, cy - 6), maxX: cx + 10 + Math.max(refW, valueW), maxY: Math.max(s.pins[0]?.y ?? 0, s.y + s.height + 1, textBottom) }];
  }
  const across = s.pins.every((p) => p.side === "left" || p.side === "right");
  if (across) {
    const xs = s.pins.map((p) => p.x);
    const mid = (Math.max(...xs) + Math.min(...xs)) / 2;
    const half = acrossTextWidth(s.ref, s.value) / 2 + 2;
    return [
      { minX: Math.min(...xs), minY: cy - 8, maxX: Math.max(...xs), maxY: cy + acrossBottom(kind) },
      { minX: mid - half, minY: cy - 19, maxX: mid + half, maxY: cy - 9 },
    ];
  }
  const ys = s.pins.map((p) => p.y);
  const arrows = kind === "led" ? 14 : 8;
  return [{ minX: cx - arrows, minY: Math.min(...ys), maxX: cx + 10 + Math.max(refW, valueW), maxY: Math.max(...ys) }];
}

/** All of a symbol's boxes as one. */
export function symbolBox(s: SchematicSymbol & { kind?: SymbolKind }): Box {
  return unionBox(symbolBoxes(s));
}

/** Where a pin's label goes: power symbols for power nets, a flag for the rest. */
function pinLabel(ctx: Ctx, out: Builder, pin: SymPin) {
  if (!pin.net) return;
  out.label(pin.net, pin.x, pin.y, pin.side, isPowerNet(ctx, pin.net));
}

// ---------------------------------------------------------------------------------------------
// Inline chains beside a box's pins

function chainFrom(ctx: Ctx, ref: string, pin: NetlistPin): ChainLink[] | null {
  const links: ChainLink[] = [];
  let prevRef = ref;
  let prevPin = pin.number;
  let netName = pin.net;
  while (netName && links.length < 3) {
    const net = ctx.nets.get(netName);
    if (!net || net.power || net.pins.length !== 2) break;
    const other = net.pins.find((p) => !(p.ref === prevRef && p.pin === prevPin));
    if (!other || other.ref === prevRef) break;
    const part = ctx.small.get(other.ref);
    if (!part || part.pins.length !== 2 || ctx.used.has(part.ref) || links.some((l) => l.part.ref === part.ref)) break;
    const near = part.pins.find((p) => p.number === other.pin)!;
    const far = part.pins.find((p) => p !== near)!;
    links.push({ part, near, far });
    prevRef = part.ref;
    prevPin = far.number;
    netName = far.net;
  }
  return links.length ? links : null;
}

const CHAIN_TOP = 19;

/** The wire before each part of a chain: long enough that neighbors' text never meets. */
function chainWires(links: ChainLink[]): number[] {
  const half = links.map((l) => acrossTextWidth(l.part.ref, l.part.value) / 2 + 2);
  return links.map((_, i) => {
    // The first part's text stays clear of the box's pin; the others clear the part before.
    const need = i === 0 ? half[0]! - SCH.smallSpan / 2 + 4 : half[i - 1]! + half[i]! + 6 - SCH.smallSpan;
    return Math.max(SCH.wire, ceilTo(need, SCH.grid));
  });
}

function farLabelLength(ctx: Ctx, net: string | null): number {
  if (!net) return 8;
  const b = labelBox({ net, x: 0, y: 0, side: "right", power: isPowerNet(ctx, net) });
  return b.maxX - b.minX;
}

/** Lays one side's labels and inline parts out in columns, so no two overlap and every wire runs clear. */
function layoutSide(ctx: Ctx, out: Builder, ref: string, pins: SymPin[], dir: 1 | -1) {
  const items: SideItem[] = [];
  const blocked = (column: number, top: number, bottom: number) => items.some((it) => it.column === column && it.top < bottom && top < it.bottom);
  const crosses = (column: number, y: number) => items.some((it) => it.column < column && it.top <= y && y <= it.bottom);

  for (const pin of pins) {
    const y = pin.y;
    if (!pin.net) {
      items.push({ y, top: y - 4, bottom: y + 4, column: 0, length: 8, draw: () => {} });
      continue;
    }
    const links = chainFrom(ctx, ref, { number: pin.number, name: pin.name, net: pin.net });
    if (links) {
      const wires = chainWires(links);
      const length = wires.reduce((sum, w) => sum + w + SCH.smallSpan, 0) + farLabelLength(ctx, links[links.length - 1]!.far.net);
      const bottom = Math.max(...links.map((l) => acrossBottom(symbolKind(l.part))));
      let column = -1;
      for (let c = 0; c < 3; c++) {
        if (!blocked(c, y - CHAIN_TOP, y + bottom) && !crosses(c, y)) {
          column = c;
          break;
        }
      }
      if (column >= 0) {
        for (const l of links) ctx.used.add(l.part.ref);
        items.push({
          y,
          top: y - CHAIN_TOP,
          bottom: y + bottom,
          column,
          length,
          draw(start, b) {
            let from: Point = [pin.x, y];
            let netName = pin.net!;
            let cursor = pin.x + dir * start;
            links.forEach((l, i) => {
              cursor += dir * wires[i]!;
              const sym = inlineSymbol(l.part, symbolKind(l.part), l.near, l.far, cursor, y, dir);
              b.wire(netName, [from, [cursor, y]]);
              b.symbol(sym);
              cursor += dir * SCH.smallSpan;
              from = [cursor, y];
              netName = l.far.net ?? "";
            });
            const farPin = { ...links[links.length - 1]!.far, x: from[0], y, side: (dir > 0 ? "right" : "left") as SchematicSide };
            pinLabel(ctx, b, farPin);
          },
        });
        continue;
      }
    }
    const power = isPowerNet(ctx, pin.net);
    const half = power ? 8 : 6;
    const box = labelBox({ net: pin.net, x: 0, y: 0, side: "right", power });
    items.push({ y, top: y - half, bottom: y + half, column: 0, length: box.maxX, draw: (_start, b) => pinLabel(ctx, b, pin) });
  }

  const columns = Math.max(0, ...items.map((it) => it.column + 1));
  let start = 0;
  for (let c = 0; c < columns; c++) {
    const inColumn = items.filter((it) => it.column === c);
    for (const it of inColumn) it.draw(start, out);
    const width = Math.max(0, ...inColumn.map((it) => it.length));
    start = ceilTo(start + width + SCH.wire, SCH.grid);
  }
}

/** Joins top (or bottom) pins on one net with a wire under a single symbol; labels the rest. */
function layoutEdge(ctx: Ctx, out: Builder, pins: SymPin[]) {
  let i = 0;
  while (i < pins.length) {
    const pin = pins[i]!;
    let j = i + 1;
    while (j < pins.length && pin.net && pins[j]!.net === pin.net) j++;
    const group = pins.slice(i, j);
    if (group.length > 1) out.wire(pin.net!, group.map((p) => [p.x, p.y] as Point));
    pinLabel(ctx, out, pin);
    i = j;
  }
}

// ---------------------------------------------------------------------------------------------
// The sheet

interface Cluster {
  main: NetlistPart | null;
  /** Groups of small parts that share signal nets, each laid out together. */
  loose: NetlistPart[][];
  builder: Builder;
}

/** Packs the clusters in rows of at most `limit` units: which start a new row, and the sheet's size. */
function shelf(boxes: Box[], limit: number): { breaks: boolean[]; width: number; height: number } {
  let x = 0;
  let y = 0;
  let row = 0;
  let width = 0;
  const breaks = boxes.map((b) => {
    const w = b.maxX - b.minX;
    const h = b.maxY - b.minY;
    const wrap = x > 0 && x + w > limit;
    if (wrap) {
      y += row + SCH.clusterGap;
      x = 0;
      row = 0;
    }
    width = Math.max(width, x + w);
    x += ceilTo(w + SCH.clusterGap, SCH.grid);
    row = Math.max(row, h);
    return wrap;
  });
  return { breaks, width, height: y + row };
}

/** Where the rows break: the packing closest to a 16:10 landscape sheet (ties: the smaller sheet). */
function bestRows(boxes: Box[]): boolean[] {
  if (!boxes.length) return [];
  const widest = Math.max(...boxes.map((b) => b.maxX - b.minX));
  const total = boxes.reduce((sum, b) => sum + ceilTo(b.maxX - b.minX + SCH.clusterGap, SCH.grid), 0);
  let best = shelf(boxes, widest).breaks;
  let bestScore = Infinity;
  const steps = 24;
  for (let i = 0; i <= steps; i++) {
    const { breaks, width, height } = shelf(boxes, widest + ((total - widest) * i) / steps);
    const score = Math.abs(Math.log(width / Math.max(height, 1) / 1.6)) + (width * height) / 1e9;
    if (score < bestScore - 1e-9) {
      bestScore = score;
      best = breaks;
    }
  }
  return best;
}

/**
 * A group of loose small parts as pieces to set in a row: two-pin parts joined one to the next by
 * nets of their own (a resistor feeding an LED) stand in a column wired together, supplies at the
 * top and ground at the bottom; the rest stand alone. Each pin left open gets its label.
 */
function loosePieces(ctx: Ctx, group: NetlistPart[]): Builder[] {
  const inGroup = new Map(group.filter((p) => p.pins.length === 2).map((p) => [p.ref, p] as const));
  const links = new Map<string, { ref: string; net: string; pin: string; otherPin: string }[]>();
  for (const p of inGroup.values()) {
    const list: { ref: string; net: string; pin: string; otherPin: string }[] = [];
    for (const pin of p.pins) {
      const net = pin.net ? ctx.nets.get(pin.net) : undefined;
      if (!net || net.power || net.pins.length !== 2) continue;
      const other = net.pins.find((x) => !(x.ref === p.ref && x.pin === pin.number));
      if (!other || other.ref === p.ref || !inGroup.has(other.ref)) continue;
      list.push({ ref: other.ref, net: net.name, pin: pin.number, otherPin: other.pin });
    }
    links.set(p.ref, list);
  }
  const walk = (from: string): string[] => {
    const path = [from];
    for (;;) {
      const next = (links.get(path[path.length - 1]!) ?? []).find((l) => !path.includes(l.ref));
      if (!next || path.length >= 4) return path;
      path.push(next.ref);
    }
  };
  const done = new Set<string>();
  const pieces: Builder[] = [];
  for (const p of group) {
    if (done.has(p.ref)) continue;
    const kind = symbolKind(p);
    if (!links.get(p.ref)?.length) {
      done.add(p.ref);
      const piece = new Builder();
      const [top, bottom] = p.pins.length === 2 ? standingOrder(ctx, p, kind) : [p.pins[0] ?? null, null];
      const sym = standingSymbol(p, kind, top, bottom, 0, 0);
      piece.symbol(sym);
      for (const pin of sym.pins) pinLabel(ctx, piece, pin);
      pieces.push(piece);
      continue;
    }
    // The whole chain, from one end to the other.
    let chain = walk(walk(p.ref).pop()!).filter((ref) => !done.has(ref));
    for (const ref of chain) done.add(ref);
    // Each part's pin toward the next one.
    const toward = (i: number) => links.get(chain[i]!)!.find((l) => l.ref === chain[i + 1])!;
    const freeEnd = (i: number, neighbor: string | undefined) => {
      const part = inGroup.get(chain[i]!)!;
      const used = neighbor ? links.get(chain[i]!)!.find((l) => l.ref === neighbor)?.pin : undefined;
      return part.pins.find((pin) => pin.number !== used)!;
    };
    const rank = (pin: NetlistPin) => {
      const net = netOf(ctx, pin);
      return net?.power ? (isGroundName(net.name) ? 2 : 0) : 1;
    };
    if (rank(freeEnd(0, chain[1])) > rank(freeEnd(chain.length - 1, chain[chain.length - 2]))) chain = chain.reverse();
    const piece = new Builder();
    const step = SCH.smallSpan + SCH.wire;
    chain.forEach((ref, i) => {
      const part = inGroup.get(ref)!;
      const down = i < chain.length - 1 ? part.pins.find((pin) => pin.number === toward(i).pin)! : freeEnd(i, chain[i - 1]);
      const up = part.pins.find((pin) => pin !== down)!;
      const sym = standingSymbol(part, symbolKind(part), up, down, 0, i * step);
      piece.symbol(sym);
      if (i === 0) pinLabel(ctx, piece, sym.pins[0]!);
      if (i === chain.length - 1) pinLabel(ctx, piece, sym.pins[1]!);
      else piece.wire(down.net!, [[0, i * step + SCH.smallSpan / 2], [0, (i + 1) * step - SCH.smallSpan / 2]]);
    });
    pieces.push(piece);
  }
  return pieces;
}

/** Parts with no connected pin: mounting holes, an unconnected test point. */
const isMechanical = (p: NetlistPart) => p.pins.every((pin) => !pin.net);

/** The mechanical parts in rows under a caption, with no wires and no labels. Its top left is (0, 0). */
function layoutMechanical(ctx: Ctx, parts: NetlistPart[], rowWidth: number): Builder {
  const out = new Builder();
  out.boxes.push({ minX: 0, minY: 0, maxX: schematicTextWidth("Mechanical", SCH.text), maxY: 12 });
  let x = 0;
  let rowTop = GROUP_CAPTION;
  let rowHeight = 0;
  for (const p of parts) {
    const kind = symbolKind(p);
    const piece = new Builder();
    if (isSmallKind(kind)) {
      const [top, bottom] = p.pins.length === 2 ? standingOrder(ctx, p, kind) : [p.pins[0] ?? null, null];
      piece.symbol(standingSymbol(p, kind, top, bottom, 0, 0));
    } else piece.symbol(layoutBox(ctx, p, kind).symbol);
    const pb = piece.bbox();
    const w = pb.maxX - pb.minX;
    if (x > 0 && x + w > rowWidth) {
      x = 0;
      rowTop += rowHeight + 20;
      rowHeight = 0;
    }
    const dx = ceilTo(x - pb.minX, SCH.grid);
    const dy = ceilTo(rowTop - pb.minY, SCH.grid);
    piece.moveInto(out, dx, dy);
    x = dx + pb.maxX + 30;
    rowHeight = Math.max(rowHeight, dy + pb.maxY - rowTop);
  }
  return out;
}

export function layoutSchematic(netlist: Netlist): LaidOutSchematic {
  const mechanical = netlist.parts.filter(isMechanical);
  const parts = netlist.parts.filter((p) => !isMechanical(p));
  const ctx: Ctx = { nets: new Map(netlist.nets.map((n) => [n.name, n])), small: new Map(), used: new Set() };
  const mains: NetlistPart[] = [];
  for (const p of parts) {
    const kind = symbolKind(p);
    if (isSmallKind(kind) && p.pins.length <= 2) ctx.small.set(p.ref, p);
    else mains.push(p);
  }

  // Boxes first, with the parts wired in line beside them.
  const clusters: Cluster[] = mains.map((main) => {
    const b = new Builder();
    const { symbol, bySide } = layoutBox(ctx, main, symbolKind(main));
    b.symbol(symbol);
    layoutSide(ctx, b, main.ref, bySide.left, -1);
    layoutSide(ctx, b, main.ref, bySide.right, 1);
    layoutEdge(ctx, b, bySide.up);
    layoutEdge(ctx, b, bySide.down);
    return { main, loose: [], builder: b };
  });

  // The other small parts group by the signal nets they share (an LED and its resistor), then
  // each group goes with the box it shares the most nets with: signals count more than power,
  // and chips more than connectors. Groups that share nothing with a box stand on their own.
  const loose = [...ctx.small.values()].filter((p) => !ctx.used.has(p.ref));
  const groupOfNet = new Map<string, number>();
  const groups: NetlistPart[][] = [];
  for (const p of loose) {
    const nets = p.pins.map((x) => x.net).filter((n): n is string => !!n && !isPowerNet(ctx, n));
    const found = [...new Set(nets.map((n) => groupOfNet.get(n)).filter((g): g is number => g !== undefined))].sort((a, b) => a - b);
    const g = found.length ? found[0]! : groups.push([]) - 1;
    for (const other of found.slice(1)) {
      groups[g]!.push(...groups[other]!);
      for (const [n, v] of groupOfNet) if (v === other) groupOfNet.set(n, g);
      groups[other] = [];
    }
    groups[g]!.push(p);
    for (const n of nets) groupOfNet.set(n, g);
  }
  for (const list of groups) {
    if (!list.length) continue;
    list.sort((a, b) => loose.indexOf(a) - loose.indexOf(b));
    const nets = new Set(list.flatMap((p) => p.pins.map((x) => x.net)).filter((n): n is string => !!n));
    let best = -1;
    let bestScore = 0;
    mains.forEach((m, i) => {
      let score = 0;
      for (const n of nets) if (m.pins.some((mp) => mp.net === n)) score += isPowerNet(ctx, n) ? 1 : 3;
      if (symbolKind(m) === "connector") score /= 2;
      if (score > bestScore) {
        bestScore = score;
        best = i;
      }
    });
    if (best >= 0) clusters[best]!.loose.push(list);
    else clusters.push({ main: null, loose: [list], builder: new Builder() });
  }

  // Loose parts in rows under their box.
  for (const c of clusters) {
    if (!c.loose.length) continue;
    const box = c.builder.boxes.length ? c.builder.bbox() : { minX: 0, minY: 0, maxX: 0, maxY: -30 };
    const rowWidth = Math.max(box.maxX - box.minX, 360);
    let x = box.minX;
    let rowTop = box.maxY + 30;
    let rowHeight = 0;
    for (const piece of c.loose.flatMap((group) => loosePieces(ctx, group))) {
      const pb = piece.bbox();
      const w = pb.maxX - pb.minX;
      if (x > box.minX && x + w > box.minX + rowWidth) {
        x = box.minX;
        rowTop += rowHeight + 20;
        rowHeight = 0;
      }
      // Pins stay on the grid.
      const dx = ceilTo(x - pb.minX, SCH.grid);
      const dy = ceilTo(rowTop - pb.minY, SCH.grid);
      piece.moveInto(c.builder, dx, dy);
      x = dx + pb.maxX + 20;
      rowHeight = Math.max(rowHeight, dy + pb.maxY - rowTop);
    }
  }

  // Clusters in rows, in the circuit's order, as wide as makes a landscape sheet.
  const sized = clusters.map((c) => ({ c, box: c.builder.bbox() }));
  const breaks = bestRows(sized.map(({ box }) => box));
  const sheet = new Builder();
  let x = SCH.margin;
  let y = SCH.margin;
  let rowHeight = 0;
  for (const [i, { c, box }] of sized.entries()) {
    if (breaks[i]) {
      x = SCH.margin;
      y += rowHeight + SCH.clusterGap;
      rowHeight = 0;
    }
    const dx = ceilTo(x - box.minX, SCH.grid);
    const dy = ceilTo(y - box.minY, SCH.grid);
    c.builder.moveInto(sheet, dx, dy);
    x = dx + box.maxX + SCH.clusterGap;
    rowHeight = Math.max(rowHeight, dy + box.maxY - y);
  }

  // Mechanical parts last, in a row of their own under everything else.
  const captioned: SchematicGroup[] = [];
  if (mechanical.length) {
    const group = layoutMechanical(ctx, mechanical, Math.max(sheet.boxes.length ? sheet.bbox().maxX - SCH.margin : 0, 360));
    const box = group.bbox();
    const top = sheet.boxes.length ? sheet.bbox().maxY + SCH.clusterGap : SCH.margin;
    const dx = ceilTo(SCH.margin - box.minX, SCH.grid);
    const dy = ceilTo(top - box.minY, SCH.grid);
    group.moveInto(sheet, dx, dy);
    captioned.push({ name: "Mechanical", minX: box.minX + dx, minY: box.minY + dy, maxX: box.maxX + dx, maxY: box.maxY + dy });
  }

  const all = sheet.bbox();
  return {
    width: ceilTo(Math.max(all.maxX, 0) + SCH.margin, SCH.grid),
    height: ceilTo(Math.max(all.maxY, 0) + SCH.margin, SCH.grid),
    symbols: sheet.symbols,
    wires: sheet.wires,
    labels: sheet.labels,
    groups: captioned,
  };
}
