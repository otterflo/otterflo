import type { Board, Point } from "../types.js";
import { drawBoard, PALETTES } from "./board.js";
import { encodePng } from "./png.js";
import { Canvas } from "./raster.js";

/*
 * A design's preview.png, the picture on its Designs card and in Search: the board from above,
 * top over bottom, fitted into the picture with a margin and centered, on a transparent background
 * so it sits on light and charcoal alike. No ratsnest and no parked parts: it shows the board as
 * it is. Drawn where the circuit's code runs (the design's sandbox in the browser, or an agent's
 * sandbox through the CLI), never on a server: plain typed arrays, our own rasterizer and PNG
 * encoder, no platform APIs.
 */

export const PREVIEW_WIDTH = 640;
export const PREVIEW_HEIGHT = 400;
/** The space kept around the board on each side, as a share of the picture's width and height. */
export const PREVIEW_MARGIN = 0.08;
/** The largest width or height a preview can have, in pixels. */
export const MAX_PREVIEW_SIZE = 2048;

export interface PreviewOptions {
  /** Pixels. Default 640. */
  width?: number;
  /** Pixels. Default 400. */
  height?: number;
}

export interface Preview {
  /** An 8-bit RGBA PNG. */
  png: Uint8Array;
  width: number;
  height: number;
}

/** The size a preview is drawn at: the options' width and height, else 640 × 400. Throws for anything but whole pixels from 1 to 2048. */
export function previewSize(options: PreviewOptions = {}): { width: number; height: number } {
  const width = options.width ?? PREVIEW_WIDTH;
  const height = options.height ?? PREVIEW_HEIGHT;
  for (const [name, value] of [
    ["width", width],
    ["height", height],
  ] as const) {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_PREVIEW_SIZE) {
      throw new Error(`preview: ${name} must be a whole number of pixels from 1 to ${MAX_PREVIEW_SIZE}, got ${typeof value === "string" ? JSON.stringify(value) : String(value)}`);
    }
  }
  return { width, height };
}

/** The preview's pixels (8-bit RGBA, straight alpha), for tests and other encoders. */
export function rasterizePreview(
  board: Board,
  options: PreviewOptions = {},
): { width: number; height: number; rgba: Uint8Array; pxPerMm: number; toPixel: (p: Point) => Point } {
  const { width, height } = previewSize(options);
  const box = board.bbox;
  const boardWidth = Math.max(box.maxX - box.minX, 1e-3);
  const boardHeight = Math.max(box.maxY - box.minY, 1e-3);
  const s = Math.min((width * (1 - 2 * PREVIEW_MARGIN)) / boardWidth, (height * (1 - 2 * PREVIEW_MARGIN)) / boardHeight);
  const cx = (box.minX + box.maxX) / 2;
  const cy = (box.minY + box.maxY) / 2;
  const toPixel = ([x, y]: Point): Point => [width / 2 + (x - cx) * s, height / 2 - (y - cy) * s];

  // The cards show the picture shrunk (to 240 px wide at the smallest): reference designators
  // shorter than a thirtieth of its height would be specks there, so they're left out. The edge
  // line grows with the picture (half of it is cut away with the outside), so the board keeps its
  // outline on charcoal.
  const short = Math.min(width, height);
  const canvas = new Canvas(width, height);
  drawBoard(canvas, board, {
    width,
    height,
    view: "board",
    colors: PALETTES.dark,
    pxPerMm: s,
    toPixel,
    unplaced: false,
    ratsnest: false,
    cut: true,
    edgePx: Math.max(3, short / 100),
    minTextPx: short / 30,
  });
  return { width, height, rgba: canvas.rgba(), pxPerMm: s, toPixel };
}

/** The board as preview.png: `width` × `height` (default 640 × 400), transparent around the board. */
export function renderPreview(board: Board, options: PreviewOptions = {}): Preview {
  const { width, height, rgba } = rasterizePreview(board, options);
  return { png: encodePng(width, height, rgba, 4), width, height };
}
