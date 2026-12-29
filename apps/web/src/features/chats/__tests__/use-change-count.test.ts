import { describe, expect, it } from "vitest";
import { countBetween } from "../use-change-count";

const page = (...paragraphs: string[]) => paragraphs.join("\n\n");

describe("how many changes there are between two versions", () => {
  it("counts a page's changed passages, not its lines or its saves", () => {
    const before = page("# Roadmap", "January", "The invite screen.", "February", "Exports.");
    expect(countBetween(before, page("# Roadmap", "January", "The invite screen first.", "February", "Exports."))).toBe(1);
    expect(countBetween(before, page("# Roadmap", "January", "The invite screen first.", "February", "Exports, on a schedule."))).toBe(2);
  });

  it("counts a sheet's changed cells, and a row that came as one", () => {
    const before = [["Item", "Stock"], ["Mug", "12"], ["Cup", "3"]];
    expect(countBetween(before, [["Item", "Stock"], ["Mug", "9"], ["Cup", "4"]])).toBe(2);
    expect(countBetween(before, [...before, ["Bowl", "7"]])).toBe(1);
  });

  it("says nothing when nothing is different, or the two can't be compared", () => {
    expect(countBetween("The same.", "The same.")).toBeNull();
    expect(countBetween([["A"]], [["A"]])).toBeNull();
    expect(countBetween("A page.", [["A sheet"]])).toBeNull();
  });
});
