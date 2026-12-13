import type { CadPart } from "../types.js";
import { encodePngAsync } from "./png.js";
import { renderParts } from "./raster.js";

/*
 * A CAD model's preview: preview.png at the top of its folder, the picture on its card in
 * Otterflo (cad-pcb contracts, "Addendum: previews"). Otterflo keeps it: it's drawn where the
 * model's code already runs (the design sandbox's worker, or the CLI in an agent's sandbox),
 * never on a server. The assembled model from the iso view, centered with about 8% to spare, on
 * no ground, so it reads on light cards and charcoal ones. No node APIs.
 */

export const PREVIEW_FILE = "preview.png";
/** 16:10, the cards' shape. */
export const PREVIEW_WIDTH = 640;
export const PREVIEW_HEIGHT = 400;
/** The sizes a preview may be asked for, per side: any card's, within the sandbox's memory. */
export const PREVIEW_MIN_SIDE = 16;
export const PREVIEW_MAX_SIDE = 2048;
const PREVIEW_MARGIN = 0.08;

export type Preview = { png: Uint8Array; width: number; height: number };

function side(name: "width" | "height", value: unknown, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < PREVIEW_MIN_SIDE || value > PREVIEW_MAX_SIDE) {
    throw new Error(`preview: ${name} must be a whole number of pixels from ${PREVIEW_MIN_SIDE} to ${PREVIEW_MAX_SIDE}, got ${JSON.stringify(value) ?? String(value)}.`);
  }
  return value;
}

/** The size asked for, 640 × 400 unless given; a clear error for anything else. */
export function previewSize(input: { width?: unknown; height?: unknown } | undefined): { width: number; height: number } {
  return { width: side("width", input?.width, PREVIEW_WIDTH), height: side("height", input?.height, PREVIEW_HEIGHT) };
}

/** Draws built parts as a preview PNG. Parts with no triangles are left out; with none at all there is nothing to draw. */
export async function drawPreview(parts: CadPart[], size?: { width?: number; height?: number }): Promise<Preview> {
  const { width, height } = previewSize(size);
  const shown = parts.filter((part) => part.mesh.indices.length > 0);
  if (!shown.length) throw new Error("The model is empty: nothing to draw.");
  const picture = renderParts(shown, { view: "iso", width, height, background: "transparent", axes: false, margin: PREVIEW_MARGIN });
  return { png: await encodePngAsync(picture.width, picture.height, picture.rgba), width: picture.width, height: picture.height };
}
