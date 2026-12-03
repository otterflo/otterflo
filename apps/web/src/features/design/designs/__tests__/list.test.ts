import { describe, expect, it } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { filterDesigns, listDesigns } from "../list";

const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "m", name: "Marketing", kind: "folder" }),
    node({ id: "s", name: "Sales", kind: "folder" }),
    node({ id: "d1", name: "social-posts.design", kind: "folder", parentId: "m", rootId: "m", updatedAt: "2026-12-01T10:00:00Z" }),
    node({ id: "inner", name: "old.design", kind: "folder", parentId: "d1", rootId: "m", updatedAt: "2026-12-03T10:00:00Z" }),
    node({ id: "l", name: "Launch", kind: "folder", parentId: "m", rootId: "m" }),
    node({ id: "d2", name: "Q4 deck.Design", kind: "folder", parentId: "l", rootId: "m", updatedAt: "2026-12-02T10:00:00Z" }),
    node({ id: "d3", name: "pitch.design", kind: "folder", parentId: "s", rootId: "s", updatedAt: "2026-11-20T10:00:00Z" }),
    node({ id: "f", name: "notes.design", parentId: "s", rootId: "s", updatedAt: "2026-12-03T11:00:00Z" }),
  ]),
);

describe("the Designs page's list", () => {
  it("lists design folders, newest first, without designs inside designs or files named like one", () => {
    const designs = listDesigns(tree);
    expect(designs.map((design) => design.node.id)).toEqual(["d2", "d1", "d3"]);
    expect(designs[0]).toMatchObject({ stem: "Q4 deck", folderPath: "/Marketing/Launch" });
    expect(designs[1]).toMatchObject({ stem: "social-posts", folderPath: "/Marketing" });
  });

  it("filters by name or folder, ignoring case", () => {
    const designs = listDesigns(tree);
    expect(filterDesigns(designs, "PITCH").map((design) => design.node.id)).toEqual(["d3"]);
    expect(filterDesigns(designs, "launch").map((design) => design.node.id)).toEqual(["d2"]);
    expect(filterDesigns(designs, "  ")).toHaveLength(3);
  });
});
