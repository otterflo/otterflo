import { describe, expect, it } from "vitest";
import { clampTaskPropertiesWidth, resizeTaskProperties, TASK_PROPERTIES_WIDTH } from "../properties-width";

describe("the Properties panel's width", () => {
  it("widens when its left edge is dragged left, and narrows when dragged right", () => {
    expect(resizeTaskProperties(240, -40)).toBe(280);
    expect(resizeTaskProperties(240, 30)).toBe(210);
  });

  it("stays between its bounds", () => {
    expect(resizeTaskProperties(390, -100)).toBe(TASK_PROPERTIES_WIDTH.max);
    expect(resizeTaskProperties(210, 100)).toBe(TASK_PROPERTIES_WIDTH.min);
  });

  it("reads a stored width that's out of bounds or not a number as a usable one", () => {
    expect(clampTaskPropertiesWidth(9999)).toBe(TASK_PROPERTIES_WIDTH.max);
    expect(clampTaskPropertiesWidth(Number.NaN)).toBe(TASK_PROPERTIES_WIDTH.default);
    expect(clampTaskPropertiesWidth(255.6)).toBe(256);
  });
});
