import { describe, expect, it } from "vitest";
import { askPlace } from "../ask-place";

const room = { left: 0, right: 700, top: 0, bottom: 716 };
const artboard = { x: 366, y: 65, width: 295, height: 590 };

describe("where the box to ask in stands", () => {
  it("stands under a layer, in the middle of its artboard, and points at the layer", () => {
    const place = askPlace({ thing: { x: 408, y: 438, width: 102, height: 40 }, artboard, isArtboard: false, room })!;
    expect(place).toMatchObject({ side: "under", top: 502, bottom: 704, width: 340, inView: true });
    expect(place.left).toBe(343.5);
    expect(place.left + place.point!).toBe(459);
  });

  it("stays on the canvas beside its edge, and still points at the layer", () => {
    const place = askPlace({ thing: { x: 5, y: 100, width: 40, height: 20 }, artboard: { ...artboard, x: -200 }, isArtboard: false, room })!;
    expect(place.left).toBe(12);
    expect(place.point).toBe(16);
  });

  it("stands over a layer near the bottom, and over an artboard's name", () => {
    const thing = { x: 408, y: 600, width: 102, height: 50 };
    expect(askPlace({ thing, artboard, isArtboard: false, room })).toMatchObject({ side: "over", top: 12, bottom: 584, point: null });
    expect(askPlace({ thing, artboard: thing, isArtboard: true, room })).toMatchObject({ side: "over", bottom: 564 });
  });

  it("stands at the bottom over something larger than the canvas", () => {
    const thing = { x: -900, y: -900, width: 4000, height: 4000 };
    expect(askPlace({ thing, artboard: thing, isArtboard: true, room })).toMatchObject({ side: "bottom", bottom: 704, point: null, inView: true });
  });

  it("says when the thing is out of sight, also behind the strip", () => {
    for (const thing of [{ x: 800, y: 100, width: 50, height: 50 }, { x: 100, y: 720, width: 50, height: 50 }, { x: 100, y: -60, width: 50, height: 50 }]) {
      expect(askPlace({ thing, artboard, isArtboard: false, room })).toMatchObject({ side: "bottom", inView: false, left: 180 });
    }
  });

  it("points at the part of a wide layer that shows", () => {
    const place = askPlace({ thing: { x: 500, y: 100, width: 1000, height: 40 }, artboard: { ...artboard, x: 500, width: 1000 }, isArtboard: false, room })!;
    expect(place.left).toBe(348);
    expect(place.left + place.point!).toBe(600);
  });

  it("keeps beside a panel that lies over the canvas, and is narrower on a narrow one", () => {
    const thing = { x: 230, y: 100, width: 60, height: 40 };
    expect(askPlace({ thing, artboard, isArtboard: false, room: { ...room, left: 216 } })!.left).toBeGreaterThanOrEqual(228);
    expect(askPlace({ thing, artboard, isArtboard: false, room: { ...room, right: 320 } })!.width).toBe(296);
  });

  it("isn't there without room for it", () => {
    const thing = { x: 10, y: 10, width: 20, height: 20 };
    expect(askPlace({ thing, artboard, isArtboard: false, room: { ...room, bottom: 60 } })).toBeNull();
    expect(askPlace({ thing, artboard, isArtboard: false, room: { ...room, right: 180 } })).toBeNull();
  });
});
