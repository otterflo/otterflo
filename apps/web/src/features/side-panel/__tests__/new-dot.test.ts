import { describe, expect, it } from "vitest";
import { hasNews } from "../new-dot";

describe("the new dot", () => {
  it("shows on a collapsed section with something newer than it showed while open", () => {
    expect(hasNews(true, 200, 100)).toBe(true);
    expect(hasNews(true, 100, 100)).toBe(false);
  });

  it("never shows on an open section, or before the section was ever seen", () => {
    expect(hasNews(false, 200, 100)).toBe(false);
    expect(hasNews(true, 200, null)).toBe(false);
    expect(hasNews(true, null, 100)).toBe(false);
  });
});
