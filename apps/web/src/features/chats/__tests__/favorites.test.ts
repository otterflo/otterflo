import { describe, expect, it } from "vitest";
import { isFavorite, MAX_FAVORITES, toggleFavorite, withFavorite } from "../favorites";

/* The model picker's favorites: kept by row key, the newest last, at most twelve. */

describe("favorites", () => {
  it("adds a row at the end and takes it out again", () => {
    const one = toggleFavorite([], "otterflo|anthropic/claude-opus-5-5");
    expect(one).toEqual(["otterflo|anthropic/claude-opus-5-5"]);
    const two = toggleFavorite(one, "claude-code");
    expect(two).toEqual(["otterflo|anthropic/claude-opus-5-5", "claude-code"]);
    expect(isFavorite(two, "claude-code")).toBe(true);
    expect(toggleFavorite(two, "otterflo|anthropic/claude-opus-5-5")).toEqual(["claude-code"]);
    expect(isFavorite(toggleFavorite(two, "claude-code"), "claude-code")).toBe(false);
  });

  it("keeps a row once, moving it to the end when it's added again", () => {
    expect(withFavorite(["a", "b"], "a", true)).toEqual(["b", "a"]);
    expect(withFavorite(["a", "b"], "c", false)).toEqual(["a", "b"]);
  });

  it("lets go of the oldest past twelve", () => {
    const full = Array.from({ length: MAX_FAVORITES }, (_, index) => `row-${index}`);
    const next = withFavorite(full, "new", true);
    expect(next).toHaveLength(MAX_FAVORITES);
    expect(next[0]).toBe("row-1");
    expect(next.at(-1)).toBe("new");
  });
});
