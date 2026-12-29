import { describe, expect, it } from "vitest";
import { cutOf, joined, SharedCut, type Rect } from "../board-cut";

const POST = { width: 1080, height: 1080 };
const BOX = { width: 418, height: 124 };
const rect = (left: number, top: number, width: number, height: number): Rect => ({ left, top, width, height });

/** Where a part of the artboard ends up in the box. */
const seenAt = ({ scale, left, top }: ReturnType<typeof cutOf>, part: Rect) => rect(left + part.left * scale, top + part.top * scale, part.width * scale, part.height * scale);
const isInside = (part: Rect, box: { width: number; height: number }) => part.left >= -0.01 && part.top >= -0.01 && part.left + part.width <= box.width + 0.01 && part.top + part.height <= box.height + 0.01;

describe("which part of an artboard shows", () => {
  it("is all of it, in the middle, when nothing says where to look", () => {
    const cut = cutOf(POST, null, BOX);
    expect(cut.scale).toBeCloseTo(100 / 1080);
    expect(seenAt(cut, rect(0, 0, 1080, 1080))).toEqual(rect(159, 12, expect.closeTo(100) as number, expect.closeTo(100) as number));
    // Never larger than it is.
    expect(cutOf({ width: 60, height: 40 }, null, BOX)).toEqual({ scale: 1, left: 179, top: 42 });
  });

  it("has what changed in it, larger than in the whole artboard", () => {
    const button = rect(400, 700, 280, 60);
    const cut = cutOf(POST, button, BOX);
    expect(isInside(seenAt(cut, button), BOX)).toBe(true);
    expect(cut.scale).toBeGreaterThan(3 * (100 / 1080));
    expect(cut.scale).toBeLessThanOrEqual(1);
    const middle = seenAt(cut, button);
    expect(middle.left + middle.width / 2).toBeCloseTo(BOX.width / 2);
    expect(middle.top + middle.height / 2).toBeCloseTo(BOX.height / 2);
  });

  it("stops at the artboard's edges", () => {
    for (const corner of [rect(0, 0, 80, 40), rect(1000, 1040, 80, 40)]) {
      const cut = cutOf(POST, corner, BOX);
      expect(isInside(seenAt(cut, corner), BOX)).toBe(true);
      const all = seenAt(cut, rect(0, 0, 1080, 1080));
      expect(all.left).toBeLessThanOrEqual(0.01);
      expect(all.top).toBeLessThanOrEqual(0.01);
      expect(all.left + all.width).toBeGreaterThanOrEqual(BOX.width - 0.01);
      expect(all.top + all.height).toBeGreaterThanOrEqual(BOX.height - 0.01);
    }
  });

  it("leaves enough around a small thing to know the place", () => {
    const dot = cutOf(POST, rect(500, 500, 4, 4), BOX);
    expect(BOX.width / dot.scale).toBeGreaterThanOrEqual(1080 / 3);
    expect(cutOf(POST, rect(500, 500, 0, 0), BOX)).toEqual(expect.objectContaining({ scale: expect.any(Number) }));
  });

  it("is all of it when all of it changed, and for what lies outside of it", () => {
    expect(cutOf(POST, rect(0, 0, 1080, 1080), BOX)).toEqual(cutOf(POST, null, BOX));
    const outside = cutOf(POST, rect(2000, 3000, 50, 50), BOX);
    expect(Object.values(outside).every(Number.isFinite)).toBe(true);
    expect(seenAt(outside, rect(0, 0, 1080, 1080)).left).toBeLessThanOrEqual(0.01);
  });

  it("shows the changed part of a long page", () => {
    const page = { width: 1200, height: 6000 };
    const part = rect(100, 4200, 700, 90);
    const cut = cutOf(page, part, BOX);
    expect(isInside(seenAt(cut, part), BOX)).toBe(true);
  });
});

describe("what both sides show", () => {
  const side = (changed: Rect | null, height = 1080) => ({ width: 1080, height, changed });

  it("is the part that changed on either of them", () => {
    expect(joined([side(rect(10, 20, 30, 40)), side(rect(100, 10, 50, 20))])).toEqual(side(rect(10, 10, 140, 50)));
    // A layer that is new stands on one side only.
    expect(joined([side(null), side(rect(100, 10, 50, 20))])).toEqual(side(rect(100, 10, 50, 20)));
    expect(joined([side(null, 800), side(null, 1200)])).toEqual(side(null, 1200));
  });

  it("is known when both are measured, and tells only when it changes", () => {
    const cut = new SharedCut(2);
    let told = 0;
    const stop = cut.subscribe(() => (told += 1));
    cut.set("before", side(rect(10, 20, 30, 40)));
    expect([cut.get(), told]).toEqual([null, 0]);
    cut.set("after", side(null));
    const first = cut.get();
    expect(first).toEqual(side(rect(10, 20, 30, 40)));
    expect(told).toBe(1);
    cut.set("after", side(null));
    expect(cut.get()).toBe(first);
    expect(told).toBe(1);
    stop();
    cut.set("after", side(rect(0, 0, 10, 10)));
    expect(told).toBe(1);
    expect(new SharedCut(1).get()).toBeNull();
  });
});
