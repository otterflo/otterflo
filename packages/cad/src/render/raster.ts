import { hexToRgb } from "../color.js";
import type { CadPart } from "../types.js";

/*
 * A small software renderer for the CLI's pictures and the previews on Otterflo's cards, so
 * agents and the design sandbox can draw a model without a GPU or a native library: an
 * orthographic camera, a z-buffer, flat shading from two soft lights, and soft lines where the
 * surface folds, where parts meet and around the outline, found from the picture itself. It draws
 * at twice the size and scales down, so edges are smooth. No node APIs.
 */

export type RenderView = "iso" | "front" | "back" | "right" | "left" | "top" | "bottom";

export const RENDER_VIEWS: readonly RenderView[] = ["iso", "front", "back", "right", "left", "top", "bottom"];

export type RenderOptions = {
  view: RenderView;
  width?: number;
  height?: number;
  /**
   * "light" (default): a quiet light-gray ground. "transparent": no ground, for a page of any
   * color: the outline is a mid-tone that reads on light pages and dark ones.
   */
  background?: "light" | "transparent";
  /** The axis marker in the corner (default true). */
  axes?: boolean;
  /** The room left around the model on its tighter side, as a share of the picture's width or height (default 0.1). */
  margin?: number;
};

export type Picture = { width: number; height: number; rgba: Uint8Array };

type V3 = [number, number, number];

const SUPERSAMPLE = 2;
/** Lines where neighboring faces turn more than this (cosine of ~24°). */
const CREASE = Math.cos((24 * Math.PI) / 180);
const LINE_ALPHA = 0.62;
/** How much darker the farthest surface is than the nearest. */
const DEPTH_CUE = 0.28;
/** What a line is drawn for: a fold, a step or a seam between parts; or the model's edge against the ground. */
const INNER_LINE = 1;
const OUTLINE = 2;
/** Lines' color (sRGB): a dark slate. */
const INK: V3 = [0x2a, 0x2f, 0x3a];
/**
 * A cool mid-gray (sRGB), as far from a light page as from a charcoal one: the outline when there
 * is no ground, and lines on surfaces too dark for the dark slate to show.
 */
const MID_INK: V3 = [0x74, 0x7b, 0x88];
/**
 * The darkest a part's color is drawn (linear luminance, about #454545): a black part keeps its
 * faces' shading and still shows on a charcoal page. Lighter colors are drawn as they are.
 */
const MIN_LUMINANCE = 0.06;
/** Lines over surfaces darker than this (linear luminance) turn from INK to MID_INK, fully at the lower. */
const DARK_SURFACE: [number, number] = [0.02, 0.07];

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The camera for a view: where it looks (forward), and the screen's right and up, in the model's Z-up space. */
export function viewBasis(view: RenderView): { forward: V3; right: V3; up: V3 } {
  switch (view) {
    case "front":
      return { forward: [0, 1, 0], right: [1, 0, 0], up: [0, 0, 1] };
    case "back":
      return { forward: [0, -1, 0], right: [-1, 0, 0], up: [0, 0, 1] };
    case "right":
      return { forward: [-1, 0, 0], right: [0, 1, 0], up: [0, 0, 1] };
    case "left":
      return { forward: [1, 0, 0], right: [0, -1, 0], up: [0, 0, 1] };
    case "top":
      return { forward: [0, 0, -1], right: [1, 0, 0], up: [0, 1, 0] };
    case "bottom":
      return { forward: [0, 0, 1], right: [1, 0, 0], up: [0, -1, 0] };
    case "iso": {
      // From the front-right corner, above: the front, the right side and the top all show.
      const forward = norm([-1, 1, -0.82]);
      const right = norm(cross(forward, [0, 0, 1]));
      return { forward, right, up: cross(right, forward) };
    }
  }
}

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

const luminance = (c: V3) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/** A part's color as drawn, linear: as given, or lifted toward white up to MIN_LUMINANCE. */
function partColor(hex: string): V3 {
  const [r, g, b] = hexToRgb(hex);
  const base: V3 = [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];
  const lum = luminance(base);
  if (lum >= MIN_LUMINANCE) return base;
  const t = (MIN_LUMINANCE - lum) / (1 - lum);
  return [base[0] + (1 - base[0]) * t, base[1] + (1 - base[1]) * t, base[2] + (1 - base[2]) * t];
}

function linearToSrgb(v: number): number {
  const c = v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(c * 255)));
}

