import { describe, expect, it } from "vitest";
import { build } from "../../evaluate.js";
import { fixture } from "../../fab/__tests__/fixture.js";
import { samples } from "../../samples.js";
import { layoutSchematic } from "../../schematic/index.js";
import type { Point } from "../../types.js";
import { rasterizeBoard, renderBoard, renderSchematic, rasterizeSchematic } from "../index.js";
import { encodePng } from "../png.js";
import { Canvas, fill, Layer } from "../raster.js";
import { readPng } from "./png-reader.js";

/** The renders are 8-bit RGB PNGs. */
function decodePng(png: Uint8Array): { width: number; height: number; rgb: Uint8Array } {
  const img = readPng(png);
  expect(img.channels).toBe(3);
  return { width: img.width, height: img.height, rgb: img.pixels };
}

const pixel = (img: { width: number; rgb: Uint8Array }, [x, y]: Point): [number, number, number] => {
  const i = (Math.floor(y) * img.width + Math.floor(x)) * 3;
  return [img.rgb[i]!, img.rgb[i + 1]!, img.rgb[i + 2]!];
};
const goldish = ([r, g, b]: [number, number, number]) => r > 170 && g > 140 && b < 150 && r > b + 60;
const PAGE_DARK: [number, number, number] = [0x11, 0x13, 0x15];
const BOARD_DARK: [number, number, number] = [0x14, 0x26, 0x1d];

const { board } = fixture();
const placed = new Set(board.parts.filter((p) => p.placed).map((p) => p.ref));

describe("renderBoard", () => {
  it("encodes a PNG of the board's size at the scale asked for", () => {
    const png = renderBoard(board, { view: "board", pxPerMm: 12 });
    const img = decodePng(png);
    const raster = rasterizeBoard(board, { view: "board", pxPerMm: 12 });
    expect(img.width).toBe(raster.width);
    expect(img.height).toBe(raster.height);
    expect(Buffer.from(img.rgb).equals(Buffer.from(raster.rgb))).toBe(true);
    // The board, a 2 mm margin, and the unplaced D1 parked to its right.
    const d1 = board.parts.find((p) => p.ref === "D1")!;
    expect(img.width).toBe(Math.ceil((Math.max(...d1.courtyard.map((q) => q[0])) - board.bbox.minX + 4) * 12));
    expect(img.height).toBe(Math.ceil((board.bbox.maxY - board.bbox.minY + 4) * 12));
  });

  it("picks a scale that keeps the longest side near 1600 px", () => {
    const r = rasterizeBoard(board, { view: "top" });
    expect(Math.max(r.width, r.height)).toBeGreaterThan(1400);
    expect(Math.max(r.width, r.height)).toBeLessThanOrEqual(1601);
  });

  it("draws top pads in gold over the board, page around it", () => {
    const r = rasterizeBoard(board, { view: "board", pxPerMm: 20 });
    for (const pad of board.pads.filter((p) => placed.has(p.ref) && p.layers.includes("top"))) {
      const at = r.toPixel([pad.x + pad.width / 4, pad.y]);
      if (pad.drill !== undefined) continue;
      expect(goldish(pixel(r, at)), `${pad.ref} pin ${pad.number}: ${pixel(r, at)}`).toBe(true);
    }
    expect(pixel(r, [1, 1])).toEqual(PAGE_DARK);
  });

  it("shows the bottom from below: mirrored, with its own pads and the pour, and none of the top", () => {
    const top = rasterizeBoard(board, { view: "top", pxPerMm: 20 });
    const bottom = rasterizeBoard(board, { view: "bottom", pxPerMm: 20 });
    const c2 = board.pads.find((p) => p.ref === "C2" && p.number === "1")!;
    const at: Point = [c2.x, c2.y + c2.height / 4];
    expect(goldish(pixel(bottom, bottom.toPixel(at)))).toBe(true);
    expect(goldish(pixel(top, top.toPixel(at)))).toBe(false);
    // Mirrored: the left edge of the board is on the right.
    expect(bottom.toPixel([board.bbox.minX, 0])[0]).toBeGreaterThan(bottom.toPixel([board.bbox.maxX, 0])[0]);
    // An empty spot: the GND pour tints it blue from below; from the top it is bare board.
    const empty: Point = [28, 4];
    const [r, g, b] = pixel(bottom, bottom.toPixel(empty));
    expect(b).toBeGreaterThan(r + 20);
    expect(b).toBeGreaterThan(g);
    expect(pixel(top, top.toPixel(empty))).toEqual(BOARD_DARK);
    // A U1 pad (top only) isn't on the bottom.
    const u1 = board.pads.find((p) => p.ref === "U1")!;
    expect(goldish(pixel(bottom, bottom.toPixel([u1.x, u1.y])))).toBe(false);
  });

  it("draws holes through the board", () => {
    const r = rasterizeBoard(board, { view: "board", pxPerMm: 20 });
    const hole = board.pads.find((p) => p.ref === "H1")!;
    expect(pixel(r, r.toPixel([hole.x, hole.y]))).toEqual([0x0a, 0x0b, 0x0c]);
    const light = rasterizeBoard(board, { view: "board", pxPerMm: 20, theme: "light" });
    expect(pixel(light, light.toPixel([hole.x, hole.y]))).toEqual([0xec, 0xee, 0xec]);
    expect(pixel(light, [1, 1])).toEqual([0xec, 0xee, 0xec]);
  });

  it("renders every sample board in each view", () => {
    for (const s of Object.values(samples)) {
      if (s === samples.broken) continue;
      const b = build(s.files).board;
      for (const view of ["board", "top", "bottom"] as const) {
        const img = decodePng(renderBoard(b, { view, pxPerMm: 6 }));
        expect(img.width).toBeGreaterThan(100);
      }
    }
  });
});

