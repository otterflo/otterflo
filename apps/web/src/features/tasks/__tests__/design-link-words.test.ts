import { describe, expect, it } from "vitest";
import { designChoices, designsNote, isInside, newDesignName, taskChoices } from "../design-link-words";

describe("isInside", () => {
  it("compares whole names in any case", () => {
    expect(isInside("/Marketing/projects/Spring launch/Social posts", "/marketing/Projects/spring launch")).toBe(true);
    expect(isInside("/Marketing/projects/Spring launch", "/Marketing/projects/Spring launch")).toBe(true);
    expect(isInside("/Marketing/projects/Spring launches/Posts", "/Marketing/projects/Spring launch")).toBe(false);
    expect(isInside("/Sales/tasks/SAL-1 Call.md", "/Marketing")).toBe(false);
  });
});

describe("designsNote", () => {
  it("says how many are linked", () => {
    expect(designsNote(2)).toBe("2 linked");
    expect(designsNote(1)).toBe("1 linked");
    expect(designsNote(0)).toBeNull();
  });
});

describe("newDesignName", () => {
  it("takes the task's title without characters file names can't hold", () => {
    expect(newDesignName("Draft holiday captions")).toBe("Draft holiday captions");
    expect(newDesignName("Q4: ads / social")).toBe("Q4 ads social");
    expect(newDesignName("  ")).toBe("Untitled design");
  });
});

describe("designChoices", () => {
  const design = (id: string, folderPath: string) => ({ node: { id }, folderPath });
  it("puts the task's own folder first and leaves out linked designs", () => {
    const designs = [
      design("a", "/Marketing/projects/Spring catalog"),
      design("b", "/Marketing/projects/Holiday drop"),
      design("c", "/Marketing/projects/Holiday drop/Old"),
      design("d", "/Sales"),
    ];
    const picked = designChoices(designs, "/Marketing/projects/Holiday drop", new Set(["c"]));
    expect(picked.map((each) => each.node.id)).toEqual(["b", "a", "d"]);
  });
  it("keeps the order without a folder", () => {
    expect(designChoices([design("a", "/x"), design("b", "/y")], null, new Set()).map((each) => each.node.id)).toEqual(["a", "b"]);
  });
});

describe("taskChoices", () => {
  const task = (id: string | null, path: string) => ({ id, path });
  it("puts the design's project first, then its team, and leaves out linked tasks and files without an ID", () => {
    const tasks = [
      task("SAL-1", "/Sales/tasks/SAL-1 Call Acme.md"),
      task("HC-3", "/Hearth/tasks/HC-3 Order boxes.md"),
      task("HC-12", "/Hearth/projects/Holiday drop/tasks/HC-12 Draft holiday captions.md"),
      task("HC-13", "/Hearth/projects/Holiday drop/tasks/HC-13 Schedule December posts.md"),
      task(null, "/Hearth/projects/Holiday drop/tasks/Notes.md"),
    ];
    const picked = taskChoices(tasks, "/Hearth/projects/Holiday drop/Holiday carousel", new Set(["HC-13"]));
    expect(picked.map((each) => each.id)).toEqual(["HC-12", "HC-3", "SAL-1"]);
  });
});
