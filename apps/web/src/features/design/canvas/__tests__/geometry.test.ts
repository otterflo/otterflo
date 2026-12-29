import { describe, expect, it } from "vitest";
import {
  boundsOf,
  clampZoom,
  fitView,
  formatZoom,
  MAX_ZOOM,
  MIN_ZOOM,
  nextArtboardPlace,
  placeForCopy,
  nextZoomStep,
  previousZoomStep,
  rectFromPoints,
  rectToScreen,
  revealRect,
  toCanvas,
  toScreen,
  viewIn,
  viewBetween,
  wheelView,
  zoomAt,
} from "../geometry";

describe("canvas coordinates", () => {
  const view = { x: 100, y: 50, zoom: 0.5 };

  it("maps canvas points to the viewport and back", () => {
    expect(toScreen(view, { x: 200, y: 100 })).toEqual({ x: 200, y: 100 });
    expect(toCanvas(view, { x: 200, y: 100 })).toEqual({ x: 200, y: 100 });
    expect(toCanvas(view, toScreen(view, { x: 37, y: -12 }))).toEqual({ x: 37, y: -12 });
  });

  it("zooms around a point, which stays put", () => {
    const anchor = { x: 300, y: 200 };
    const before = toCanvas(view, anchor);
    const next = zoomAt(view, 2, anchor);
    expect(next.zoom).toBe(2);
    expect(toCanvas(next, anchor).x).toBeCloseTo(before.x);
    expect(toCanvas(next, anchor).y).toBeCloseTo(before.y);
  });

  it("goes from one view to another with what is in the middle moving straight there", () => {
    const size = { width: 700, height: 700 };
    const middle = { x: 350, y: 350 };
    const from = { x: 0, y: 0, zoom: 1 };
    const to = { x: -1000, y: 0, zoom: 4 };
    expect(viewBetween(from, to, 0, size)).toEqual(from);
    const end = viewBetween(from, to, 1, size);
    expect(end.zoom).toBeCloseTo(4);
    expect(end.x).toBeCloseTo(-1000);
    expect(end.y).toBeCloseTo(0);
    const half = viewBetween(from, to, 0.5, size);
    expect(half.zoom).toBeCloseTo(2);
    expect(toCanvas(half, middle).x).toBeCloseTo((toCanvas(from, middle).x + toCanvas(to, middle).x) / 2);
  });

  it("keeps the zoom between its limits", () => {
    expect(clampZoom(100)).toBe(MAX_ZOOM);
    expect(clampZoom(0)).toBe(MIN_ZOOM);
    expect(clampZoom(Number.NaN)).toBe(1);
    expect(zoomAt(view, 50, { x: 0, y: 0 }).zoom).toBe(MAX_ZOOM);
  });

  it("steps through the zoom levels with ⌘+ and ⌘−", () => {
    expect(nextZoomStep(1)).toBe(1.5);
    expect(nextZoomStep(0.2)).toBe(0.25);
    expect(nextZoomStep(0.22)).toBe(0.25);
    expect(previousZoomStep(1)).toBe(0.75);
    expect(previousZoomStep(0.22)).toBe(0.2);
    expect(nextZoomStep(MAX_ZOOM)).toBe(MAX_ZOOM);
    expect(previousZoomStep(MIN_ZOOM)).toBe(MIN_ZOOM);
  });

  it("writes the zoom as a percent", () => {
    expect(formatZoom(0.2)).toBe("20%");
    expect(formatZoom(1 / 3)).toBe("33%");
    expect(formatZoom(8)).toBe("800%");
  });
});

