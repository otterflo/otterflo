import { describe, expect, it } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { fileRole, isDesignName, isDesignNode, renamedName, renameParts } from "../display-name";
import { explorerRows } from "../explorer-rows";
import { targetFolderId } from "../tree-ops";

/* A design is a `.design` folder that Files shows as one item (contracts/design.md, "In Files"). */

const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "m", name: "Marketing", kind: "folder" }),
    node({ id: "d", name: "social-posts.design", kind: "folder", parentId: "m", rootId: "m", path: "/Marketing/social-posts.design" }),
    node({ id: "ab", name: "artboards", kind: "folder", parentId: "d", rootId: "m" }),
    node({ id: "a1", name: "k3f9x2ab.html", parentId: "ab", rootId: "m" }),
    node({ id: "f", name: "Launch", kind: "folder", parentId: "m", rootId: "m" }),
  ]),
);

describe("designs in Files", () => {
  it("knows a design by its name, in any case", () => {
    expect(isDesignName("social-posts.design")).toBe(true);
    expect(isDesignName("Q4.DESIGN")).toBe(true);
    expect(isDesignName(".design")).toBe(false);
    expect(isDesignName("design")).toBe(false);
    expect(isDesignNode({ kind: "folder", name: "a.design" })).toBe(true);
    expect(isDesignNode({ kind: "file", name: "a.design" })).toBe(false);
    expect(isDesignNode(undefined)).toBe(false);
  });

  it("gives a design its own role, for its icon", () => {
    expect(fileRole(tree.nodes.get("d")!, tree)).toBe("design");
    expect(fileRole(tree.nodes.get("f")!, tree)).toBe("folder");
  });

  it("shows a design as one row, never its files", () => {
    const rows = explorerRows(tree, [tree.nodes.get("m")!], new Set(["m", "d", "ab"]), null);
    expect(rows.map((row) => (row.type === "node" ? row.node.name : "new"))).toEqual(["Marketing", "Launch", "social-posts.design"]);
  });

  it("puts new files beside a selected design, not inside it", () => {
    expect(targetFolderId(tree, "d")).toBe("m");
    expect(targetFolderId(tree, "f")).toBe("f");
  });

  it("keeps the .design ending when renaming", () => {
    expect(renameParts("social-posts.design")).toEqual({ value: "social-posts", suffix: ".design" });
    expect(renamedName("social-posts.design", " spring posts ")).toBe("spring posts.design");
    expect(renamedName("social-posts.design", "spring.design")).toBe("spring.design");
    expect(renamedName("social-posts.design", "  ")).toBe("");
  });
});