/** Draws the parts from one view. Hidden parts are left out by the caller. */
export function renderParts(parts: CadPart[], options: RenderOptions): Picture {
  const width = Math.max(16, Math.round(options.width ?? 960));
  const height = Math.max(16, Math.round(options.height ?? 720));
  const W = width * SUPERSAMPLE;
  const H = height * SUPERSAMPLE;
  const { forward, right, up } = viewBasis(options.view);

  // Fit every vertex into the frame with a margin.
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minD = Infinity, maxD = -Infinity;
  for (const { mesh } of parts) {
    const p = mesh.positions;
    for (let i = 0; i < p.length; i += 3) {
      const v: V3 = [p[i]!, p[i + 1]!, p[i + 2]!];
      const x = dot(v, right), y = dot(v, up), d = dot(v, forward);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (d < minD) minD = d;
      if (d > maxD) maxD = d;
    }
  }
  const empty = minX === Infinity;
  if (empty) {
    minX = minY = minD = -1;
    maxX = maxY = maxD = 1;
  }
  const margin = Math.min(0.45, Math.max(0, options.margin ?? 0.1));
  const spanX = Math.max(maxX - minX, 1e-6);
  const spanY = Math.max(maxY - minY, 1e-6);
  const scale = Math.min((W * (1 - 2 * margin)) / spanX, (H * (1 - 2 * margin)) / spanY);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const toX = (x: number) => W / 2 + (x - cx) * scale;
  const toY = (y: number) => H / 2 - (y - cy) * scale;

  // Per sample: the nearest surface's depth and face. Colors are per face (flat shading), so a
  // picture costs 9 bytes a sample, and a preview fits easily in the design sandbox's worker.
  const depth = new Float32Array(W * H).fill(Infinity);
  const face = new Int32Array(W * H).fill(-1);

  // Per face: its view-space normal and its part, for the line pass; its lit color, linear.
  let faceCount = 0;
  for (const { mesh } of parts) faceCount += mesh.indices.length / 3;
  const normals = new Float32Array(faceCount * 3);
  const partOf = new Int32Array(faceCount);
  const faceColor = new Float32Array(faceCount * 3);

  // Two soft lights from the viewer's upper left and right, and a sky that brightens faces turned up.
  const key = norm([-0.45, 0.65, 0.62]);
  const fill = norm([0.7, 0.1, 0.7]);

  const depthSpan = Math.max(maxD - minD, 1e-6);
  let f = 0;
  parts.forEach((part, partIndex) => {
    const base = partColor(part.color);
    const p = part.mesh.positions;
    const ix = part.mesh.indices;
    for (let t = 0; t < ix.length; t += 3, f++) {
      const a = ix[t]! * 3, b = ix[t + 1]! * 3, c = ix[t + 2]! * 3;
      const A: V3 = [p[a]!, p[a + 1]!, p[a + 2]!];
      const B: V3 = [p[b]!, p[b + 1]!, p[b + 2]!];
      const C: V3 = [p[c]!, p[c + 1]!, p[c + 2]!];
      const n = norm(cross([B[0] - A[0], B[1] - A[1], B[2] - A[2]], [C[0] - A[0], C[1] - A[1], C[2] - A[2]]));
      // View-space normal: x right, y up, z toward the viewer.
      const nv: V3 = [dot(n, right), dot(n, up), -dot(n, forward)];
      normals[f * 3] = nv[0];
      normals[f * 3 + 1] = nv[1];
      normals[f * 3 + 2] = nv[2];
      partOf[f] = partIndex;
      if (nv[2] <= 0) continue; // facing away

      const light = 0.26 + 0.1 * (nv[1] * 0.5 + 0.5) + 0.62 * Math.max(0, dot(nv, key)) + 0.2 * Math.max(0, dot(nv, fill));
      faceColor[f * 3] = base[0] * light;
      faceColor[f * 3 + 1] = base[1] * light;
      faceColor[f * 3 + 2] = base[2] * light;

      const x0 = toX(dot(A, right)), y0 = toY(dot(A, up)), d0 = dot(A, forward);
      const x1 = toX(dot(B, right)), y1 = toY(dot(B, up)), d1 = dot(B, forward);
      const x2 = toX(dot(C, right)), y2 = toY(dot(C, up)), d2 = dot(C, forward);
      const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
      if (Math.abs(area) < 1e-9) continue;
      const left = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
      const rightPx = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)));
      const top = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
      const bottom = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)));
      const inv = 1 / area;
      for (let y = top; y <= bottom; y++) {
        const py = y + 0.5;
        for (let x = left; x <= rightPx; x++) {
          const px = x + 0.5;
          const w0 = ((x1 - px) * (y2 - py) - (x2 - px) * (y1 - py)) * inv;
          const w1 = ((x2 - px) * (y0 - py) - (x0 - px) * (y2 - py)) * inv;
          const w2 = 1 - w0 - w1;
          if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
          const d = w0 * d0 + w1 * d1 + w2 * d2;
          const at = y * W + x;
          if (d >= depth[at]!) continue;
          depth[at] = d;
          face[at] = f;
        }
      }
    }
  });

  // Lines: between pixels of different parts, of faces that fold, at a jump in depth, and at the outline.
  const line = new Uint8Array(W * H);
  const pixelMm = 1 / scale;
  const jump = Math.max(pixelMm * 6, (maxD - minD) * 0.01);
  const mark = (i: number, j: number) => {
    const fi = face[i]!, fj = face[j]!;
    if (fi === fj) return;
    let kind = 0;
    if (fi < 0 || fj < 0) kind = OUTLINE;
    else if (partOf[fi] !== partOf[fj]) kind = INNER_LINE;
    else if (Math.abs(depth[i]! - depth[j]!) > jump) kind = INNER_LINE;
    else {
      const c = normals[fi * 3]! * normals[fj * 3]! + normals[fi * 3 + 1]! * normals[fj * 3 + 1]! + normals[fi * 3 + 2]! * normals[fj * 3 + 2]!;
      if (c < CREASE) kind = INNER_LINE;
    }
    if (kind) {
      if (line[i]! < kind) line[i] = kind;
      if (line[j]! < kind) line[j] = kind;
    }
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (x + 1 < W) mark(i, i + 1);
      if (y + 1 < H) mark(i, i + W);
    }
  }

  // Compose at full size, then average each block down.
  const transparent = options.background === "transparent";
  const ink: V3 = [srgbToLinear(INK[0]), srgbToLinear(INK[1]), srgbToLinear(INK[2])];
  const midInk: V3 = [srgbToLinear(MID_INK[0]), srgbToLinear(MID_INK[1]), srgbToLinear(MID_INK[2])];
  // With no ground the page shows through, light or dark: the outline is a mid-tone that reads on both.
  const outlineInk = transparent ? midInk : ink;
  const out = new Uint8Array(width * height * 4);
  const groundTop: V3 = [srgbToLinear(0xfb), srgbToLinear(0xfb), srgbToLinear(0xfc)];
  const groundBottom: V3 = [srgbToLinear(0xee), srgbToLinear(0xf0), srgbToLinear(0xf3)];
  const samples = SUPERSAMPLE * SUPERSAMPLE;
  for (let oy = 0; oy < height; oy++) {
    const t = oy / Math.max(1, height - 1);
    const ground: V3 = [groundTop[0] + (groundBottom[0] - groundTop[0]) * t, groundTop[1] + (groundBottom[1] - groundTop[1]) * t, groundTop[2] + (groundBottom[2] - groundTop[2]) * t];
    for (let ox = 0; ox < width; ox++) {
      let r = 0, g = 0, b = 0, alpha = 0;
      for (let sy = 0; sy < SUPERSAMPLE; sy++) {
        for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          const i = (oy * SUPERSAMPLE + sy) * W + ox * SUPERSAMPLE + sx;
          const fi = face[i]!;
          const kind = line[i]!;
          const l = kind ? LINE_ALPHA : 0;
          let pr: number, pg: number, pb: number, pa: number;
          if (fi >= 0) {
            // Farther surfaces a little darker, so what shows through a hole reads as deeper.
            const cue = 1 - DEPTH_CUE * ((depth[i]! - minD) / depthSpan);
            pr = faceColor[fi * 3]! * cue;
            pg = faceColor[fi * 3 + 1]! * cue;
            pb = faceColor[fi * 3 + 2]! * cue;
            pa = 1;
          } else if (transparent) {
            pr = pg = pb = 0;
            pa = 0;
          } else {
            pr = ground[0];
            pg = ground[1];
            pb = ground[2];
            pa = 1;
          }
          if (l > 0) {
            // A line over whatever is there (premultiplied).
            let lineInk = kind === OUTLINE ? outlineInk : ink;
            if (kind === INNER_LINE) {
              // On a dark surface a dark line wouldn't show: it turns lighter.
              const k = Math.min(1, Math.max(0, (0.2126 * pr + 0.7152 * pg + 0.0722 * pb - DARK_SURFACE[0]) / (DARK_SURFACE[1] - DARK_SURFACE[0])));
              if (k < 1) lineInk = [midInk[0] + (ink[0] - midInk[0]) * k, midInk[1] + (ink[1] - midInk[1]) * k, midInk[2] + (ink[2] - midInk[2]) * k];
            }
            pr = pr * pa * (1 - l) + lineInk[0] * l;
            pg = pg * pa * (1 - l) + lineInk[1] * l;
            pb = pb * pa * (1 - l) + lineInk[2] * l;
            pa = pa * (1 - l) + l;
          } else {
            pr *= pa;
            pg *= pa;
            pb *= pa;
          }
          r += pr;
          g += pg;
          b += pb;
          alpha += pa;
        }
      }
      const o = (oy * width + ox) * 4;
      if (alpha > 0) {
        out[o] = linearToSrgb(r / alpha);
        out[o + 1] = linearToSrgb(g / alpha);
        out[o + 2] = linearToSrgb(b / alpha);
      }
      out[o + 3] = Math.round((alpha / samples) * 255);
    }
  }

  if (options.axes !== false && !empty) drawAxes(out, width, height, right, up);
  return { width, height, rgba: out };
}

