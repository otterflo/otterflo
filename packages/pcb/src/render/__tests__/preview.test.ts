import { describe, expect, it } from "vitest";
import { build } from "../../evaluate.js";
import { boardHoles } from "../../fab/excellon.js";
import { fixture } from "../../fab/__tests__/fixture.js";
import { pointInPolygon, pointSegmentDistance } from "../../geometry.js";
import { samples } from "../../samples.js";
import type { Board, Point } from "../../types.js";
import { MAX_PREVIEW_SIZE, PREVIEW_MARGIN, rasterizePreview, renderPreview } from "../preview.js";
import { readPng } from "./png-reader.js";

type Raster = ReturnType<typeof rasterizePreview>;

const blinker = build(samples.blinker.files).board;
const sensor = build(samples.sensor.files).board;
const { board: fixtureBoard } = fixture();

const rgbaAt = (r: Raster, [x, y]: Point): number[] => {
  const i = (Math.floor(y) * r.width + Math.floor(x)) * 4;
  return [...r.rgba.subarray(i, i + 4)];
};
const alphaAt = (r: Raster, p: Point): number => rgbaAt(r, p)[3]!;
const same = (a: Raster, b: Raster) => Buffer.from(a.rgba).equals(Buffer.from(b.rgba));
const withoutText = (board: Board): Board => ({ ...board, silk: board.silk.filter((s) => s.item.kind !== "text") });

/**
 * Every pixel whose center lies on the board's material, more than 1.5 px from its edge and its
 * holes, must be opaque; every pixel 1.5 px or more outside the outline must be transparent.
 */
function coverageProblems(board: Board, r: Raster): string[] {
  const s = r.pxPerMm;
  const [ox, oy] = r.toPixel([0, 0]);
  const near = 1.5 / s;
  const holes = boardHoles(board);
  const outline = board.outline;
  const edgeDistance = (p: Point) => {
    let d = Infinity;
    for (let i = 0; i < outline.length; i++) d = Math.min(d, pointSegmentDistance(p, outline[i]!, outline[(i + 1) % outline.length]!));
    return d;
  };
  const problems: string[] = [];
  for (let py = 0; py < r.height; py++) {
    for (let px = 0; px < r.width; px++) {
      const p: Point = [(px + 0.5 - ox) / s, (oy - py - 0.5) / s];
      const a = r.rgba[(py * r.width + px) * 4 + 3]!;
      const inside = pointInPolygon(p, outline);
      if (edgeDistance(p) <= near) continue;
      const inHole = holes.some((h) => Math.hypot(p[0] - h.x, p[1] - h.y) <= h.diameter / 2 + near);
      const nearHole = holes.some((h) => Math.abs(Math.hypot(p[0] - h.x, p[1] - h.y) - h.diameter / 2) <= near);
      if (nearHole) continue;
      if (!inside && a !== 0) problems.push(`off the board (${px}, ${py}): alpha ${a}`);
      else if (inside && inHole && a !== 0) problems.push(`in a hole (${px}, ${py}): alpha ${a}`);
      else if (inside && !inHole && a !== 255) problems.push(`on the board (${px}, ${py}): alpha ${a}`);
      if (problems.length > 10) return problems;
    }
  }
  return problems;
}

describe("renderPreview", () => {
  it("is a 640 × 400 RGBA PNG by default, of the raster's pixels", () => {
    const preview = renderPreview(blinker);
    expect([preview.width, preview.height]).toEqual([640, 400]);
    const img = readPng(preview.png);
    expect(img).toMatchObject({ width: 640, height: 400, channels: 4 });
    expect(Buffer.from(img.pixels).equals(Buffer.from(rasterizePreview(blinker).rgba))).toBe(true);
  });

  it("draws at the size asked for", () => {
    for (const [width, height] of [
      [320, 200],
      [120, 300],
      [1, 1],
    ] as const) {
      const preview = renderPreview(blinker, { width, height });
      expect([preview.width, preview.height]).toEqual([width, height]);
      expect(readPng(preview.png)).toMatchObject({ width, height, channels: 4 });
    }
  });

  it("refuses a size that isn't whole pixels from 1 to 2048", () => {
    for (const bad of [0, -5, 12.5, MAX_PREVIEW_SIZE + 1, Number.NaN, "640"]) {
      expect(() => renderPreview(blinker, { width: bad as number })).toThrow(/^preview: width must be a whole number of pixels from 1 to 2048, got /);
    }
    expect(() => renderPreview(blinker, { height: 0 })).toThrow("preview: height must be");
  });

  it("is the same picture every time", () => {
    expect(Buffer.from(renderPreview(sensor).png).equals(Buffer.from(renderPreview(sensor).png))).toBe(true);
  });
});

