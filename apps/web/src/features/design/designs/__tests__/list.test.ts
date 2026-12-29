import { describe, expect, it } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { filterDesigns, listDesigns, newestChange } from "../list";

const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "m", name: "Marketing", kind: "folder" }),
    node({ id: "s", name: "Sales", kind: "folder" }),
    // Marked by design.json: a plain folder.
    node({ id: "d0", name: "Social posts", kind: "folder", parentId: "m", rootId: "m", updatedAt: "2026-12-03T12:00:00Z" }),
    node({ id: "d0m", name: "design.json", parentId: "d0", rootId: "m" }),
    node({ id: "d0i", name: "index.html", parentId: "d0", rootId: "m" }),
    node({ id: "d0a", name: "artboards", kind: "folder", parentId: "d0", rootId: "m", updatedAt: "2026-12-03T13:00:00Z" }),
    // Legacy designs, still named .design.
    node({ id: "d1", name: "social-posts.design", kind: "folder", parentId: "m", rootId: "m", updatedAt: "2026-12-01T10:00:00Z" }),
    node({ id: "inner", name: "old.design", kind: "folder", parentId: "d1", rootId: "m", updatedAt: "2026-12-03T10:00:00Z" }),
    node({ id: "l", name: "Launch", kind: "folder", parentId: "m", rootId: "m" }),
    node({ id: "d2", name: "Q4 deck.Design", kind: "folder", parentId: "l", rootId: "m", updatedAt: "2026-12-02T10:00:00Z" }),
    node({ id: "d3", name: "pitch.design", kind: "folder", parentId: "s", rootId: "s", updatedAt: "2026-11-20T10:00:00Z" }),
    node({ id: "f", name: "notes.design", parentId: "s", rootId: "s", updatedAt: "2026-12-03T11:00:00Z" }),
    // A plain folder isn't a design.
    node({ id: "plain", name: "Mockups", kind: "folder", parentId: "s", rootId: "s", updatedAt: "2026-12-03T14:00:00Z" }),
    node({ id: "plainf", name: "design.md", parentId: "plain", rootId: "s" }),
  ]),
);

describe("the Designs page's list", () => {
  it("lists designs by their design.json and legacy .design folders, newest first, without designs inside designs or files named like one", () => {
    const designs = listDesigns(tree);
    expect(designs.map((design) => design.node.id)).toEqual(["d0", "d1", "d2", "d3"]);
    expect(designs[0]).toMatchObject({ stem: "Social posts", folderPath: "/Marketing" });
    // Something in it changed on December 3, after its own folder did.
    expect(designs[1]).toMatchObject({ stem: "social-posts", folderPath: "/Marketing", updatedAt: "2026-12-03T10:00:00Z" });
    expect(designs[2]).toMatchObject({ stem: "Q4 deck", folderPath: "/Marketing/Launch" });
  });

  it("goes by the last change to anything in a design, not by its folder's own time", () => {
    const claude = { userId: "u_alex", name: "Alex Morgan", agent: { id: "claude-code", name: "Claude Code" } };
    const drawn = loadTree(tree, {
      cursor: "11",
      full: false,
      nodes: [
        node({ id: "d3b", name: "artboards", kind: "folder", parentId: "d3", rootId: "s" }),
        node({ id: "d3a", name: "cover.html", parentId: "d3b", rootId: "s", updatedAt: "2026-12-04T09:00:00.120Z", updatedBy: claude }),
      ],
      removed: [],
    });
    const designs = listDesigns(drawn);
    expect(designs.map((design) => design.node.id)).toEqual(["d3", "d0", "d1", "d2"]);
    expect(designs[0]).toMatchObject({ updatedAt: "2026-12-04T09:00:00.120Z", updatedBy: claude });
    // What a closed section's dot goes by.
    expect(newestChange(designs)).toBe(Date.parse("2026-12-04T09:00:00.120Z"));
    expect(newestChange([])).toBeNull();
  });

  it("filters by name or folder, ignoring case", () => {
    const designs = listDesigns(tree);
    expect(filterDesigns(designs, "PITCH").map((design) => design.node.id)).toEqual(["d3"]);
    expect(filterDesigns(designs, "launch").map((design) => design.node.id)).toEqual(["d2"]);
    expect(filterDesigns(designs, "social").map((design) => design.node.id)).toEqual(["d0", "d1"]);
    expect(filterDesigns(designs, "  ")).toHaveLength(4);
  });
});
