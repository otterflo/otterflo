import { textStrokes } from "../font.js";
import { rotatePoint } from "../geometry.js";
import { boardHoles } from "../fab/excellon.js";
import { plotCopper, plotSilk, type CopperPlot, type PlotOp, type Prim } from "../fab/plot.js";
import type { Board, Box, Point, Side } from "../types.js";
import { encodePng } from "./png.js";
import { capsule, circle, counterclockwise, fill, hex, Image, Layer, stroke, type RGB } from "./raster.js";

/*
 * The board as a PNG, drawn from the same plotting operations as the Gerbers (zone fills,
 * silkscreen clipped at the pads), so the picture is what the fab gets. `board` shows both sides
 * with the top over the bottom, `top` the top alone, `bottom` the bottom alone seen from below
 * (mirrored left to right). In `board` and `top`, unplaced parts are drawn faded where the board
 * view parks them, and missing connections as thin yellow lines.
 */

export type BoardView = "board" | "top" | "bottom";

export interface BoardRenderOptions {
  view: BoardView;
  /** Pixels per millimeter. Default: the longest side near 1600 px, between 4 and 40. */
  pxPerMm?: number;
  theme?: "light" | "dark";
}

export interface Palette {
  page: RGB;
  board: RGB;
  edge: RGB;
  top: RGB;
  bottom: RGB;
  pad: RGB;
  padBack: RGB;
  via: RGB;
  silk: RGB;
  rats: RGB;
  hole: RGB;
}

export const PALETTES: Record<"light" | "dark", Palette> = {
  dark: {
    page: hex("#111315"),
    board: hex("#14261d"),
    edge: hex("#6f8a7c"),
    top: hex("#e0683c"),
    bottom: hex("#4a8ae0"),
    pad: hex("#e6bc52"),
    padBack: hex("#9c8448"),
    via: hex("#c3c8ce"),
    silk: hex("#f5f5f0"),
    rats: hex("#f7e36a"),
    hole: hex("#0a0b0c"),
  },
  light: {
    page: hex("#eceeec"),
    board: hex("#173024"),
    edge: hex("#3f5a4c"),
    top: hex("#e0683c"),
    bottom: hex("#4a8ae0"),
    pad: hex("#e6bc52"),
    padBack: hex("#9c8448"),
    via: hex("#c3c8ce"),
    silk: hex("#f5f5f0"),
    rats: hex("#f7e36a"),
    hole: hex("#eceeec"),
  },
};

const MARGIN = 2;

/** Pad outline in millimeters (shapes from the plotting model), counterclockwise. */
function padContour(p: Extract<Prim, { kind: "pad" }>, tol: number): Point[] {
  const { x, y, width: w, height: h, rotation } = p;
  const place = (pts: Point[]) =>
    pts.map((q) => {
      const [rx, ry] = rotatePoint(q, rotation);
      return [rx + x, ry + y] as Point;
    });
  if (p.shape === "circle") return circle(x, y, Math.max(w, h) / 2, tol);
  if (p.shape === "oval") {
    const r = Math.min(w, h) / 2;
    const half = Math.max(w, h) / 2 - r;
    const end: Point = w >= h ? [half, 0] : [0, half];
    return place(capsule([-end[0], -end[1]], end, r, tol));
  }
  const r = p.shape === "roundrect" ? Math.min(p.cornerRadius, w / 2, h / 2) : 0;
  if (r <= 1e-6) {
    return place([
      [-w / 2, -h / 2],
      [w / 2, -h / 2],
      [w / 2, h / 2],
      [-w / 2, h / 2],
    ]);
  }
  const out: Point[] = [];
  const quarter = Math.max(2, Math.ceil(circle(0, 0, r, tol).length / 4));
  const corners: [number, number, number][] = [
    [w / 2 - r, -h / 2 + r, -90],
    [w / 2 - r, h / 2 - r, 0],
    [-w / 2 + r, h / 2 - r, 90],
    [-w / 2 + r, -h / 2 + r, 180],
  ];
  for (const [cx, cy, start] of corners) {
    for (let i = 0; i <= quarter; i++) {
      const a = ((start + (90 * i) / quarter) * Math.PI) / 180;
      out.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
    }
  }
  return place(out);
}

/** A primitive's polygons in millimeters, counterclockwise. */
export function primContours(prim: Prim, tol: number): Point[][] {
  if (prim.kind === "pad") return [padContour(prim, tol)];
  if (prim.kind === "circle") return [circle(prim.x, prim.y, prim.diameter / 2, tol)];
  if (prim.kind === "stroke") return stroke(prim.points, prim.width, tol);
  return [counterclockwise(prim.contour)];
}

