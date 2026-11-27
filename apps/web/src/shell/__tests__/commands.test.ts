import { describe, expect, it } from "vitest";
import { addEmails, slugify, slugProblem } from "@/features/onboarding/workspace-form";
import { matchText, rankByMatch } from "../commands";
import { clampSplitWidth } from "../split-view";

describe("palette matching", () => {
  it("highlights a contiguous match, preferring a word start", () => {
    expect(matchText("churn", "churn notes.md")?.ranges).toEqual([[0, 5]]);
    expect(matchText("Churn", "Churn model.xlsx")?.ranges).toEqual([[0, 5]]);
    expect(matchText("notes", "churn notes.md")?.ranges).toEqual([[6, 11]]);
    // "plan" inside "launch-plan" starts a word after the dash.
    expect(matchText("plan", "launch-plan.md")?.ranges).toEqual([[7, 11]]);
  });

  it("falls back to letters in order", () => {
    // Greedy: each letter takes its first place after the one before.
    expect(matchText("cnm", "churn notes.md")?.ranges).toEqual([
      [0, 1],
      [4, 5],
      [12, 13],
    ]);
    expect(matchText("xyz", "churn notes.md")).toBeNull();
  });

  it("ranks names that start with the query first", () => {
    const names = ["q4 roadmap.md", "launch-plan.md", "plan.md", "planning notes.md"];
    expect(rankByMatch(names, "plan", (name) => name).map(({ item }) => item)).toEqual([
      "plan.md",
      "planning notes.md",
      "launch-plan.md",
    ]);
    expect(rankByMatch(names, "plan", (name) => name, 1)).toHaveLength(1);
    // An empty query keeps the order and matches everything.
    expect(rankByMatch(names, "", (name) => name).map(({ item }) => item)).toEqual(names);
  });
});

describe("split widths", () => {
  it("stay between the panel's minimum and what the primary view needs", () => {
    expect(clampSplitWidth(480, 1200, 360, 320)).toBe(480);
    expect(clampSplitWidth(200, 1200, 360, 320)).toBe(360);
    expect(clampSplitWidth(1000, 1200, 360, 320)).toBe(879);
    // Too narrow for both: the panel keeps its minimum.
    expect(clampSplitWidth(480, 500, 360, 320)).toBe(360);
  });
});

describe("the create-workspace form", () => {
  it("makes the slug the API would", () => {
    expect(slugify("Northwind")).toBe("northwind");
    expect(slugify("Café Northwind!")).toBe("cafe-northwind");
    expect(slugify("  ---  ")).toBe("workspace");
    expect(slugify("a".repeat(60))).toHaveLength(40);
  });

  it("checks slugs people type", () => {
    expect(slugProblem("northwind-2")).toBeNull();
    expect(slugProblem("")).toBe("Enter a slug.");
    expect(slugProblem("-northwind")).not.toBeNull();
    expect(slugProblem("North")).not.toBeNull();
    expect(slugProblem("a".repeat(49))).toBe("Keep it to 48 characters.");
  });

  it("adds typed and pasted addresses once, and returns the rest", () => {
    expect(addEmails([], "sam@northwind.example, Dana@Northwind.example; <robin@northwind.example>\nnot-an-email")).toEqual({
      emails: ["sam@northwind.example", "dana@northwind.example", "robin@northwind.example"],
      rejected: ["not-an-email"],
    });
    expect(addEmails(["sam@northwind.example"], "SAM@northwind.example ").emails).toEqual(["sam@northwind.example"]);
  });
});
