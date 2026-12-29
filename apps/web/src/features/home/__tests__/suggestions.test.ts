import { describe, expect, it } from "vitest";
import { clip, teamSuggestions } from "../suggestions";

const HEARTH = { teamId: "t-hearth", name: "Hearth & Co.", rootId: "r-hearth" };

describe("a teamspace's suggestions", () => {
  it("use only that teamspace's work, all in its scope", () => {
    const suggestions = teamSuggestions(HEARTH, {
      comments: [{ author: "Dana Brooks", title: "Pricing", rootId: "r-fernway" }],
      documents: [],
      projects: [{ name: "Q1 outreach", rootId: "r-hearth" }],
    });
    expect(suggestions.map((suggestion) => suggestion.text)).toEqual([
      "Summarize this week's work in Hearth & Co.",
      "Write a status update for Q1 outreach",
      "List what's waiting on people in Hearth & Co.",
    ]);
    expect(suggestions.every((suggestion) => suggestion.scope === HEARTH)).toBe(true);
  });

  it("never repeat, and clip long titles", () => {
    expect(clip("A very long document title that goes on and on and on")).toHaveLength(36);
    const suggestions = teamSuggestions(HEARTH, {
      comments: [{ author: "Sam Taylor", title: "Social posts", rootId: "r-hearth" }],
      documents: [{ title: "Holiday drop, everything we decided about it", rootId: "r-hearth" }],
      projects: [],
    }).map((suggestion) => suggestion.text);
    expect(new Set(suggestions).size).toBe(3);
    expect(suggestions).toContain("Turn Sam's comments into to-dos");
    expect(suggestions[2]).toBe("Pick up where I left off in Holiday drop, everything we decided…");
  });
});
