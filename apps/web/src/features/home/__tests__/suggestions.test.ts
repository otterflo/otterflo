import { describe, expect, it } from "vitest";
import { clip, homeSuggestions, teamSuggestions } from "../suggestions";

const HEARTH = { teamId: "t-hearth", name: "Hearth & Co.", rootId: "r-hearth" };
const FERNWAY = { teamId: "t-fernway", name: "Fernway", rootId: "r-fernway" };

describe("Home's suggestions", () => {
  it("come from the busiest teamspace, others' comments and a document, each in its teamspace", () => {
    const suggestions = homeSuggestions({
      teams: [HEARTH, FERNWAY],
      comments: [{ author: "Sam Taylor", title: "Social posts", rootId: "r-hearth" }],
      documents: [{ title: "Fernway launch email", rootId: "r-fernway" }],
      projects: [],
    });
    expect(suggestions).toEqual([
      { text: "Summarize the week for Hearth & Co.", scope: HEARTH },
      { text: "Turn Sam's comments into to-dos", scope: HEARTH },
      { text: "Pick up where I left off in Fernway launch email", scope: FERNWAY },
    ]);
  });

  it("are three sentences for the whole workspace when there is no work yet", () => {
    const suggestions = homeSuggestions({ teams: [], comments: [], documents: [], projects: [] });
    expect(suggestions).toHaveLength(3);
    expect(suggestions.every((suggestion) => suggestion.scope === null)).toBe(true);
  });

  it("never repeat, and clip long titles", () => {
    expect(clip("A very long document title that goes on and on and on")).toHaveLength(36);
    const suggestions = homeSuggestions({ teams: [HEARTH], comments: [], documents: [], projects: [{ name: "Holiday drop", rootId: "r-hearth" }] });
    expect(new Set(suggestions.map((suggestion) => suggestion.text)).size).toBe(3);
    expect(suggestions[1]).toEqual({ text: "Write a status update for Holiday drop", scope: HEARTH });
  });
});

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
});
