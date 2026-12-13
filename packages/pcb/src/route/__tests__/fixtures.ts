import { runDrc } from "../../checks/drc.js";
import { connectivity } from "../../connectivity.js";
import { boxOf, outlinePolygon, rectPolygon } from "../../geometry.js";
import { DEFAULT_RULES } from "../../layout.js";
import type { Board, BoardPad, BoardPart, Check, CopperLayer, Keepout, Layout, LayoutTrack, LayoutVia, Netlist, PadShape, Rules } from "../../types.js";

/*
 * Hand-built boards for the router's tests: pads where we say, no circuit or footprint library in
 * between, and a rebuild + DRC of the routed result through the core's own checks.
 */

export interface PadSpec {
  ref: string;
  number: string;
  net: string | null;
  x: number;
  y: number;
  /** Default 1 × 1. */
  w?: number;
  h?: number;
  shape?: PadShape;
  /** Through-hole when set. */
  drill?: number;
  /** A hole with no copper (width = the hole). */
  npth?: boolean;
  /** SMD pads only: which side (default top). */
  side?: "top" | "bottom";
}

export interface BoardSpec {
  width: number;
  height: number;
  rules?: Partial<Rules>;
  pads: PadSpec[];
  tracks?: LayoutTrack[];
  vias?: LayoutVia[];
  keepouts?: Keepout[];
}

export interface Fixture {
  board: Board;
  layout: Layout;
  netlist: Netlist;
}

export function makeBoard(spec: BoardSpec): Fixture {
  const rules: Rules = { ...DEFAULT_RULES, netWidths: {}, ...spec.rules };
  const layout: Layout = {
    board: { outline: { width: spec.width, height: spec.height }, layers: 2, thickness: 1.6 },
    rules,
    placements: {},
    tracks: spec.tracks ?? [],
    vias: spec.vias ?? [],
    zones: [],
    keepouts: spec.keepouts ?? [],
  };
  const pads: BoardPad[] = spec.pads.map((p) => {
    const tht = p.drill !== undefined || !!p.npth;
    const side = p.side ?? "top";
    const layers: CopperLayer[] = p.npth ? [] : tht ? ["top", "bottom"] : [side];
    return {
      ref: p.ref,
      number: p.number,
      net: p.npth ? null : p.net,
      x: p.x,
      y: p.y,
      width: p.w ?? 1,
      height: p.h ?? p.w ?? 1,
      rotation: 0,
      shape: p.shape ?? (tht ? "circle" : "rect"),
      cornerRadius: 0,
      drill: p.npth ? (p.w ?? 1) : p.drill,
      plated: tht && !p.npth,
      layers,
      side,
    };
  });
  const refs = [...new Set(pads.map((p) => p.ref))];
  const parts: BoardPart[] = refs.map((ref) => {
    const idx = pads.map((p, i) => (p.ref === ref ? i : -1)).filter((i) => i >= 0);
    const mine = idx.map((i) => pads[i]!);
    const minX = Math.min(...mine.map((p) => p.x - p.width / 2)) - 0.1;
    const maxX = Math.max(...mine.map((p) => p.x + p.width / 2)) + 0.1;
    const minY = Math.min(...mine.map((p) => p.y - p.height / 2)) - 0.1;
    const maxY = Math.max(...mine.map((p) => p.y + p.height / 2)) + 0.1;
    const courtyard = rectPolygon(minX, minY, maxX, maxY);
    const x = (minX + maxX) / 2;
    const y = (minY + maxY) / 2;
    layout.placements[ref] = { x, y };
    return {
      ref,
      footprint: "test",
      placed: true,
      x,
      y,
      rotation: 0,
      side: mine[0]!.side,
      locked: false,
      courtyard,
      body: courtyard,
      pads: idx,
      bbox: boxOf(courtyard),
      throughHole: mine.some((p) => p.drill !== undefined),
    };
  });
  const outline = outlinePolygon(layout.board.outline);
  const board: Board = {
    outline,
    bbox: boxOf(outline),
    width: spec.width,
    height: spec.height,
    thickness: 1.6,
    layers: 2,
    rules,
    parts,
    pads,
    tracks: [],
    vias: [],
    zones: [],
    keepouts: (spec.keepouts ?? []).map((k) => ({
      layer: k.layer ?? "both",
      polygon: k.rect ? rectPolygon(k.rect.x, k.rect.y, k.rect.x + k.rect.width, k.rect.y + k.rect.height) : (k.polygon ?? []),
      vias: k.vias !== false,
    })),
    silk: [],
    ratsnest: [],
  };
  const withCopper = withLayout(board, layout);
  const nets = new Map<string, { ref: string; pin: string }[]>();
  for (const p of pads) {
    if (!p.net) continue;
    if (!nets.has(p.net)) nets.set(p.net, []);
    nets.get(p.net)!.push({ ref: p.ref, pin: p.number });
  }
  const netlist: Netlist = {
    parts: refs.map((ref) => ({ ref, footprint: "test", pins: pads.filter((p) => p.ref === ref).map((p) => ({ number: p.number, net: p.net })) })),
    nets: [...nets].map(([name, pins]) => ({ name, power: false, pins })),
  };
  return { board: withCopper, layout, netlist };
}

/** The board with a layout's tracks and vias, as compile would make it. */
export function withLayout(board: Board, layout: Layout): Board {
  const rules = board.rules;
  const b: Board = {
    ...board,
    tracks: layout.tracks.map((t, index) => ({ net: t.net, layer: t.layer, width: t.width ?? rules.netWidths[t.net] ?? rules.trackWidth, points: t.points, locked: !!t.locked, index })),
    vias: layout.vias.map((v, index) => ({ net: v.net, x: v.x, y: v.y, diameter: v.diameter ?? rules.viaDiameter, drill: v.drill ?? rules.viaDrill, locked: !!v.locked, index })),
  };
  b.ratsnest = connectivity(b).ratsnest;
  return b;
}

/** DRC errors and unrouted connections of a fixture after routing. */
export function checkRouted(fx: Fixture, layout: Layout): { errors: Check[]; unrouted: number } {
  const b = withLayout(fx.board, layout);
  const errors = runDrc(b, fx.netlist).filter((c) => c.severity === "error");
  return { errors, unrouted: connectivity(b).unrouted };
}

/** New tracks and vias the router appended. */
export function added(before: Layout, after: Layout): { tracks: LayoutTrack[]; vias: LayoutVia[] } {
  return { tracks: after.tracks.slice(before.tracks.length), vias: after.vias.slice(before.vias.length) };
}

/** A two-pad SMD part centered at x, y (pads 1 and 2 `pitch` apart along x). */
export function chip(ref: string, x: number, y: number, net1: string | null, net2: string | null, pitch = 1.6, size = 0.9, side: "top" | "bottom" = "top"): PadSpec[] {
  return [
    { ref, number: "1", net: net1, x: x - pitch / 2, y, w: size, h: size, side },
    { ref, number: "2", net: net2, x: x + pitch / 2, y, w: size, h: size, side },
  ];
}
