import { describe, expect, it } from "vitest";
import { anchorFromHit, counterScale, pinPoint } from "../pins";

const box = { x: 100, y: 200, width: 300, height: 150 };

describe("anchorFromHit", () => {
  it("keeps the canvas's point, which is already relative to the layer", () => {
    expect(anchorFromHit({ artboard: "k3f9x2ab", oid: "a1b2c3", x: 30.4, y: 60.6 }, box)).toEqual({ artboard: "k3f9x2ab", oid: "a1b2c3", x: 30, y: 61 });
  });

  it("keeps the point inside the layer", () => {
    expect(anchorFromHit({ artboard: "k", oid: "a", x: -10, y: 400 }, box)).toEqual({ artboard: "k", oid: "a", x: 0, y: 150 });
  });

  it("anchors to the artboard without a layer", () => {
    expect(anchorFromHit({ artboard: "k", oid: null, x: 40, y: 50 }, { width: 1080, height: 1080 })).toEqual({ artboard: "k", x: 40, y: 50 });
    expect(anchorFromHit({ artboard: "k", oid: "a", x: -4, y: 50 }, null)).toEqual({ artboard: "k", oid: "a", x: 0, y: 50 });
  });
});

describe("pinPoint", () => {
  it("puts the pin at the element's corner plus the anchor", () => {
    expect(pinPoint({ artboard: "k", oid: "a", x: 30, y: 61 }, box)).toEqual({ x: 130, y: 261 });
  });

  it("follows the element when it moves or shrinks", () => {
    expect(pinPoint({ artboard: "k", oid: "a", x: 30, y: 61 }, { x: 0, y: 0, width: 20, height: 20 })).toEqual({ x: 20, y: 20 });
  });

  it("falls back to the artboard when the element is gone", () => {
    expect(pinPoint({ artboard: "k", oid: "a", x: 30, y: 2000 }, null, { width: 1080, height: 1080 })).toEqual({ x: 30, y: 1080 });
    expect(pinPoint({ artboard: "k", x: -5, y: 10 }, null)).toEqual({ x: 0, y: 10 });
  });

  it("round-trips a click", () => {
    const anchor = anchorFromHit({ artboard: "k", oid: "a", x: 150, y: 100 }, box);
    expect(pinPoint(anchor, box)).toEqual({ x: 250, y: 300 });
  });
});

describe("counterScale", () => {
  it("keeps pins the same size on screen", () => {
    expect(counterScale(0.2)).toBe(5);
    expect(counterScale(1)).toBe(1);
    expect(counterScale(0)).toBe(50);
  });
});