describe("rasterizePreview", () => {
  it("is transparent around the board and opaque on it", () => {
    const r = rasterizePreview(blinker);
    for (const corner of [
      [0, 0],
      [639, 0],
      [0, 399],
      [639, 399],
    ] as Point[]) {
      expect(alphaAt(r, corner)).toBe(0);
    }
    // Under U1, between its rows of pins: bare board, in the board's color.
    expect(rgbaAt(r, r.toPixel([16, 11]))).toEqual([0x14, 0x26, 0x1d, 255]);
    expect(coverageProblems(blinker, r)).toEqual([]);
  });

  it("keeps a board with tracks and a via opaque, its outside clear", () => {
    const layout = JSON.parse(samples.sensor.files["layout.json"]!);
    layout.tracks = [
      { net: "GND", layer: "top", points: [[4.5, 15.46], [9, 15.46], [12, 12]] },
      { net: "SDA", layer: "bottom", points: [[4.5, 15.46 - 2.54], [30, 13]] },
    ];
    layout.vias = [{ net: "GND", x: 12, y: 12 }];
    const board = build({ ...samples.sensor.files, "layout.json": JSON.stringify(layout) }).board;
    expect(coverageProblems(board, rasterizePreview(board))).toEqual([]);
  });

  it("cuts everything off the board away: overhanging silk, parked parts", () => {
    // The fixture's H1 hangs over the top edge, and D1 is parked right of the board.
    const r = rasterizePreview(fixtureBoard);
    expect(coverageProblems(fixtureBoard, r)).toEqual([]);
    const [, top] = r.toPixel([0, fixtureBoard.bbox.maxY]);
    for (let y = 0; y < Math.floor(top) - 1; y++) for (let x = 0; x < r.width; x++) expect(alphaAt(r, [x, y])).toBe(0);
  });

  it("cuts holes through the board: mounting holes, plated holes and vias", () => {
    const r = rasterizePreview(fixtureBoard);
    const h1 = fixtureBoard.pads.find((p) => p.ref === "H1")!;
    const j1 = fixtureBoard.pads.find((p) => p.ref === "J1" && p.number === "2")!;
    const via = fixtureBoard.vias[0]!;
    for (const at of [
      [h1.x, h1.y],
      [j1.x, j1.y],
      [via.x, via.y],
    ] as Point[]) {
      expect(alphaAt(r, r.toPixel(at))).toBe(0);
    }
    // The board around the mounting hole is there.
    expect(alphaAt(r, r.toPixel([h1.x - h1.width / 2 - 0.4, h1.y]))).toBe(255);
  });

  it("leaves the ratsnest out", () => {
    expect(blinker.ratsnest.length).toBeGreaterThan(0);
    expect(same(rasterizePreview(blinker), rasterizePreview({ ...blinker, ratsnest: [] }))).toBe(true);
  });

  it("shows the bottom's copper under the top's", () => {
    const r = rasterizePreview(fixtureBoard);
    const [tr, tg, tb] = rgbaAt(r, r.toPixel([11, 7]));
    expect(tr).toBeGreaterThan(200);
    expect(tr).toBeGreaterThan(tb! + 100);
    expect(tg).toBeLessThan(140);
    const [br, , bb] = rgbaAt(r, r.toPixel([18, 2.5]));
    expect(bb).toBeGreaterThan(br! + 40);
  });

  it("leaves out labels too small to read on a card, and keeps the ones that read", () => {
    // The sensor board (50 × 36 mm): 1 mm designators would be about 9 px, under 400 / 30.
    expect(same(rasterizePreview(sensor), rasterizePreview(withoutText(sensor)))).toBe(true);
    // The starter (32 × 22 mm): 15 px, kept, at any size, since both scale with the picture.
    expect(same(rasterizePreview(blinker), rasterizePreview(withoutText(blinker)))).toBe(false);
    const small = { width: 320, height: 200 };
    expect(same(rasterizePreview(blinker, small), rasterizePreview(withoutText(blinker), small))).toBe(false);
  });

  it("shows a board with no placed parts as its outline", () => {
    const files = { ...samples.blinker.files, "layout.json": JSON.stringify({ board: { outline: { width: 32, height: 22, cornerRadius: 1.5 } } }) };
    const board = build(files).board;
    expect(board.parts.every((p) => !p.placed)).toBe(true);
    const r = rasterizePreview(board);
    expect(coverageProblems(board, r)).toEqual([]);
    expect(rgbaAt(r, [320, 200])).toEqual([0x14, 0x26, 0x1d, 255]);
    // The edge's line runs just inside the outline, lighter than the board.
    const [left] = r.toPixel([0, 11]);
    const [er, eg, eb, ea] = rgbaAt(r, [Math.ceil(left), 200]);
    expect(ea).toBe(255);
    expect(er! + eg! + eb!).toBeGreaterThan(0x14 + 0x26 + 0x1d + 150);
  });

  it("fits the board with an 8% margin, centered", () => {
    for (const board of [blinker, sensor, fixtureBoard]) {
      for (const [width, height] of [
        [640, 400],
        [300, 300],
      ] as const) {
        const r = rasterizePreview(board, { width, height });
        const [x0, y0] = r.toPixel([board.bbox.minX, board.bbox.maxY]);
        const [x1, y1] = r.toPixel([board.bbox.maxX, board.bbox.minY]);
        expect((x0 + x1) / 2).toBeCloseTo(width / 2, 6);
        expect((y0 + y1) / 2).toBeCloseTo(height / 2, 6);
        // One side touches the margin, the other has at least as much.
        const mx = x0 / width;
        const my = y0 / height;
        expect(Math.min(mx, my)).toBeCloseTo(PREVIEW_MARGIN, 6);
        expect(Math.max(mx, my)).toBeGreaterThanOrEqual(PREVIEW_MARGIN - 1e-9);
      }
    }
  });

  it("is anti-aliased along the edge", () => {
    const r = rasterizePreview(sensor);
    let partial = 0;
    for (let i = 3; i < r.rgba.length; i += 4) if (r.rgba[i]! > 0 && r.rgba[i]! < 255) partial++;
    // The rounded corners and the mounting holes at least.
    expect(partial).toBeGreaterThan(100);
  });
});
