import { describe, expect, it } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import type { SearchResult } from "../api";
import { itemResults } from "../result-items";

const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "m", name: "Fernway", kind: "folder" }),
    node({ id: "projects", name: "Projects", kind: "folder", parentId: "m", rootId: "m" }),
    node({ id: "launch", name: "Spring launch", kind: "folder", parentId: "projects", rootId: "m" }),
    node({ id: "pmd", name: "project.md", parentId: "launch", rootId: "m" }),
    node({ id: "d", name: "App screens", kind: "folder", parentId: "launch", rootId: "m" }),
    node({ id: "dj", name: "design.json", parentId: "d", rootId: "m" }),
    node({ id: "di", name: "index.html", parentId: "d", rootId: "m" }),
  ]),
);

const file = (nodeId: string, title: string, path: string): SearchResult =>
  ({ kind: "file", title, path, nodeId, taskId: null, chatId: null, messageId: null, commentId: null }) as SearchResult;

describe("itemResults", () => {
  it("shows a design once for its files, and a project.md as its project", () => {
    const results = itemResults(
      [file("dj", "design.json", "/Fernway/Projects/Spring launch/App screens/design.json"), file("di", "index.html", "/Fernway/Projects/Spring launch/App screens/index.html"), file("pmd", "project.md", "/Fernway/Projects/Spring launch/project.md")],
      tree,
      "launch",
    );
    expect(results.map((result) => [result.nodeId, result.item, result.title, result.path])).toEqual([
      ["d", "design", "App screens", "/Fernway/Projects/Spring launch/App screens"],
      ["pmd", "project", "Spring launch", "/Fernway/Projects/Spring launch"],
    ]);
  });

  it("keeps a design's file found by its exact name", () => {
    expect(itemResults([file("di", "index.html", "/x/index.html")], tree, "index.html").map((result) => [result.nodeId, result.item])).toEqual([["di", undefined]]);
  });
});
