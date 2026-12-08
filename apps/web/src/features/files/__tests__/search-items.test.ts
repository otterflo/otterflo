import { describe, expect, it } from "vitest";
import { emptyTree, listFiles, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { searchItems } from "../search-items";

const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "m", name: "Marketing", kind: "folder" }),
    node({ id: "projects", name: "Projects", kind: "folder", parentId: "m", rootId: "m" }),
    node({ id: "launch", name: "Spring launch", kind: "folder", parentId: "projects", rootId: "m" }),
    node({ id: "pmd", name: "project.md", parentId: "launch", rootId: "m" }),
    node({ id: "p", name: "Social posts", kind: "folder", parentId: "launch", rootId: "m" }),
    node({ id: "pm", name: "design.json", parentId: "p", rootId: "m" }),
    node({ id: "pi", name: "index.html", parentId: "p", rootId: "m" }),
    node({ id: "brief", name: "brief.md", parentId: "launch", rootId: "m" }),
  ]),
);

const entries = (ids: string[]) => ids.map((id) => listFiles(tree).find((entry) => entry.node.id === id)!);

describe("searchItems", () => {
  it("lists a design once, as the design, for any of its files", () => {
    const items = searchItems(entries(["pm", "pi", "brief"]), tree, "launch");
    expect(items.map((item) => [item.node.id, item.kind, item.name])).toEqual([
      ["p", "design", "Social posts"],
      ["brief", "file", null],
    ]);
  });

  it("lists a project.md as its project", () => {
    expect(searchItems(entries(["pmd"]), tree, "spring").map((item) => [item.node.id, item.kind, item.name])).toEqual([["pmd", "project", "Spring launch"]]);
  });

  it("finds a file inside a design by its exact name", () => {
    expect(searchItems(entries(["pi"]), tree, "index.html").map((item) => [item.node.id, item.kind])).toEqual([["pi", "file"]]);
  });
});