describe("fitting artboards", () => {
  const artboards = [
    { x: 0, y: 0, width: 1080, height: 1080 },
    { x: 1200, y: 0, width: 1200, height: 627 },
    { x: 2520, y: 0, width: 1080, height: 1920 },
  ];

  it("finds the box around them", () => {
    expect(boundsOf(artboards)).toEqual({ x: 0, y: 0, width: 3600, height: 1920 });
    expect(boundsOf([])).toBeNull();
  });

  it("shows them whole and centered (⇧1)", () => {
    const size = { width: 800, height: 600 };
    const view = fitView(artboards, size, { padding: 40 });
    expect(view.zoom).toBeCloseTo(720 / 3600);
    const topLeft = toScreen(view, { x: 0, y: 0 });
    const bottomRight = toScreen(view, { x: 3600, y: 1920 });
    expect(topLeft.x).toBeCloseTo(800 - bottomRight.x);
    expect(topLeft.y).toBeCloseTo(600 - bottomRight.y);
  });

  it("never blows a small artboard up past 100%", () => {
    expect(fitView([{ x: 0, y: 0, width: 100, height: 100 }], { width: 1000, height: 1000 }).zoom).toBe(1);
  });

  it("leaves the view where it is when the viewport has no size yet", () => {
    expect(fitView(artboards, { width: 0, height: 0 }).zoom).toBe(1);
  });

  it("brings a rectangle into view only when it is out of it", () => {
    const view = { x: 0, y: 0, zoom: 1 };
    const size = { width: 1000, height: 800 };
    expect(revealRect(view, { x: 10, y: 10, width: 100, height: 100 }, size)).toBe(view);
    const moved = revealRect(view, { x: 3000, y: 0, width: 100, height: 100 }, size);
    expect(toScreen(moved, { x: 3050, y: 50 })).toEqual({ x: 500, y: 400 });
    const fitted = revealRect(view, { x: 0, y: 0, width: 4000, height: 4000 }, size);
    expect(fitted.zoom).toBeLessThan(1);
  });

  it("puts a new artboard 120 px to the right of the rightmost one", () => {
    expect(nextArtboardPlace(artboards)).toEqual({ x: 3720, y: 0 });
    expect(nextArtboardPlace([])).toEqual({ x: 0, y: 0 });
  });

  it("puts a copy at the first place to its right where it lies over nothing", () => {
    const at = (x: number, y = 0) => ({ x, y, width: 360, height: 720 });
    expect(placeForCopy(at(0), [])).toEqual({ x: 480, y: 0 });
    // Four in a row, 80 apart: past the last one.
    expect(placeForCopy(at(0), [at(1320), at(440), at(880)])).toEqual({ x: 1800, y: 0 });
    // A hole left by a deleted one is used, one that is too narrow isn't.
    expect(placeForCopy(at(0), [at(960), at(1440)])).toEqual({ x: 480, y: 0 });
    expect(placeForCopy(at(0), [at(860)])).toEqual({ x: 1340, y: 0 });
    // What stands in another row, or before it, is in nobody's way.
    expect(placeForCopy(at(480), [at(960, 900), at(0)])).toEqual({ x: 960, y: 0 });
  });

  it("makes a rectangle from two points, whichever way it was dragged", () => {
    expect(rectFromPoints({ x: 50, y: 40 }, { x: 10, y: 80 })).toEqual({ x: 10, y: 40, width: 40, height: 40 });
  });
});

describe("the part of the canvas nothing lies over", () => {
  const view = { x: 40, y: 60, zoom: 1 };
  /** A canvas 700 wide with the layers over its left 216. */
  const space = { left: 216, width: 484, height: 700 };

  it("is where a layer is brought into sight", () => {
    // Under the layers now, though it is on the canvas.
    const layer = { x: 0, y: 100, width: 80, height: 40 };
    const next = viewIn(space, view, (from, room) => revealRect(from, layer, room));
    const on = rectToScreen(next, layer);
    expect(on.x + on.width / 2).toBe(216 + 484 / 2);
    expect(next.zoom).toBe(1);
  });

  it("moves nothing that shows there already, and has no part of its own without a panel at the left", () => {
    const layer = { x: 300, y: 100, width: 80, height: 40 };
    expect(viewIn(space, view, (from, room) => revealRect(from, layer, room))).toBe(view);
    expect(viewIn({ left: 0, width: 428, height: 700 }, view, (from, room) => ({ ...from, x: room.width }))).toEqual({ ...view, x: 428 });
  });
});

describe("the wheel and the trackpad", () => {
  const view = { x: 0, y: 0, zoom: 1 };
  const page = { width: 1000, height: 800 };

  it("pans with a scroll", () => {
    expect(wheelView(view, { deltaX: 10, deltaY: 30, deltaMode: 0, ctrlKey: false, metaKey: false }, { x: 0, y: 0 }, page)).toEqual({ x: -10, y: -30, zoom: 1 });
  });

  it("counts lines as 16 px", () => {
    expect(wheelView(view, { deltaX: 0, deltaY: 2, deltaMode: 1, ctrlKey: false, metaKey: false }, { x: 0, y: 0 }, page).y).toBe(-32);
  });

  it("zooms with a pinch, around the pointer", () => {
    const anchor = { x: 400, y: 300 };
    const zoomedIn = wheelView(view, { deltaX: 0, deltaY: -10, deltaMode: 0, ctrlKey: true, metaKey: false }, anchor, page);
    expect(zoomedIn.zoom).toBeGreaterThan(1);
    expect(toCanvas(zoomedIn, anchor).x).toBeCloseTo(400);
    const zoomedOut = wheelView(view, { deltaX: 0, deltaY: 10, deltaMode: 0, ctrlKey: true, metaKey: false }, anchor, page);
    expect(zoomedOut.zoom).toBeLessThan(1);
  });
});