describe("renderSchematic", () => {
  const sensor = build(samples.sensor.files);
  const schematic = layoutSchematic(sensor.netlist);

  it("draws the sheet at its size on white paper with dark ink", () => {
    const img = decodePng(renderSchematic(schematic));
    const raster = rasterizeSchematic(schematic);
    expect(img.width).toBe(Math.ceil(schematic.width * raster.scale));
    expect(img.height).toBe(Math.ceil(schematic.height * raster.scale));
    expect(pixel(img, [0, 0])).toEqual([255, 255, 255]);
    let ink = 0;
    for (let i = 0; i < img.rgb.length; i += 3) if (img.rgb[i]! < 80 && img.rgb[i + 1]! < 80 && img.rgb[i + 2]! < 90) ink++;
    expect(ink).toBeGreaterThan(5000);
  });

  it("inks each symbol's outline where the layout put it", () => {
    const r = rasterizeSchematic(schematic, { scale: 3 });
    const u2 = schematic.symbols.find((s) => s.ref === "U2")!;
    // The middle of the box's left edge is ink; the middle of the box is the body's fill.
    const [er, eg, eb] = pixel(r, [u2.x * 3 + 1, (u2.y + u2.height / 2) * 3]);
    expect(er + eg + eb).toBeLessThan(300);
    expect(pixel(r, [(u2.x + u2.width / 2) * 3, (u2.y + u2.height - 4) * 3])).toEqual([0xf4, 0xf5, 0xf7]);
  });

  it("draws on charcoal in the dark theme", () => {
    const img = decodePng(renderSchematic(schematic, { theme: "dark" }));
    expect(pixel(img, [0, 0])).toEqual([0x1d, 0x1f, 0x22]);
  });
});

describe("rasterizer", () => {
  const sum = (l: Layer) => l.data.reduce((s, v) => s + v, 0);

  it("covers a shape's area, edges anti-aliased", () => {
    const l = new Layer(40, 40);
    fill(l, [
      [
        [5.3, 5.7],
        [25.3, 5.7],
        [25.3, 15.7],
        [5.3, 15.7],
      ],
    ]);
    expect(sum(l)).toBeCloseTo(200, 0);
    const edge = l.data[5 * 40 + 10]!;
    expect(edge).toBeGreaterThan(0.1);
    expect(edge).toBeLessThan(0.5);
    expect(l.data[10 * 40 + 10]).toBeCloseTo(1, 5);
  });

  it("joins overlapping shapes of one fill, and clears", () => {
    const l = new Layer(40, 40);
    const square = (x: number, y: number): Point[] => [
      [x, y],
      [x + 10, y],
      [x + 10, y + 10],
      [x, y + 10],
    ];
    fill(l, [square(5, 5), square(10, 10)]);
    expect(sum(l)).toBeCloseTo(175, 0);
    fill(l, [square(5, 5)], "clear");
    expect(sum(l)).toBeCloseTo(75, 0);
  });

  it("encodes any size, filters chosen per row", () => {
    const rgb = new Uint8Array(7 * 5 * 3).map((_, i) => (i * 37) % 256);
    const img = decodePng(encodePng(7, 5, rgb));
    expect(Buffer.from(img.rgb).equals(Buffer.from(rgb))).toBe(true);
  });

  it("encodes RGBA, and refuses pixels that don't match the size", () => {
    const rgba = new Uint8Array(6 * 4 * 4).map((_, i) => (i * 53) % 256);
    const img = readPng(encodePng(6, 4, rgba, 4));
    expect(img).toMatchObject({ width: 6, height: 4, channels: 4 });
    expect(Buffer.from(img.pixels).equals(Buffer.from(rgba))).toBe(true);
    expect(() => encodePng(6, 4, rgba, 3)).toThrow("needs 72 bytes, got 96");
  });

  it("paints a transparent canvas over what is there, edges in the shape's own color, and erases", () => {
    const square = (x0: number, y0: number, x1: number, y1: number): Point[] => [
      [x0, y0],
      [x1, y0],
      [x1, y1],
      [x0, y1],
    ];
    const shape = new Layer(40, 40);
    fill(shape, [square(5.5, 5, 25.5, 15)]);
    const canvas = new Canvas(40, 40);
    canvas.paint(shape, [200, 100, 50]);
    const at = (x: number, y: number) => {
      const px = canvas.rgba();
      return [...px.subarray((y * 40 + x) * 4, (y * 40 + x) * 4 + 4)];
    };
    expect(at(0, 0)).toEqual([0, 0, 0, 0]);
    expect(at(10, 10)).toEqual([200, 100, 50, 255]);
    // Half covered: the shape's color, half opaque (not darkened toward the empty background).
    const edge = at(5, 10);
    expect(edge.slice(0, 3)).toEqual([200, 100, 50]);
    expect(Math.abs(edge[3]! - 128)).toBeLessThanOrEqual(1);
    canvas.paint(shape, [0, 0, 250], 0.5);
    expect(at(10, 10)).toEqual([100, 50, 150, 255]);
    const hole = new Layer(40, 40);
    fill(hole, [square(8, 8, 12, 12)]);
    canvas.erase(hole);
    expect(at(10, 10)).toEqual([0, 0, 0, 0]);
    expect(at(14, 10)).toEqual([100, 50, 150, 255]);
  });
});
