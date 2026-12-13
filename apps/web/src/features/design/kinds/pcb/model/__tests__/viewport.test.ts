import { describe, expect, it } from "vitest";
import { fitView, gridStep, snap, toBoard, toScreen, wheelView, zoomAt, zoomPercent, PX_PER_MM } from "../viewport";

describe("the board viewport", () => {
  const view = { x: 100, y: 400, scale: 10 };

  it("flips +y up and back", () => {
    expect(toScreen(view, [5, 10])).toEqual([150, 300]);
    expect(toBoard(view, [150, 300])).toEqual([5, 10]);
  });

  it("fits a board in the space, centered between the paddings", () => {
    const fit = fitView({ minX: 0, minY: 0, maxX: 50, maxY: 30 }, { width: 800, height: 600 }, { top: 50, right: 50, bottom: 50, left: 50 });
    expect(fit.scale).toBeCloseTo(14, 6);
    const [left, top] = toScreen(fit, [0, 30]);
    const [right, bottom] = toScreen(fit, [50, 0]);
    expect((left + right) / 2).toBeCloseTo(400, 6);
    expect((top + bottom) / 2).toBeCloseTo(300, 6);
    expect(left).toBeCloseTo(50, 6);
  });

  it("zooms about a point that stays put", () => {
    const next = zoomAt(view, 20, [300, 200]);
    expect(toBoard(next, [300, 200])).toEqual(toBoard(view, [300, 200]));
    expect(zoomPercent(next)).toBe(200);
    expect(zoomPercent({ ...view, scale: PX_PER_MM })).toBe(100);
  });

  it("pans with two fingers and zooms with ⌘ and the wheel", () => {
    expect(wheelView(view, { deltaX: 10, deltaY: -20, ctrlKey: false, metaKey: false, deltaMode: 0 }, [0, 0])).toEqual({ x: 90, y: 420, scale: 10 });
    expect(wheelView(view, { deltaX: 0, deltaY: -100, ctrlKey: true, metaKey: false, deltaMode: 0 }, [0, 0]).scale).toBeGreaterThan(10);
  });

  it("spaces the dot grid at least 12 pixels apart and snaps to grids", () => {
    expect(gridStep(10)).toBe(2.5);
    expect(gridStep(40)).toBe(0.5);
    expect(snap(10.13, 0.25)).toBe(10.25);
    expect(snap(10.13, 0.1)).toBe(10.1);
    expect(snap(10.13, null)).toBe(10.13);
  });
});
