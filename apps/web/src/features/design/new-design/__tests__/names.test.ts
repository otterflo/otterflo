import { describe, expect, it } from "vitest";
import { designName, designNameProblem, designStem, suggestedDesignName } from "../names";

describe("design names", () => {
  it("names the folder exactly as typed, trimmed: no .design is added", () => {
    expect(designName("Social posts")).toBe("Social posts");
    expect(designName("  Launch deck  ")).toBe("Launch deck");
    expect(designName("")).toBe("");
    expect(designName("   ")).toBe("");
  });

  it("reads a legacy name without its ending", () => {
    expect(designStem("social-posts.design")).toBe("social-posts");
    expect(designStem("Spring posts.DESIGN ")).toBe("Spring posts");
    expect(designStem("Social posts")).toBe("Social posts");
  });

  it("suggests the template's id, then a free name", () => {
    const taken = new Set(["social-posts", "social-posts 2"]);
    expect(suggestedDesignName("one-pager", (name) => taken.has(name))).toBe("one-pager");
    expect(suggestedDesignName("social-posts", (name) => taken.has(name))).toBe("social-posts 3");
    expect(suggestedDesignName("", () => false)).toBe("design");
  });

  it("says why a name can't be used", () => {
    const taken = (name: string) => name.toLowerCase() === "social-posts";
    expect(designNameProblem("", taken)).toBe("Enter a name.");
    expect(designNameProblem("a/b", taken)).toBe("Names can't contain “/”.");
    expect(designNameProblem("Social-Posts", taken)).toBe("Something named “Social-Posts” is already here.");
    expect(designNameProblem("launch", taken)).toBeNull();
  });
});