// ── The axis marker ────────────────────────────────────────────────────────────────────────────

const GLYPHS: Record<string, string[]> = {
  X: ["10001", "01010", "00100", "01010", "10001"],
  Y: ["10001", "01010", "00100", "00100", "00100"],
  Z: ["11111", "00010", "00100", "01000", "11111"],
};

function blend(out: Uint8Array, width: number, height: number, x: number, y: number, rgb: V3, a: number): void {
  const xi = Math.round(x), yi = Math.round(y);
  if (xi < 0 || yi < 0 || xi >= width || yi >= height || a <= 0) return;
  const o = (yi * width + xi) * 4;
  const da = out[o + 3]! / 255;
  const oa = a + da * (1 - a);
  for (let c = 0; c < 3; c++) {
    const src = rgb[c]!;
    const dst = out[o + c]!;
    out[o + c] = oa > 0 ? Math.round((src * a + dst * da * (1 - a)) / oa) : 0;
  }
  out[o + 3] = Math.round(oa * 255);
}

/** A 1.5px line with soft ends (distance-based coverage). */
function drawLine(out: Uint8Array, width: number, height: number, x0: number, y0: number, x1: number, y1: number, rgb: V3): void {
  const half = 0.9;
  const minX = Math.floor(Math.min(x0, x1) - 2), maxX = Math.ceil(Math.max(x0, x1) + 2);
  const minY = Math.floor(Math.min(y0, y1) - 2), maxY = Math.ceil(Math.max(y0, y1) + 2);
  const dx = x1 - x0, dy = y1 - y0;
  const len2 = dx * dx + dy * dy || 1;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / len2));
      const d = Math.hypot(x - (x0 + t * dx), y - (y0 + t * dy));
      const a = Math.max(0, Math.min(1, half + 0.5 - d));
      if (a > 0) blend(out, width, height, x, y, rgb, a);
    }
  }
}

