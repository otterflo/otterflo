import { describe, expect, it } from "vitest";
import { childrenOf, emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { explorerRows, foldersToExpand } from "../explorer-rows";

/*
 * The side panel's ··· › Expand all folders: every folder the tree shows, breadth first, stopping
 * at a cap so a huge workspace stays quick; hidden folders only while they show.
 */

const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "s", name: "Sales", kind: "folder" }),
    node({ id: "a", name: "Archive", kind: "folder", parentId: "s", rootId: "s" }),
    node({ id: "a1", name: "2025", kind: "folder", parentId: "a", rootId: "s" }),
    node({ id: "a2", name: "Q1", kind: "folder", parentId: "a1", rootId: "s" }),
    node({ id: "a3", name: "Week 1", kind: "folder", parentId: "a2", rootId: "s" }),
    node({ id: "hidden", name: ".cache", kind: "folder", parentId: "s", rootId: "s" }),
    node({ id: "design", name: "Landing", kind: "folder", parentId: "s", rootId: "s" }),
    node({ id: "design-json", name: "design.json", parentId: "design", rootId: "s" }),
    node({ id: "brief", name: "brief.md", parentId: "s", rootId: "s" }),
    node({ id: "m", name: "Marketing", kind: "folder" }),
    node({ id: "m1", name: "Ads", kind: "folder", parentId: "m", rootId: "m" }),
  ]),
);
const roots = childrenOf(tree, null);

describe("Expand all folders", () => {
  it("opens every folder the tree shows, but not a design's insides or hidden folders", () => {
    const { ids, capped } = foldersToExpand(tree, roots, { depth: 10 });
    expect(new Set(ids)).toEqual(new Set(["s", "m", "a", "m1", "a1", "a2", "a3"]));
    expect(capped).toBe(false);
  });

  it("opens hidden folders too while hidden files show", () => {
    expect(foldersToExpand(tree, roots, { depth: 10, showHidden: true }).ids).toContain("hidden");
  });

  it("stops at the depth cap, and says so", () => {
    const { ids, capped } = foldersToExpand(tree, roots, { depth: 2 });
    expect(new Set(ids)).toEqual(new Set(["s", "m", "a", "m1"]));
    expect(capped).toBe(true);
  });

  it("stops at the folder cap, breadth first, and says so", () => {
    const { ids, capped } = foldersToExpand(tree, roots, { folders: 3, depth: 10 });
    // Both team folders first (a level at a time), then one folder of the next level.
    expect(ids).toHaveLength(3);
    expect(new Set(ids.slice(0, 2))).toEqual(new Set(["s", "m"]));
    expect(capped).toBe(true);
  });

  it("has defaults that keep a big workspace responsive (300 folders, 4 levels)", () => {
    const big = loadTree(
      emptyTree,
      fullTree([
        node({ id: "root", name: "Big", kind: "folder" }),
        ...Array.from({ length: 400 }, (_, index) => node({ id: `f${index}`, name: `Folder ${index}`, kind: "folder", parentId: "root", rootId: "root" })),
      ]),
    );
    const { ids, capped } = foldersToExpand(big, childrenOf(big, null));
    expect(ids).toHaveLength(300);
    expect(capped).toBe(true);
  });
});

describe("Show hidden files", () => {
  it("shows dot-named files and folders only while it's on", () => {
    const expanded = new Set(["s"]);
    const shown = (showHidden: boolean) => explorerRows(tree, roots, expanded, null, { showHidden }).map((row) => (row.type === "node" ? row.node.id : row.type));
    expect(shown(false)).not.toContain("hidden");
    expect(shown(true)).toContain("hidden");
  });
});
