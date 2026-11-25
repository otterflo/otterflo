import { describe, expect, it } from "vitest";
import { stackChips } from "../chip-layout";

describe("warning chips beside an artboard", () => {
  it("centers each chip on its element when there is room", () => {
    expect(stackChips([100, 300], 30, 6)).toEqual([85, 285]);
  });

  it("pushes a chip down past the one above it", () => {
    expect(stackChips([100, 110, 112], 30, 6)).toEqual([85, 121, 157]);
  });

  it("keeps the order given, whatever the order on the artboard", () => {
    expect(stackChips([300, 100], 30, 6)).toEqual([285, 85]);
    expect(stackChips([110, 100], 30, 6)).toEqual([121, 85]);
  });

  it("has nothing for no anchors", () => {
    expect(stackChips([], 30, 6)).toEqual([]);
  });
});