function drawGlyph(out: Uint8Array, width: number, height: number, glyph: string, cx: number, cy: number, rgb: V3): void {
  const rows = GLYPHS[glyph];
  if (!rows) return;
  const size = 2;
  const left = Math.round(cx - (5 * size) / 2);
  const top = Math.round(cy - (5 * size) / 2);
  rows.forEach((row, ry) => {
    for (let rx = 0; rx < 5; rx++) {
      if (row[rx] !== "1") continue;
      for (let py = 0; py < size; py++) {
        for (let px = 0; px < size; px++) blend(out, width, height, left + rx * size + px, top + ry * size + py, rgb, 1);
      }
    }
  });
}

function drawAxes(out: Uint8Array, width: number, height: number, right: V3, up: V3): void {
  // Room for an axis and its letter in any direction from the corner point.
  const length = 26;
  const ox = 52, oy = height - 52;
  const axes: { dir: V3; rgb: V3; label: string }[] = [
    { dir: [1, 0, 0], rgb: [0xd1, 0x4b, 0x4b], label: "X" },
    { dir: [0, 1, 0], rgb: [0x3e, 0x9a, 0x5a], label: "Y" },
    { dir: [0, 0, 1], rgb: [0x3b, 0x6f, 0xd9], label: "Z" },
  ];
  for (const axis of axes) {
    const sx = dot(axis.dir, right), sy = dot(axis.dir, up);
    if (Math.hypot(sx, sy) < 0.2) continue; // pointing at the viewer
    const x1 = ox + sx * length, y1 = oy - sy * length;
    drawLine(out, width, height, ox, oy, x1, y1, axis.rgb);
    const l = Math.hypot(sx, sy);
    drawGlyph(out, width, height, axis.label, ox + (sx / l) * (length + 10), oy - (sy / l) * (length + 10), axis.rgb);
  }
}
