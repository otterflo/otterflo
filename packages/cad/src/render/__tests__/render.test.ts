import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { evaluate } from "../../runtime.js";
import { starterFiles } from "../../starter.js";
import type { CadPart } from "../../types.js";
import { encodePng, encodePngAsync, pngSize } from "../png.js";
import { renderParts, RENDER_VIEWS } from "../raster.js";
import { decodePng, inkBounds } from "./decode-png.js";

async function starterParts() {
  const result = await evaluate({ files: starterFiles("Enclosure") });
  if (!result.ok) throw new Error(result.error.message);
  return result.parts;
}

/** A box of one color, as the kernel would hand it back: 8 corners, 12 triangles facing out. */
function boxPart(color: string, [sx, sy, sz]: [number, number, number]): CadPart {
  const positions = new Float32Array([0, 0, 0, sx, 0, 0, sx, sy, 0, 0, sy, 0, 0, 0, sz, sx, 0, sz, sx, sy, sz, 0, sy, sz]);
  const indices = new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);
  return { name: "Box", color, mesh: { positions, indices } };
}

const pixel = (picture: { width: number; rgba: Uint8Array }, x: number, y: number) => [...picture.rgba.subarray((y * picture.width + x) * 4, (y * picture.width + x) * 4 + 4)];

describe("the renderer", () => {
  it("draws a PNG of the asked size", async () => {
    const parts = await starterParts();
    const picture = renderParts(parts, { view: "iso", width: 320, height: 240 });
    expect(picture.rgba.length).toBe(320 * 240 * 4);
    const png = encodePng(picture.width, picture.height, picture.rgba, (d) => deflateSync(d));
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(pngSize(png)).toEqual({ width: 320, height: 240 });
    expect(decodePng(png).rgba).toEqual(picture.rgba);
    // Without node's zlib: the same pixels.
    expect(decodePng(await encodePngAsync(picture.width, picture.height, picture.rgba)).rgba).toEqual(picture.rgba);
  });

  it("puts the model in the middle and the ground around it", async () => {
    const parts = await starterParts();
    const picture = renderParts(parts, { view: "top", width: 200, height: 150 });
    // The lid, seen from above: its light gray-blue, opaque.
    const middle = pixel(picture, 100, 75);
    expect(middle[3]).toBe(255);
    expect(middle[2]!).toBeGreaterThan(middle[0]!);
    // The corner is the light ground.
    expect(pixel(picture, picture.width - 2, 2)).toEqual([0xfb, 0xfb, 0xfc, 255]);
  });

  it("leaves the margin asked for around the model", () => {
    const part = boxPart("#8C9BB0", [40, 20, 5]);
    for (const margin of [0.1, 0.08, 0.2]) {
      // From the top the box is 40 × 20: wider than the 200 × 200 frame's share, so its sides set the scale.
      const picture = renderParts([part], { view: "top", width: 200, height: 200, background: "transparent", axes: false, margin });
      const bounds = inkBounds(picture)!;
      expect(bounds.left).toBeCloseTo(200 * margin, -0.5);
      expect(199 - bounds.right).toBeCloseTo(200 * margin, -0.5);
      // Centered the other way.
      expect(Math.abs(bounds.top - (199 - bounds.bottom))).toBeLessThanOrEqual(1);
    }
  });

  it("with no ground, outlines the model in a mid-tone that shows on light pages and dark ones", () => {
    for (const color of ["#FFFFFF", "#8C9BB0", "#000000"]) {
      const picture = renderParts([boxPart(color, [30, 30, 30])], { view: "iso", width: 160, height: 120, background: "transparent", axes: false });
      // The outermost pixels that show along the middle row, from either side.
      const row = 60;
      const across = Array.from({ length: picture.width }, (_, x) => pixel(picture, x, row));
      const first = across.findIndex((p) => p[3]! > 0);
      const last = across.length - 1 - [...across].reverse().findIndex((p) => p[3]! > 0);
      for (const edge of [across[first]!, across[last]!]) {
        const gray = (edge[0]! + edge[1]! + edge[2]!) / 3;
        expect(gray, `${color}'s outline`).toBeGreaterThan(70);
        expect(gray, `${color}'s outline`).toBeLessThan(190);
      }
    }
  });

  it("keeps a black part's faces apart, lighter than a charcoal page", () => {
    const picture = renderParts([boxPart("#000000", [30, 30, 30])], { view: "iso", width: 160, height: 120, background: "transparent", axes: false });
    // From the iso view: the top above the middle, the front to the lower left, the right side to the lower right.
    const top = pixel(picture, 80, 40);
    const front = pixel(picture, 62, 80);
    const side = pixel(picture, 98, 80);
    for (const face of [top, front, side]) expect(face[3]).toBe(255);
    expect(top[0]!).toBeGreaterThan(55);
    expect(front[0]!).toBeGreaterThan(38);
    expect(side[0]!).toBeGreaterThan(38);
    expect(top[0]! - Math.max(front[0]!, side[0]!)).toBeGreaterThan(8);
  });

  it("leaves the ground out when asked, and draws every view", async () => {
    const parts = await starterParts();
    const { rgba } = renderParts(parts, { view: "front", width: 120, height: 90, background: "transparent", axes: false });
    expect(rgba[3]).toBe(0);
    for (const view of RENDER_VIEWS) {
      const picture = renderParts(parts, { view, width: 64, height: 48 });
      let covered = 0;
      for (let i = 3; i < picture.rgba.length; i += 4) if (picture.rgba[i] === 255) covered++;
      expect(covered).toBeGreaterThan(0);
    }
  });
});
