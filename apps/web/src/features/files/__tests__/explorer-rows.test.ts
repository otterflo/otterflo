import { describe, expect, it } from "vitest";
import { childrenOf, emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { dropFolderOf, explorerRows, type ExplorerRow } from "../explorer-rows";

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

const ids = (rows: ExplorerRow[]) =>
  rows.map((row) =>
    row.type === "node"
      ? row.node.id
      : row.type === "plugins"
        ? `plugins:${row.root.id}`
        : row.type === "sources"
          ? `sources:${row.root.id}`
          : row.type === "heading"
            ? `— ${row.heading}`
            : `create:${row.parentId}`,
  );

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

describe("a teamspace's Projects and Not in a project labels in Home's tree", () => {
  const labeled = { pluginsFor: () => true, sourcesFor: () => true, projectLabelsFor: () => true };
  const teams = loadTree(
    emptyTree,
    fullTree([
      // Marketing: a project, the Tasks folder, a folder and a page.
      node({ id: "m", name: "Marketing", kind: "folder" }),
      node({ id: "m-projects", name: "Projects", kind: "folder", parentId: "m", rootId: "m" }),
      node({ id: "spring", name: "Spring launch", kind: "folder", parentId: "m-projects", rootId: "m" }),
      node({ id: "spring-md", name: "project.md", parentId: "spring", rootId: "m" }),
      node({ id: "m-tasks", name: "tasks", kind: "folder", parentId: "m", rootId: "m" }),
      node({ id: "m-brand", name: "Brand", kind: "folder", parentId: "m", rootId: "m" }),
      node({ id: "m-plan", name: "plan.md", parentId: "m", rootId: "m" }),
      // Ops: no Projects folder at all.
      node({ id: "o", name: "Ops", kind: "folder" }),
      node({ id: "o-notes", name: "notes.md", parentId: "o", rootId: "o" }),
      // Studio: an empty Projects folder.
      node({ id: "st", name: "Studio", kind: "folder" }),
      node({ id: "st-projects", name: "projects", kind: "folder", parentId: "st", rootId: "st" }),
      node({ id: "st-brief", name: "brief.md", parentId: "st", rootId: "st" }),
    ]),
  );
  const root = (id: string) => teams.nodes.get(id)!;

  it("draws the Projects folder as the label with its projects one level in, then Not in a project over the rest, Plugins last", () => {
    const rows = explorerRows(teams, [root("m")], new Set(["m"]), null, labeled);
    expect(ids(rows)).toEqual(["m", "— projects", "spring", "— rest", "sources:m", "m-tasks", "m-brand", "m-plan", "plugins:m"]);
    // Projects sit at the teamspace's child depth, as the labels do; a project's own folders stay rows.
    expect(rows.filter((row) => row.type !== "node" || row.node.id !== "m").every((row) => row.depth === 1)).toBe(true);
    const open = explorerRows(teams, [root("m")], new Set(["m", "spring"]), null, labeled);
    expect(ids(open)).toContain("spring-md");
    expect(open.find((row) => row.type === "node" && row.node.id === "spring-md")).toMatchObject({ depth: 2 });
  });

  it("lists a teamspace without projects directly, with no labels", () => {
    expect(ids(explorerRows(teams, [root("o")], new Set(["o"]), null, labeled))).toEqual(["o", "sources:o", "o-notes", "plugins:o"]);
  });

  it("keeps an empty Projects folder as its plain folder row, with no labels", () => {
    expect(ids(explorerRows(teams, [root("st")], new Set(["st"]), null, labeled))).toEqual(["st", "sources:st", "st-projects", "st-brief", "plugins:st"]);
  });

  it("puts a project being named under the Projects label", () => {
    const rows = explorerRows(teams, [root("m")], new Set(["m"]), { mode: "create", parentId: "m-projects", kind: "folder" }, labeled);
    expect(ids(rows).slice(0, 4)).toEqual(["m", "— projects", "create:m-projects", "spring"]);
  });

  it("moves what's dropped on the Projects label into the real Projects folder", () => {
    const rows = explorerRows(teams, [root("m")], new Set(["m"]), null, labeled);
    const label = rows.find((row) => row.type === "heading" && row.heading === "projects")!;
    const rest = rows.find((row) => row.type === "heading" && row.heading === "rest")!;
    expect(dropFolderOf(teams, label)).toBe("m-projects");
    expect(dropFolderOf(teams, rest)).toBeNull();
    // A row drops as before: a folder itself, a file into its folder.
    expect(dropFolderOf(teams, rows.find((row) => row.type === "node" && row.node.id === "m-brand")!)).toBe("m-brand");
    expect(dropFolderOf(teams, rows.find((row) => row.type === "node" && row.node.id === "m-plan")!)).toBe("m");
  });

  it("leaves Private as it is", () => {
    const rows = explorerRows(tree, [tree.nodes.get(PRIVATE_ROOT)!], new Set(), null, { flatten: true, projectLabelsFor: () => true });
    expect(rows.some((row) => row.type === "heading")).toBe(false);
  });
});