function grow(box: Box, points: Point[]): Box {
  for (const [x, y] of points) {
    box.minX = Math.min(box.minX, x);
    box.minY = Math.min(box.minY, y);
    box.maxX = Math.max(box.maxX, x);
    box.maxY = Math.max(box.maxY, y);
  }
  return box;
}

/** Faded drawings of the parts that aren't placed yet: pads, silk lines and their references. */
function unplacedOps(board: Board): { pads: PlotOp[]; silk: PlotOp[] } {
  const refs = new Set(board.parts.filter((p) => !p.placed).map((p) => p.ref));
  const pads: Prim[] = board.pads
    .filter((p) => refs.has(p.ref))
    .map((p) => ({ kind: "pad", x: p.x, y: p.y, width: p.width, height: p.height, rotation: p.rotation, shape: p.shape, cornerRadius: p.cornerRadius, fn: "" }));
  const silk: Prim[] = [];
  for (const s of board.silk) {
    if (!s.ref || !refs.has(s.ref)) continue;
    const it = s.item;
    if (it.kind === "line") silk.push({ kind: "stroke", points: it.closed ? [...it.points, it.points[0]!] : it.points, width: it.width, fn: "" });
    else if (it.kind === "circle") silk.push(it.fill ? { kind: "circle", x: it.center[0], y: it.center[1], diameter: 2 * it.radius + it.width, fn: "" } : { kind: "stroke", points: [...circle(it.center[0], it.center[1], it.radius, 0.02), [it.center[0] + it.radius, it.center[1]]], width: it.width, fn: "" });
    else for (const st of textStrokes(it.text, it.at, it.size, it.rotation, false)) silk.push({ kind: "stroke", points: st, width: it.width, fn: "" });
  }
  return { pads: [{ polarity: "dark", prims: pads }], silk: [{ polarity: "dark", prims: silk }] };
}

export function renderBoard(board: Board, options: BoardRenderOptions): Uint8Array {
  const { width, height, rgb } = rasterizeBoard(board, options);
  return encodePng(width, height, rgb);
}

/** The board's pixels (RGB), for tests and other encoders. */
export function rasterizeBoard(board: Board, options: BoardRenderOptions): { width: number; height: number; rgb: Uint8Array; pxPerMm: number; toPixel: (p: Point) => Point } {
  const view = options.view;
  const colors = PALETTES[options.theme ?? "dark"];
  // Unplaced parts sit beside the board, top side up: shown in the top and board views only.
  const showUnplaced = view !== "bottom";
  const extent = grow({ ...board.bbox }, []);
  if (showUnplaced) for (const p of board.parts) if (!p.placed) grow(extent, p.courtyard);
  const w = extent.maxX - extent.minX + 2 * MARGIN;
  const h = extent.maxY - extent.minY + 2 * MARGIN;
  const s = options.pxPerMm ?? Math.min(40, Math.max(4, 1600 / Math.max(w, h)));
  const width = Math.max(1, Math.ceil(w * s));
  const height = Math.max(1, Math.ceil(h * s));
  const mirror = view === "bottom";
  const toPixel = ([x, y]: Point): Point => [mirror ? (extent.maxX + MARGIN - x) * s : (x - extent.minX + MARGIN) * s, (extent.maxY + MARGIN - y) * s];

  const image = new Image(width, height, colors.page);
  // Missing connections join pads mostly on the top; seen from below they'd float without them.
  drawBoard(image, board, { width, height, view, colors, pxPerMm: s, toPixel, unplaced: showUnplaced, ratsnest: view !== "bottom" });
  return { width, height, rgb: image.rgb, pxPerMm: s, toPixel };
}

/** What a drawing paints on: an RGB image over a page, or a transparent canvas that can cut holes. */
export interface Surface {
  paint(layer: Layer, color: RGB, opacity?: number): void;
  erase?(layer: Layer): void;
}

export interface DrawSpec {
  width: number;
  height: number;
  view: BoardView;
  colors: Palette;
  pxPerMm: number;
  /** Board millimeters to pixels (y down). */
  toPixel: (p: Point) => Point;
  /** Unplaced parts, faded where the board parks them. */
  unplaced: boolean;
  /** Missing connections, as thin lines. */
  ratsnest: boolean;
  /**
   * Leave the surface (it must erase) transparent where there is no board: outside the outline and
   * through every hole, so edge lines end up on the board's side of each edge. Without it, holes
   * are painted `colors.hole` and nothing is clipped.
   */
  cut?: boolean;
  /** The board edge's line, in pixels. Default 1.5. */
  edgePx?: number;
  /** Silkscreen text shorter than this many pixels is left out. Default 0 (all of it). */
  minTextPx?: number;
}

