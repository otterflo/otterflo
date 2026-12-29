import { describe, expect, it } from "vitest";
import { wallColumns, wallLayout, type Laid, type WallTile } from "../wall-layout";

/** What a company's wall has on a day: a design of four screens, then posts, a page, an email's header and its brand kit. */
const DAY: WallTile[] = [
  { id: "invite screen", ratio: 2, wide: true },
  { id: "faster list post", ratio: 1 },
  { id: "customer list", ratio: 576 / 720 },
  { id: "exports header", ratio: 300 / 600 },
  { id: "holiday post", ratio: 1 },
  { id: "one-pager", ratio: 792 / 612 },
  { id: "app icon", ratio: 1 },
  { id: "brand kit", ratio: 440 / 408 },
];
/** The room for them on a page beside a chat. */
const BESIDE_A_CHAT = 652;

const tile = (id: string, ratio: number | null = 1): WallTile => ({ id, ratio });
const columnsOf = (layout: { places: { column: number }[] }) => layout.places.map((place) => place.column);

describe("the wall of designs", () => {
  it("puts each design in the shortest column, the newest first and the first one two columns wide", () => {
    const wall = wallLayout(DAY, BESIDE_A_CHAT);
    expect(wall.columns).toBe(3);
    expect(columnsOf(wall)).toEqual([0, 2, 0, 1, 2, 1, 0, 2]);
    expect(wall.places.map((place) => place.height)).toEqual([204, 204, 163, 102, 204, 264, 204, 220]);
    expect(wall.places.map((place) => place.width)).toEqual([428, 204, 204, 204, 204, 204, 204, 204]);
    expect(wall.places.map(({ x, y }) => [x, y])).toEqual([
      [0, 0],
      [448, 0],
      [0, 274],
      [224, 274],
      [448, 274],
      [224, 446],
      [0, 507],
      [448, 548],
    ]);
    // Down to the last words, without the room that would be before another one.
    expect(wall.height).toBe(548 + 220 + 46);
  });

  it("has as many columns as fit, and gives them all of the width", () => {
    expect([100, 204, 427, 428, 651, 652, 875, 876].map(wallColumns)).toEqual([1, 1, 1, 2, 2, 3, 3, 4]);
    const [first, second] = wallLayout([tile("a"), tile("b")], 600).places;
    expect(first).toMatchObject({ x: 0, width: 290 });
    expect(second).toMatchObject({ x: 310, width: 290 });
  });

  it("has a wide one only first, and only beside two more columns", () => {
    const two = [
      { ...tile("a"), wide: true },
      { ...tile("b"), wide: true },
    ];
    expect(wallLayout(two, BESIDE_A_CHAT).places.map((place) => place.wide)).toEqual([true, false]);
    expect(wallLayout(two, 640).places.map((place) => place.wide)).toEqual([false, false]);
  });

  it("cuts a very long picture, leaves room round a very flat one, and takes one nobody knows yet for a square", () => {
    const heights = wallLayout([tile("long", 12), tile("flat", 0.05), tile("unknown", null)], BESIDE_A_CHAT).places.map((place) => place.height);
    expect(heights).toEqual([326, 82, 204]);
  });

  it("is empty without designs, and stands in any width", () => {
    expect(wallLayout([], BESIDE_A_CHAT)).toEqual({ columns: 3, places: [], height: 0 });
    expect(wallLayout([tile("a")], 0).places[0]).toMatchObject({ x: 0, y: 0, width: 0, height: 0 });
  });

  it("keeps what was on the screen in its place, whatever its picture turns out to be", () => {
    const guessed = [tile("a", null), tile("b", null), tile("c", null), tile("d", null), tile("e", null), tile("f", null)];
    const first = wallLayout(guessed, BESIDE_A_CHAT);
    const laid = new Map<string, Laid>(first.places.slice(0, 4).map((place) => [place.id, place]));
    const known = guessed.map((each) => ({ ...each, ratio: each.id === "a" ? 1.6 : 0.5 }));
    const then = wallLayout(known, BESIDE_A_CHAT, laid);
    expect(then.places.slice(0, 4)).toEqual(first.places.slice(0, 4));
    // Those below it nobody has seen yet, so they take the shape they have.
    expect(then.places.slice(4).map((place) => place.height)).toEqual([102, 102]);
    // Without it, the first tile's shape would have moved the ones after it to other columns.
    expect(columnsOf(wallLayout(known, BESIDE_A_CHAT))).not.toEqual(columnsOf(then));
  });

  it("gives a kept tile its shape at another width", () => {
    const laid = new Map<string, Laid>([["a", { column: 0, ratio: 0.5, wide: false }]]);
    expect(wallLayout([tile("a", 1.5)], 660, laid).places[0]).toMatchObject({ width: 206, height: 103 });
  });

  it("never lays a tile above one that is newer", () => {
    const many = Array.from({ length: 300 }, (_, index) => tile(String(index), 0.4 + ((index * 7) % 13) / 10));
    for (const width of [204, 652, 992, 1600]) {
      const tops = wallLayout(many, width).places.map((place) => place.y);
      expect(tops).toEqual([...tops].sort((a, b) => a - b));
    }
  });
});
