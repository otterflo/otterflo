import { describe, expect, it } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { fileRole, isDesignNode, isLegacyDesignName, renamedName, renameParts } from "../display-name";
import { explorerRows } from "../explorer-rows";
import { targetFolderId } from "../tree-ops";

/*
 * A design is a folder marked by its design.json (or a legacy `.design` folder) that Files shows
 * as one item (contracts/design.md, "Marked by design.json", "In Files").
 */

const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "m", name: "Marketing", kind: "folder" }),
    node({ id: "d", name: "social-posts.design", kind: "folder", parentId: "m", rootId: "m", path: "/Marketing/social-posts.design" }),
    node({ id: "ab", name: "artboards", kind: "folder", parentId: "d", rootId: "m" }),
    node({ id: "a1", name: "k3f9x2ab.html", parentId: "ab", rootId: "m" }),
    node({ id: "p", name: "Social posts", kind: "folder", parentId: "m", rootId: "m", path: "/Marketing/Social posts" }),
    node({ id: "pm", name: "Design.JSON", parentId: "p", rootId: "m" }),
    node({ id: "pi", name: "index.html", parentId: "p", rootId: "m" }),
    node({ id: "pab", name: "artboards", kind: "folder", parentId: "p", rootId: "m" }),
    node({ id: "pa1", name: "instagram-post.html", parentId: "pab", rootId: "m" }),
    node({ id: "f", name: "Launch", kind: "folder", parentId: "m", rootId: "m" }),
    node({ id: "fj", name: "design.json", kind: "folder", parentId: "f", rootId: "m" }),
  ]),
);

describe("designs in Files", () => {
  it("knows a design by its design.json, in any case", () => {
    expect(isDesignNode(tree.nodes.get("p"), tree)).toBe(true);
    // Without the tree only a legacy name can tell.
    expect(isDesignNode(tree.nodes.get("p"))).toBe(false);
    // A folder named design.json doesn't mark its folder.
    expect(isDesignNode(tree.nodes.get("f"), tree)).toBe(false);
    expect(isDesignNode(tree.nodes.get("ab"), tree)).toBe(false);
    expect(isDesignNode(tree.nodes.get("pm"), tree)).toBe(false);
    expect(isDesignNode(undefined, tree)).toBe(false);
  });

  it("still knows a legacy .design folder by its name, in any case", () => {
    expect(isLegacyDesignName("social-posts.design")).toBe(true);
    expect(isLegacyDesignName("Q4.DESIGN")).toBe(true);
    expect(isLegacyDesignName(".design")).toBe(false);
    expect(isLegacyDesignName("design")).toBe(false);
    expect(isDesignNode({ id: "x", kind: "folder", name: "a.design" })).toBe(true);
    expect(isDesignNode({ id: "x", kind: "file", name: "a.design" })).toBe(false);
    expect(isDesignNode(tree.nodes.get("d"), tree)).toBe(true);
  });

  it("gives a design its own role, for its icon", () => {
    expect(fileRole(tree.nodes.get("d")!, tree)).toBe("design");
    expect(fileRole(tree.nodes.get("p")!, tree)).toBe("design");
    expect(fileRole(tree.nodes.get("f")!, tree)).toBe("folder");
  });

  it("shows a design as one row, never its files: not design.json, not index.html", () => {
    const rows = explorerRows(tree, [tree.nodes.get("m")!], new Set(["m", "d", "ab", "p", "pab"]), null);
    expect(rows.map((row) => (row.type === "node" ? row.node.name : "new"))).toEqual(["Marketing", "Launch", "Social posts", "social-posts.design"]);
  });

  it("puts new files beside a selected design, not inside it", () => {
    expect(targetFolderId(tree, "d")).toBe("m");
    expect(targetFolderId(tree, "p")).toBe("m");
    expect(targetFolderId(tree, "f")).toBe("f");
  });

  it("keeps a legacy .design ending when renaming, and renames a marked design like any folder", () => {
    expect(renameParts("social-posts.design")).toEqual({ value: "social-posts", suffix: ".design" });
    expect(renamedName("social-posts.design", " spring posts ")).toBe("spring posts.design");
    expect(renamedName("social-posts.design", "spring.design")).toBe("spring.design");
    expect(renamedName("social-posts.design", "  ")).toBe("");
    expect(renameParts("Social posts")).toEqual({ value: "Social posts", suffix: null });
    expect(renamedName("Social posts", " Spring posts ")).toBe("Spring posts");
  });
});
