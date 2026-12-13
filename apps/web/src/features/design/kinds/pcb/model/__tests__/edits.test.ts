import { parseLayout, samples } from "@otterflo/pcb";
import { describe, expect, it } from "vitest";
import { addTrack, constrain45, dragTarget, flip, movePart, readLayout, rotate, setBoardSetup, setPlacement } from "../edits";

const LAYOUT = JSON.stringify({
  board: { outline: { width: 40, height: 30, cornerRadius: 1 }, layers: 2, thickness: 1.6, maker: "Acme" },
  placements: { R1: { x: 10, y: 8, note: "by the edge" }, U1: { x: 20, y: 15, rotation: 90 } },
  tracks: [],
  vias: [],
  zones: [],
  reviewedBy: "Dana Brooks",
});

describe("dragging a part", () => {
  it("moves it by the pointer's travel, snapped to the grid", () => {
    expect(dragTarget([10, 8], [12.3, 5.1], [14.62, 5.9], 0.25)).toEqual([12.25, 8.75]);
    expect(dragTarget([10, 8], [12.3, 5.1], [14.62, 5.9], 0.5)).toEqual([12.5, 9]);
    expect(dragTarget([10, 8], [12.3, 5.1], [14.62, 5.9], 0.1)).toEqual([12.3, 8.8]);
  });

  it("follows the pointer exactly with snap off", () => {
    const [x, y] = dragTarget([10, 8], [12.3, 5.1], [14.62, 5.9], null);
    expect(x).toBeCloseTo(12.32, 9);
    expect(y).toBeCloseTo(8.8, 9);
  });

  it("writes the placement into layout.json, snapped, keeping what it doesn't know", () => {
    const text = movePart(LAYOUT, "R1", [12.32, 8.8], 0.25)!;
    const layout = parseLayout(text);
    expect(layout.placements.R1).toMatchObject({ x: 12.25, y: 8.75, note: "by the edge" });
    expect(layout.placements.U1).toMatchObject({ x: 20, y: 15, rotation: 90 });
    expect(layout.reviewedBy).toBe("Dana Brooks");
    expect((layout.board as Record<string, unknown>).maker).toBe("Acme");
    // Unsnapped, it keeps three decimals (micrometers).
    expect(parseLayout(movePart(LAYOUT, "R1", [12.3456, 8.8], null)!).placements.R1).toMatchObject({ x: 12.346, y: 8.8 });
  });

  it("places a part that had no placement", () => {
    const text = movePart(LAYOUT, "C9", [5, 5], 0.5)!;
    expect(parseLayout(text).placements.C9).toMatchObject({ x: 5, y: 5 });
  });

  it("never writes over a layout.json that doesn't parse", () => {
    expect(movePart("{ not json", "R1", [1, 1], null)).toBeNull();
    expect(readLayout("{ not json")).toBeNull();
  });
});

describe("rotate and flip", () => {
  it("turns a part 90° counterclockwise each time, around to 0", () => {
    let text = rotate(LAYOUT, "U1")!;
    expect(parseLayout(text).placements.U1!.rotation).toBe(180);
    text = rotate(rotate(text, "U1")!, "U1")!;
    expect(parseLayout(text).placements.U1!.rotation).toBe(0);
  });

  it("flips a part to the bottom and back", () => {
    const once = flip(LAYOUT, "R1")!;
    expect(parseLayout(once).placements.R1!.side).toBe("bottom");
    expect(parseLayout(flip(once, "R1")!).placements.R1!.side).toBe("top");
  });

  it("does nothing to a part with no placement", () => {
    expect(rotate(LAYOUT, "C9")).toBeNull();
    expect(flip(LAYOUT, "C9")).toBeNull();
  });
});

describe("the inspector's fields", () => {
  it("changes one placement field", () => {
    expect(parseLayout(setPlacement(LAYOUT, "R1", { rotation: 270 })!).placements.R1).toMatchObject({ x: 10, y: 8, rotation: 270 });
    expect(parseLayout(setPlacement(LAYOUT, "R1", { side: "bottom" })!).placements.R1!.side).toBe("bottom");
  });

  it("places an unplaced part where the board shows it, then changes it", () => {
    expect(parseLayout(setPlacement(LAYOUT, "C9", { x: 3 }, [44, 20])!).placements.C9).toMatchObject({ x: 3, y: 20 });
  });

  it("writes board setup: size, thickness, clearance and track width", () => {
    const text = setBoardSetup(LAYOUT, { width: 50, thickness: 1.2, clearance: 0.15, trackWidth: 0.3 })!;
    const layout = parseLayout(text);
    expect(layout.board.outline).toEqual({ width: 50, height: 30, cornerRadius: 1 });
    expect(layout.board.thickness).toBe(1.2);
    expect(layout.rules.clearance).toBe(0.15);
    expect(layout.rules.trackWidth).toBe(0.3);
    expect(layout.reviewedBy).toBe("Dana Brooks");
  });

  it("leaves a custom outline's size alone", () => {
    const polygon = JSON.stringify({ board: { outline: [[0, 0], [30, 0], [30, 20], [0, 20]] } });
    expect(setBoardSetup(polygon, { width: 50 })).toBeNull();
  });
});

describe("drawing a track", () => {
  it("adds the track, and a via when the layer changes", () => {
    const text = addTrack(LAYOUT, { net: "GND", layer: "top", points: [[1, 1], [5, 1]] }, { net: "GND", x: 5, y: 1 })!;
    const layout = parseLayout(text);
    expect(layout.tracks).toEqual([{ net: "GND", layer: "top", points: [[1, 1], [5, 1]] }]);
    expect(layout.vias).toEqual([{ net: "GND", x: 5, y: 1 }]);
  });

  it("keeps hand-drawn corners at 45° steps", () => {
    expect(constrain45([0, 0], [10, 1])).toEqual([10, 0]);
    expect(constrain45([0, 0], [1, 9])).toEqual([0, 9]);
    expect(constrain45([0, 0], [4, 5])).toEqual([4.5, 4.5]);
    expect(constrain45([2, 2], [2, 2])).toEqual([2, 2]);
  });

  it("works on the starter's own layout.json", () => {
    const text = samples.blinker.files["layout.json"]!;
    const moved = movePart(text, "U1", [17, 11], 0.25)!;
    expect(parseLayout(moved).placements.U1).toMatchObject({ x: 17, y: 11 });
    expect(parseLayout(moved).rules.netWidths).toEqual({ VCC: 0.4, GND: 0.4 });
  });
});
