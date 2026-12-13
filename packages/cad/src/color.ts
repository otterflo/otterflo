/*
 * Part colors: CSS hex in files and results, linear RGB for glTF, sRGB bytes for pictures.
 * The default palette is quiet on purpose, so parts read apart without shouting, in light and dark.
 */

export const PART_PALETTE = ["#8C9BB0", "#C9A57F", "#86AA94", "#AE93BA", "#D29A86", "#83A8C8", "#BDB37F", "#A3A3A3"] as const;

export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value);
}

/** "#8C9BB0" → [140, 155, 176]. */
export function hexToRgb(hex: string): [number, number, number] {
  let h = hex.slice(1);
  if (h.length === 3) h = h.replace(/./g, (c) => c + c);
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** sRGB 0–255 to linear 0–1. */
export function srgbToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** "#8c9bb0" → "#8C9BB0", "#abc" → "#AABBCC". */
export function normalizeHex(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  return `#${[r, g, b].map((c) => c.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}
