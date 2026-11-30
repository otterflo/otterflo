import { describe, expect, it } from "vitest";
import { designName, designNameProblem, designStem, isDesignName, suggestedDesignName } from "../names";

describe("design names", () => {
  it("shows the stem and keeps .design", () => {
    expect(designStem("social-posts.design")).toBe("social-posts");
    expect(designStem("Spring posts.DESIGN ")).toBe("Spring posts");
    expect(designName("social-posts")).toBe("social-posts.design");
    expect(designName("social-posts.design")).toBe("social-posts.design");
    expect(designName("  Launch deck.Design  ")).toBe("Launch deck.design");
  });

  it("is empty when nothing but the extension is typed", () => {
    expect(designName("")).toBe("");
    expect(designName("   ")).toBe("");
    expect(designName(".design")).toBe("");
  });

  it("knows a design folder's name in any case", () => {
    expect(isDesignName("posts.design")).toBe(true);
    expect(isDesignName("posts.Design")).toBe(true);
    expect(isDesignName("posts.md")).toBe(false);
    expect(isDesignName("design")).toBe(false);
  });

  it("suggests the template's id, then a free name", () => {
    const taken = new Set(["social-posts.design", "social-posts 2.design"]);
    expect(suggestedDesignName("one-pager", (name) => taken.has(name))).toBe("one-pager.design");
    expect(suggestedDesignName("social-posts", (name) => taken.has(name))).toBe("social-posts 3.design");
    expect(suggestedDesignName("", () => false)).toBe("design.design");
  });

  it("says why a name can't be used", () => {
    const taken = (name: string) => name.toLowerCase() === "social-posts.design";
    expect(designNameProblem("", taken)).toBe("Enter a name.");
    expect(designNameProblem("a/b", taken)).toBe("Names can't contain “/”.");
    expect(designNameProblem("social-posts", taken)).toBe("Something named “social-posts.design” is already here.");
    expect(designNameProblem("launch", taken)).toBeNull();
  });
});
