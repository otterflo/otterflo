import { describe, expect, it } from "vitest";
import { childrenOf, emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { explorerRows, type ExplorerRow } from "../explorer-rows";

/*
 * The side panel's trees show the folders as they are on disk (contracts/side-panel.md): in a
 * teamspace and a project, its Projects and Tasks folders first, then the rest in the usual order;
 * each open teamspace ends with its Plugins row; Private shows its contents without its own row.
 */

const PRIVATE_ROOT = "0b9c3d20-1111-8222-9333-444455556666";

const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "s", name: "Sales", kind: "folder" }),
    node({ id: "s-archive", name: "Archive", kind: "folder", parentId: "s", rootId: "s" }),
    node({ id: "s-tasks", name: "Tasks", kind: "folder", parentId: "s", rootId: "s" }),
    node({ id: "s-projects", name: "projects", kind: "folder", parentId: "s", rootId: "s" }),
    node({ id: "s-brief", name: "brief.md", parentId: "s", rootId: "s" }),
    node({ id: "q1", name: "Q1 outreach", kind: "folder", parentId: "s-projects", rootId: "s" }),
    node({ id: "q1-md", name: "project.md", parentId: "q1", rootId: "s" }),
    node({ id: "q1-a", name: "Assets", kind: "folder", parentId: "q1", rootId: "s" }),
    node({ id: "q1-tasks", name: "tasks", kind: "folder", parentId: "q1", rootId: "s" }),
    node({ id: "q1-t", name: "SAL-1 Call Acme.md", parentId: "q1-tasks", rootId: "s" }),
    node({ id: "plain", name: "Plain", kind: "folder", parentId: "s-archive", rootId: "s" }),
    node({ id: "plain-tasks", name: "tasks", kind: "folder", parentId: "plain", rootId: "s" }),
    node({ id: "plain-a", name: "Alpha", kind: "folder", parentId: "plain", rootId: "s" }),
    node({ id: PRIVATE_ROOT, name: "Private", kind: "folder", rootId: PRIVATE_ROOT }),
    node({ id: "ideas", name: "Ideas", kind: "folder", parentId: PRIVATE_ROOT, rootId: PRIVATE_ROOT }),
    node({ id: "notes", name: "Notes to self.md", parentId: PRIVATE_ROOT, rootId: PRIVATE_ROOT }),
    node({ id: "marker", name: ".otterflo-demo", parentId: PRIVATE_ROOT, rootId: PRIVATE_ROOT }),
  ]),
);

const ids = (rows: ExplorerRow[]) => rows.map((row) => (row.type === "node" ? row.node.id : row.type === "plugins" ? `plugins:${row.root.id}` : `create:${row.parentId}`));

describe("the side panel's trees", () => {
  it("puts a teamspace's Projects and Tasks folders first, then the rest as on disk", () => {
    expect(childrenOf(tree, "s").map((child) => child.id)).toEqual(["s-projects", "s-tasks", "s-archive", "s-brief"]);
  });

  it("puts a project's Tasks folder first too", () => {
    expect(childrenOf(tree, "q1").map((child) => child.id)).toEqual(["q1-tasks", "q1-a", "q1-md"]);
  });

  it("puts a Tasks folder first in any folder, as Tasks lists them", () => {
    expect(childrenOf(tree, "plain").map((child) => child.id)).toEqual(["plain-tasks", "plain-a"]);
  });

  it("ends an open teamspace with its Plugins row, and never groups files into folders that aren't there", () => {
    const rows = explorerRows(tree, [tree.nodes.get("s")!], new Set(["s", "s-projects"]), null, { pluginsFor: () => true });
    expect(ids(rows)).toEqual(["s", "s-projects", "q1", "s-tasks", "s-archive", "s-brief", "plugins:s"]);
    expect(rows.at(-1)).toMatchObject({ type: "plugins", depth: 1 });
  });

  it("has no Plugins row for a closed teamspace, or one that isn't a team's", () => {
    expect(ids(explorerRows(tree, [tree.nodes.get("s")!], new Set(), null, { pluginsFor: () => true }))).toEqual(["s"]);
    expect(ids(explorerRows(tree, [tree.nodes.get("s")!], new Set(["s"]), null, { pluginsFor: () => false }))).not.toContain("plugins:s");
  });

  it("shows Private's contents at the top, without a row for Private itself, and no hidden files", () => {
    const rows = explorerRows(tree, [tree.nodes.get(PRIVATE_ROOT)!], new Set(), { mode: "create", parentId: PRIVATE_ROOT, kind: "file" }, { flatten: true });
    expect(ids(rows)).toEqual([`create:${PRIVATE_ROOT}`, "ideas", "notes"]);
    expect(rows.every((row) => row.depth === 0)).toBe(true);
  });
});

describe("Add to Favorites in the tree", () => {
  it("stars a node, a project.md row's project, and never a team folder", async () => {
    const { favoriteTarget } = await import("@/features/side-panel/favorite-target");
    expect(favoriteTarget(tree.nodes.get("s-brief"), tree)?.id).toBe("s-brief");
    expect(favoriteTarget(tree.nodes.get("q1-md"), tree)?.id).toBe("q1");
    expect(favoriteTarget(tree.nodes.get("s"), tree)).toBeNull();
    expect(favoriteTarget(null, tree)).toBeNull();
  });
});
