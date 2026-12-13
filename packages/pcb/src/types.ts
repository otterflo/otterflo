/*
 * The shapes every part of @otterflo/pcb shares: the files' JSON (layout.json), the netlist a
 * circuit builds, the compiled board, checks and the runtime's results. Millimeters, origin at the
 * board's bottom left, +y up, rotation in degrees counterclockwise.
 */

export type Point = [number, number];

export type Severity = "error" | "warning" | "info";

/** Where a check points: a spot on the board (`x`, `y`) or a part (the CAD form, unused here). */
export type CheckAt =
  | { part?: string; point?: [number, number, number] }
  | { x: number; y: number; layer?: string; ref?: string; net?: string };

export type Check = { id: string; severity: Severity; message: string; at?: CheckAt };

export type BuildError = { message: string; line?: number; column?: number; file: string };

export type Side = "top" | "bottom";
export type CopperLayer = "top" | "bottom";

// ---------------------------------------------------------------------------------------------
// layout.json

export type BoardOutline = { width: number; height: number; cornerRadius?: number } | Point[];

export interface Rules {
  /** Copper to copper of different nets. */
  clearance: number;
  /** Width of new tracks (the router's). */
  trackWidth: number;
  /** The narrowest track allowed. */
  minTrackWidth: number;
  viaDiameter: number;
  viaDrill: number;
  /** The smallest drill allowed. */
  minHole: number;
  /** Copper to the board's edge. */
  edgeClearance: number;
  /** Solder mask opening beyond each pad. */
  maskMargin: number;
  /** Silkscreen line width. */
  silkWidth: number;
  /** Track width per net, for nets that carry current (`{ "GND": 0.4 }`). */
  netWidths: Record<string, number>;
}

export interface Placement {
  x: number;
  y: number;
  rotation?: number;
  side?: Side;
  /** The router and drags leave a locked part where it is. */
  locked?: boolean;
}

export interface LayoutTrack {
  net: string;
  layer: CopperLayer;
  width?: number;
  points: Point[];
  /** The router never rips up a locked track. */
  locked?: boolean;
}

export interface LayoutVia {
  net: string;
  x: number;
  y: number;
  diameter?: number;
  drill?: number;
  locked?: boolean;
}

export interface LayoutZone {
  net: string;
  layer: CopperLayer;
  /** "board" fills the whole board; or a polygon. */
  outline: "board" | Point[];
}

export interface Keepout {
  /** Which copper it keeps tracks and vias off. Default both. */
  layer?: CopperLayer | "both";
  /** A rectangle (x, y is its bottom left) or a polygon. */
  rect?: { x: number; y: number; width: number; height: number };
  polygon?: Point[];
  /** Also keep vias out (default true). */
  vias?: boolean;
}

