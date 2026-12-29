import { describe, expect, it } from "vitest";
import { designRow, FULL_HEIGHT } from "../design-row";

/** The room for a picture on a wide page. */
const WIDE = 726;
const [SQUARE, PHONE, SCREEN, BANNER] = [1, 2, 0.625, 0.4];

const widths = (ratios: number[], width = WIDE) => designRow(ratios, width).shown.map((design) => design.width);
const places = (ratios: number[], width = WIDE) => designRow(ratios, width).shown.map((design) => design.index);
/** How much of the row its designs and the least room between them take. */
const taken = (ratios: number[], width = WIDE) => widths(ratios, width).reduce((sum, each) => sum + each, 0) + 18 * (designRow(ratios, width).shown.length - 1);

describe("the newest designs in a row", () => {
  it("stand at the whole height where they fill it", () => {
    const row = designRow([PHONE, SQUARE, 1.078, SQUARE, SQUARE], WIDE);
    expect(row).toEqual({ shown: [{ index: 0, width: 98 }, { index: 1, width: 196 }, { index: 2, width: 181 }, { index: 3, width: 196 }], height: FULL_HEIGHT, full: true });
  });

  it("start at the left when there are no more of them", () => {
    expect(designRow([SQUARE, PHONE], WIDE)).toEqual({ shown: [{ index: 0, width: 196 }, { index: 1, width: 98 }], height: FULL_HEIGHT, full: false });
    expect(designRow([], WIDE)).toEqual({ shown: [], height: FULL_HEIGHT, full: false });
  });

  it("pass over one that is too wide for the room that is left", () => {
    expect(places([SQUARE, PHONE, SCREEN, BANNER, PHONE])).toEqual([0, 1, 2, 4]);
  });

  it("are a little lower, with the narrowest one more, where the gaps would be wide", () => {
    const row = designRow([SQUARE, PHONE, 0.8, BANNER, SQUARE, 1.294], WIDE);
    expect(row.shown.map(({ index }) => index)).toEqual([0, 1, 2, 5]);
    expect(row.height).toBe(190);
    expect(row.full).toBe(true);
    // Three screens instead of two with a hole between them.
    expect(designRow([SCREEN, SCREEN, SCREEN, SCREEN], WIDE)).toMatchObject({ shown: [{ index: 0 }, { index: 1 }, { index: 2 }], height: 143, full: true });
  });

  it("don't get too low for one more: then they start at the left", () => {
    const row = designRow([SQUARE, BANNER, BANNER], 400);
    expect(row).toEqual({ shown: [{ index: 0, width: 196 }], height: FULL_HEIGHT, full: false });
  });

  it("show the narrowest of them where none fits", () => {
    expect(designRow([BANNER, SCREEN], 240)).toEqual({ shown: [{ index: 1, width: 240 }], height: 150, full: true });
    // Also in the narrowest place there is.
    expect(designRow([BANNER], 200)).toEqual({ shown: [{ index: 0, width: 200 }], height: 100, full: true });
  });

  it("never reach over the end of the row, whatever their shapes", () => {
    const shapes = [0.1, 0.4, 0.5625, 0.625, 0.8, 1, 1.294, 1.78, 2, 5];
    for (const width of [240, 312, 480, 580, WIDE]) {
      for (let from = 0; from < shapes.length; from++) {
        for (let step = 1; step < shapes.length; step++) {
          const six = Array.from({ length: 6 }, (_, n) => shapes[(from + n * step) % shapes.length]!);
          expect(taken(six, width), `${six} in ${width}`).toBeLessThanOrEqual(width);
          expect(widths(six, width).length).toBeGreaterThan(0);
          expect(designRow(six, width).height).toBeLessThanOrEqual(FULL_HEIGHT);
        }
      }
    }
  });
});
