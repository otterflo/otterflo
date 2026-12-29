import { describe, expect, it } from "vitest";
import { isStill } from "../still";

describe("lines that move under a pointer", () => {
  it("stand still when older ones come under them, and not when a new one comes on top", () => {
    expect(isStill(["b", "a"], ["b", "a", "older"])).toBe(true);
    expect(isStill([], ["b"])).toBe(true);
    expect(isStill(["b", "a"], ["c", "b", "a"])).toBe(false);
    // One that was further down has news: it goes to the top.
    expect(isStill(["b", "a"], ["a", "b"])).toBe(false);
    expect(isStill(["b", "a"], ["b"])).toBe(false);
  });
});