export interface Layout {
  board: { outline: BoardOutline; layers: number; thickness: number };
  rules: Rules;
  placements: Record<string, Placement>;
  tracks: LayoutTrack[];
  vias: LayoutVia[];
  zones: LayoutZone[];
  keepouts: Keepout[];
  /** Anything else in the file, kept on write. */
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------------------------
// Footprints

export type PadShape = "rect" | "roundrect" | "circle" | "oval";

/** A pad in the footprint's own frame (top side, unrotated). */
export interface PadDef {
  number: string;
  x: number;
  y: number;
  width: number;
  height: number;
  shape: PadShape;
  /** Corner radius as a share of the smaller side, for roundrect (IPC's 25%). */
  cornerRatio?: number;
  /** Through-hole when set. */
  drill?: number;
  /** A hole without copper (mounting holes): width and height are then the drill. */
  plated?: boolean;
  /** A pad with no copper at all (a non-plated hole). */
  npth?: boolean;
}

export type SilkItem =
  | { kind: "line"; points: Point[]; width: number; closed?: boolean }
  | { kind: "circle"; center: Point; radius: number; width: number; fill?: boolean }
  | { kind: "text"; text: string; at: Point; size: number; width: number; rotation: number; ref?: boolean };

export interface FootprintDef {
  name: string;
  family: string;
  description: string;
  pads: PadDef[];
  /** Pad names the package gives its pins (LED: 1 K, 2 A), used when the part names none. */
  pinNames?: Record<string, string>;
  /** Extra names a pin answers to ("EP" for an exposed pad). */
  pinAliases?: Record<string, string>;
  /** Keep-clear rectangle around the part. */
  courtyard: { minX: number; minY: number; maxX: number; maxY: number };
  /** The body outline (assembly drawing), for views. */
  body: { minX: number; minY: number; maxX: number; maxY: number; round?: boolean };
  silk: SilkItem[];
  /** Where the reference designator goes. */
  refAt: Point;
  /** Through-hole parts' courtyards block both sides. */
  throughHole: boolean;
}

// ---------------------------------------------------------------------------------------------
// The netlist a circuit builds

export interface NetlistPin {
  number: string;
  name?: string;
  net: string | null;
}

export interface NetlistPart {
  ref: string;
  footprint: string;
  value?: string;
  mpn?: string;
  description?: string;
  datasheet?: string;
  /** Leave the part off the BOM and pick-and-place (mounting holes, test points by default). */
  dnp?: boolean;
  pins: NetlistPin[];
}

export interface NetlistNet {
  name: string;
  power: boolean;
  pins: { ref: string; pin: string }[];
}

export interface Netlist {
  parts: NetlistPart[];
  nets: NetlistNet[];
}

// ---------------------------------------------------------------------------------------------
// The compiled board (board coordinates)

export interface BoardPad {
  ref: string;
  number: string;
  name?: string;
  net: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Board rotation of the pad, degrees counterclockwise. */
  rotation: number;
  shape: PadShape;
  cornerRadius: number;
  drill?: number;
  plated: boolean;
  /** Copper layers it has (none for a non-plated hole). */
  layers: CopperLayer[];
  side: Side;
}

export interface BoardPart {
  ref: string;
  value?: string;
  footprint: string;
  mpn?: string;
  placed: boolean;
  x: number;
  y: number;
  rotation: number;
  side: Side;
  locked: boolean;
  /** The courtyard as a polygon in board coordinates. */
  courtyard: Point[];
  /** The body outline in board coordinates. */
  body: Point[];
  /** Indices into Board.pads. */
  pads: number[];
  bbox: Box;
  throughHole: boolean;
}

export interface BoardSilk {
  layer: Side;
  ref?: string;
  item: SilkItem;
}

export interface BoardTrack {
  net: string;
  layer: CopperLayer;
  width: number;
  points: Point[];
  locked: boolean;
  /** Its index in layout.json's tracks. */
  index: number;
}

export interface BoardVia {
  net: string;
  x: number;
  y: number;
  diameter: number;
  drill: number;
  locked: boolean;
  index: number;
}

export interface BoardZone {
  net: string;
  layer: CopperLayer;
  outline: Point[];
}

export interface RatsLine {
  net: string;
  from: Point;
  to: Point;
}

export type Box = { minX: number; minY: number; maxX: number; maxY: number };

export interface Board {
  outline: Point[];
  bbox: Box;
  width: number;
  height: number;
  thickness: number;
  layers: number;
  rules: Rules;
  parts: BoardPart[];
  pads: BoardPad[];
  tracks: BoardTrack[];
  vias: BoardVia[];
  zones: BoardZone[];
  keepouts: { layer: CopperLayer | "both"; polygon: Point[]; vias: boolean }[];
  silk: BoardSilk[];
  ratsnest: RatsLine[];
}

export interface PcbStats {
  parts: number;
  nets: number;
  placed: number;
  /** Connections still missing (ratsnest lines). */
  unrouted: number;
  /** Share of connections routed, 0 to 100. */
  routedPercent: number;
  connections: number;
}

export type PcbResult =
  | { ok: true; netlist: Netlist; board: Board; checks: Check[]; stats: PcbStats; logs: string[] }
  | { ok: false; error: BuildError; logs: string[] };

export interface RouteResult {
  layout: Layout;
  /** Connections the router made, and those it couldn't. */
  routed: number;
  failed: { net: string; from: string; to: string }[];
  ms: number;
  timedOut: boolean;
}

// ---------------------------------------------------------------------------------------------
// The generated schematic (not an editor): symbols with labeled pins, short wires, net labels

export type SchematicSide = "left" | "right" | "up" | "down";

export interface SchematicSymbol {
  ref: string;
  value?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  pins: { number: string; name?: string; x: number; y: number; side: SchematicSide; net: string | null }[];
}

export interface Schematic {
  width: number;
  height: number;
  symbols: SchematicSymbol[];
  wires: { net: string; points: Point[] }[];
  labels: { net: string; x: number; y: number; side: SchematicSide; power: boolean }[];
}
