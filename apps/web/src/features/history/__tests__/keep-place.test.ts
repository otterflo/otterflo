import { expect, it } from "vitest";
import { backToPlace, placeIn } from "../keep-place";

/** A list of lines 100 high in a box that begins 50 down the page. */
function listOf(heights: number[], scrollTop: number) {
  const list = {
    scrollTop,
    getBoundingClientRect: () => ({ top: 50 }) as DOMRect,
    querySelectorAll: () => lines as never,
  };
  const lines = heights.map((_, index) => ({
    isConnected: true,
    getBoundingClientRect: () => {
      const top = 50 - list.scrollTop + heights.slice(0, index).reduce((sum, each) => sum + each, 0);
      return { top, bottom: top + heights[index]! } as DOMRect;
    },
  }));
  return { list, lines };
}

it("keeps the line that shows first where it is when what stands above it gets higher", () => {
  const heights = [100, 100, 100];
  const { list, lines } = listOf(heights, 130);
  const place = placeIn(list)!;
  expect(place).toMatchObject({ line: lines[1], top: -30 });
  heights[0] = 260;
  backToPlace(list, place);
  expect(list.scrollTop).toBe(290);
  expect(placeIn(list)).toMatchObject({ line: lines[1], top: -30 });
  // What is under it moves nothing.
  heights[2] = 400;
  backToPlace(list, place);
  expect(list.scrollTop).toBe(290);
});

it("has no place to keep at the very top, where what is new shows, nor for a line that is gone", () => {
  expect(placeIn(listOf([100, 100], 4).list)).toBeNull();
  const { list, lines } = listOf([100, 100, 100], 130);
  const place = placeIn(list)!;
  lines[1]!.isConnected = false;
  backToPlace(list, { ...place, top: 500 });
  expect(list.scrollTop).toBe(130);
});
