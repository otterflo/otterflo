import { describe, expect, it } from "vitest";
import { openingFirst } from "../activity-side-panel";
import { sectionMenuGroups } from "../section-frame";
import type { SectionMenuItem } from "../registry";

const item = (label: string, extra: Partial<SectionMenuItem> = {}): SectionMenuItem => ({ label, onSelect: () => {}, ...extra });
const labels = (groups: SectionMenuItem[][]) => groups.map((group) => group.map((entry) => entry.label));

describe("a section's ··· menu groups (the founder, 2026-12-13)", () => {
  it("puts what makes something new first, then the view, then the rest, then settings", () => {
    const header = [item("New file", { group: "new" }), item("New folder", { group: "new" }), item("Collapse all folders", { group: "view" })];
    const menu = [item("New team folder", { group: "new" }), item("Show hidden files", { checked: false })];
    expect(labels(sectionMenuGroups(null, header, menu))).toEqual([
      ["New file", "New folder", "New team folder"],
      ["Collapse all folders"],
      ["Show hidden files"],
    ]);
  });

  it("counts a section's own new item as new, and leaves empty groups out", () => {
    expect(labels(sectionMenuGroups(item("New chat"), [], [item("Something else")]))).toEqual([["New chat"], ["Something else"]]);
    expect(sectionMenuGroups(null, [], [])).toEqual([]);
  });
});

describe("the header buttons of a folded section", () => {
  it("open it before a new file or folder gets its name among its rows, and leave it alone otherwise", () => {
    const done: string[] = [];
    const run = (label: string, group: SectionMenuItem["group"]) => item(label, { group, disabled: label === "New folder", onSelect: () => done.push(label) });
    const [file, folder, collapse] = openingFirst([run("New file", "new"), run("New folder", "new"), run("Collapse all folders", "view")], () => done.push("opened"));
    file!.onSelect();
    collapse!.onSelect();
    expect(done).toEqual(["opened", "New file", "Collapse all folders"]);
    // Everything else about a button stays.
    expect(folder).toMatchObject({ label: "New folder", disabled: true });
  });
});
