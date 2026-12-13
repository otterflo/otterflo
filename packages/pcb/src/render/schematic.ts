import { textStrokes } from "../font.js";
import { drawSchematic, type SchematicShape, type ShapeRole, type TextRole } from "../schematic/index.js";
import type { Point, Schematic } from "../types.js";
import { encodePng } from "./png.js";
import { circle, counterclockwise, fill, hex, Image, Layer, stroke, type RGB } from "./raster.js";

/*
 * The generated schematic as a PNG: the shapes `drawSchematic` makes (the same ones the web view
 * draws as SVG) on white or charcoal paper, lines in dark ink, text in our stroke font with
 * lowercase letters as small capitals. Schematic units are a page's (+y down, text about 10 units
 * high); the sheet is scaled so its longest side is near 2000 px.
 */

export interface SchematicRenderOptions {
  theme?: "light" | "dark";
  /** Pixels per schematic unit. Default: the longest side near 2000 px, between 1.6 and 4. */
  scale?: number;
}

interface Ink {
  paper: RGB;
  bodyFill: RGB;
  line: Record<ShapeRole, RGB>;
  text: Record<TextRole, RGB>;
}

const INKS: Record<"light" | "dark", Ink> = {
  light: {
    paper: hex("#ffffff"),
    bodyFill: hex("#f4f5f7"),
    line: { body: hex("#2a2d33"), pin: hex("#2a2d33"), wire: hex("#2563a8"), label: hex("#2a2d33"), "no-connect": hex("#c2412d"), junction: hex("#2563a8") },
    text: { ref: hex("#1d2026"), value: hex("#565c66"), "pin-name": hex("#3a3f48"), "pin-number": hex("#8a909a"), label: hex("#1d2026"), group: hex("#565c66") },
  },
  dark: {
    paper: hex("#1d1f22"),
    bodyFill: hex("#272a2f"),
    line: { body: hex("#d4d7dc"), pin: hex("#d4d7dc"), wire: hex("#6aa8ea"), label: hex("#d4d7dc"), "no-connect": hex("#f07a5f"), junction: hex("#6aa8ea") },
    text: { ref: hex("#eef0f3"), value: hex("#a6acb5"), "pin-name": hex("#c4c8ce"), "pin-number": hex("#7f8690"), label: hex("#eef0f3"), group: hex("#a6acb5") },
  },
};

/** Cap height as a share of the font size the shapes give. */
const CAP = 0.72;
/** Our stroke font's advance and glyph width, as shares of its cap height. */
const ADVANCE = 5.6 / 6;
const SMALL = 0.78;
const LINE_WIDTH = 1.3;

/**
 * Text strokes in schematic coordinates (+y down): capitals at full height, lowercase as small
 * capitals on the same baseline.
 */
export function schematicText(text: string, x: number, y: number, size: number, anchor: "start" | "middle" | "end"): Point[][] {
  const cap = size * CAP;
  const chars = [...text];
  const sizes = chars.map((ch) => (ch !== ch.toUpperCase() ? cap * SMALL : cap));
  const advances = sizes.map((s) => s * ADVANCE);
  const width = advances.reduce((a, b) => a + b, 0) - (chars.length ? (sizes[sizes.length - 1]! * (5.6 - 4)) / 6 : 0);
  let cursor = anchor === "start" ? x : anchor === "end" ? x - width : x - width / 2;
  const baseline = y + cap / 2;
  const out: Point[][] = [];
  chars.forEach((ch, i) => {
    const s = sizes[i]!;
    const glyphWidth = (4 * s) / 6;
    // textStrokes works +y up around a center: build at the origin, then flip into the page.
    for (const st of textStrokes(ch, [0, 0], s)) {
      out.push(st.map(([gx, gy]) => [cursor + glyphWidth / 2 + gx, baseline - s / 2 - gy] as Point));
    }
    cursor += advances[i]!;
  });
  return out;
}

export function renderSchematic(schematic: Schematic, options: SchematicRenderOptions = {}): Uint8Array {
  const { width, height, rgb } = rasterizeSchematic(schematic, options);
  return encodePng(width, height, rgb);
}

export function rasterizeSchematic(schematic: Schematic, options: SchematicRenderOptions = {}): { width: number; height: number; rgb: Uint8Array; scale: number } {
  const ink = INKS[options.theme ?? "light"];
  const sw = Math.max(1, schematic.width);
  const sh = Math.max(1, schematic.height);
  const scale = options.scale ?? Math.min(4, Math.max(1.6, 2000 / Math.max(sw, sh)));
  const width = Math.max(1, Math.ceil(sw * scale));
  const height = Math.max(1, Math.ceil(sh * scale));
  const tol = 0.25 / scale;
  const image = new Image(width, height, ink.paper);
  const layer = new Layer(width, height);
  const px = (c: Point[]) => c.map(([x, y]) => [x * scale, y * scale] as Point);
  const paint = (contours: Point[][], color: RGB) => {
    if (!contours.length) return;
    layer.data.fill(0);
    fill(layer, contours.map((c) => px(counterclockwise(c))));
    image.paint(layer, color);
  };

  const shapes = drawSchematic(schematic);
  // Body fills first, so outlines and text sit on top of them.
  for (const s of shapes) {
    if (s.kind === "line" && s.closed && s.fill && s.role === "body") paint([s.points], ink.bodyFill);
  }
  // Lines and circles grouped by color: one fill per color keeps overlapping strokes even.
  const byColor = new Map<RGB, Point[][]>();
  const add = (color: RGB, contours: Point[][]) => {
    let list = byColor.get(color);
    if (!list) byColor.set(color, (list = []));
    list.push(...contours);
  };
  const filled: { color: RGB; contour: Point[] }[] = [];
  for (const s of shapes as SchematicShape[]) {
    if (s.kind === "text") continue;
    const color = ink.line[s.role];
    if (s.kind === "line") {
      if (s.fill && s.closed && s.role !== "body") filled.push({ color, contour: s.points });
      const pts = s.closed ? [...s.points, s.points[0]!] : s.points;
      add(color, stroke(pts, LINE_WIDTH, tol));
    } else if (s.fill) filled.push({ color, contour: circle(s.cx, s.cy, s.r, tol) });
    else add(color, stroke([...circle(s.cx, s.cy, s.r, tol), [s.cx + s.r, s.cy]], LINE_WIDTH, tol));
  }
  for (const f of filled) paint([f.contour], f.color);
  for (const [color, contours] of byColor) paint(contours, color);

  const textByColor = new Map<RGB, Point[][]>();
  for (const s of shapes) {
    if (s.kind !== "text") continue;
    const color = ink.text[s.role];
    const strokeWidth = s.size * CAP * (s.weight >= 600 ? 0.17 : 0.12);
    const contours = schematicText(s.text, s.x, s.y, s.size, s.anchor).flatMap((st) => stroke(st, strokeWidth, tol));
    let list = textByColor.get(color);
    if (!list) textByColor.set(color, (list = []));
    list.push(...contours);
  }
  for (const [color, contours] of textByColor) paint(contours, color);
  return { width, height, rgb: image.rgb, scale };
}
