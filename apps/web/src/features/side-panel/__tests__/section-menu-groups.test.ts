import { describe, expect, it } from "vitest";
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
    expect(labels(sectionMenuGroups(item("New chat"), [], [item("Open Chats page")]))).toEqual([["New chat"], ["Open Chats page"]]);
    expect(sectionMenuGroups(null, [], [])).toEqual([]);
  });
});
