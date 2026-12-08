import { describe, expect, it } from "vitest";
import { isEmoji } from "../icon-value";
import { ALL_EMOJI, EMOJI_GROUPS, searchEmoji } from "../emoji-data";

describe("the emoji set", () => {
  it("holds only emoji an icon can be, each once", () => {
    expect(ALL_EMOJI.length).toBeGreaterThan(150);
    for (const entry of ALL_EMOJI) {
      expect(isEmoji(entry.emoji), entry.emoji).toBe(true);
      expect(entry.words.length).toBeGreaterThan(0);
    }
    for (const group of EMOJI_GROUPS) {
      const emoji = group.emoji.map((entry) => entry.emoji);
      expect(new Set(emoji).size, group.label).toBe(emoji.length);
    }
  });
});

describe("searchEmoji", () => {
  it("matches word starts, names first", () => {
    expect(searchEmoji("rock")[0]?.emoji).toBe("🚀");
    expect(searchEmoji("tree").map((entry) => entry.emoji)).toEqual(expect.arrayContaining(["🌳", "🎄"]));
    expect(searchEmoji("CHRISTMAS tree").map((entry) => entry.emoji)).toEqual(["🎄"]);
  });

  it("finds nothing for an empty query or a word nobody uses", () => {
    expect(searchEmoji("  ")).toEqual([]);
    expect(searchEmoji("zzzz")).toEqual([]);
  });
});