/**
 * The board drawn in layers, the same way for every picture: the board, copper (the far side
 * under the near one in the board view), holes, silkscreen, the edge, then unplaced parts and the
 * ratsnest when asked. With `cut`, holes and everything off the board are cut away last.
 */
export function drawBoard(surface: Surface, board: Board, spec: DrawSpec): void {
  const { view, colors, toPixel } = spec;
  const s = spec.pxPerMm;
  const tol = 0.2 / s;
  const layer = new Layer(spec.width, spec.height);
  const cover = (ops: PlotOp[]): boolean => {
    layer.data.fill(0);
    let any = false;
    for (const op of ops) {
      if (!op.prims.length) continue;
      const contours = op.prims.flatMap((prim) => primContours(prim, tol)).map((c) => c.map(toPixel));
      fill(layer, contours, op.polarity);
      any = true;
    }
    return any;
  };
  const draw = (ops: PlotOp[], color: RGB, opacity = 1) => {
    if (cover(ops)) surface.paint(layer, color, opacity);
  };
  const region = (contour: Point[]): PlotOp[] => [{ polarity: "dark", prims: [{ kind: "region", contour, fn: "" }] }];
  const copper = (plot: CopperPlot, side: Side, front: boolean) => {
    const tone = side === "top" ? colors.top : colors.bottom;
    draw(plot.pour, tone, front ? 0.38 : 0.22);
    draw(plot.tracks, tone, front ? 1 : 0.6);
    if (front) draw(plot.vias, colors.via, 1);
    draw(plot.pads, front ? colors.pad : colors.padBack, front ? 1 : 0.7);
  };

  draw(region(board.outline), colors.board);
  const top = plotCopper(board, "top");
  const bottom = plotCopper(board, "bottom");
  if (view === "board") {
    copper(bottom, "bottom", false);
    copper(top, "top", true);
  } else if (view === "top") copper(top, "top", true);
  else copper(bottom, "bottom", true);

  const erase = spec.cut ? surface.erase?.bind(surface) : undefined;
  const drilled = boardHoles(board);
  const holes: Prim[] = drilled.map((hole) => ({ kind: "circle", x: hole.x, y: hole.y, diameter: hole.diameter, fn: "" }));
  if (!erase) draw([{ polarity: "dark", prims: holes }], colors.hole);

  const minText = spec.minTextPx ?? 0;
  const silkBoard = minText > 0 ? { ...board, silk: board.silk.filter((x) => x.item.kind !== "text" || x.item.size * s >= minText) } : board;
  draw(plotSilk(silkBoard, view === "bottom" ? "bottom" : "top"), colors.silk);

  const edgeWidth = (spec.edgePx ?? 1.5) / s;
  const edges: Prim[] = [{ kind: "stroke", points: [...board.outline, board.outline[0]!], width: edgeWidth, fn: "" }];
  if (erase) {
    // A hole without copper is an edge of the board too: cut out, it gets the outline's line, so
    // it reads on whatever shows through. Plated holes and vias have their copper ring.
    for (const hole of drilled) {
      if (!hole.plated) edges.push({ kind: "stroke", points: [...circle(hole.x, hole.y, hole.diameter / 2, tol), [hole.x + hole.diameter / 2, hole.y]], width: edgeWidth, fn: "" });
    }
  }
  draw([{ polarity: "dark", prims: edges }], colors.edge, 0.9);

  if (erase) {
    // The board's material is the outline less its holes; everything else goes.
    cover([
      { polarity: "dark", prims: [{ kind: "region", contour: board.outline, fn: "" }] },
      { polarity: "clear", prims: holes },
    ]);
    for (let i = 0; i < layer.data.length; i++) layer.data[i] = 1 - layer.data[i]!;
    erase(layer);
  }

  if (spec.unplaced) {
    const unplaced = unplacedOps(board);
    draw(unplaced.pads, colors.pad, 0.5);
    draw(unplaced.silk, colors.silk, 0.5);
  }

  if (spec.ratsnest && board.ratsnest.length) {
    draw([{ polarity: "dark", prims: board.ratsnest.map((r) => ({ kind: "stroke", points: [r.from, r.to], width: 1.6 / s, fn: "" })) }], colors.rats, 0.9);
  }
}
