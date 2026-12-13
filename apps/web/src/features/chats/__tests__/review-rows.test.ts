import { describe, expect, it } from "vitest";
import { emptyTree, loadTree, type TreeState } from "@/lib/tree/tree-state";
import type { ReviewFile } from "@/features/runs/to-review";
import { fullTree, node } from "@/test/fixtures";
import { changeSource, designArtboards, reviewRows, taskFileParts } from "../review-rows";

/*
 * The review card's rows (First Light): a file is a row, a task's file is its task, and a design's
 * files are one row, the design.
 */

const tree: TreeState = loadTree(
  emptyTree,
  fullTree([
    node({ id: "hc", name: "Hearth & Co.", kind: "folder", path: "/Hearth & Co." }),
    node({ id: "drop", name: "Holiday drop", kind: "folder", parentId: "hc", rootId: "hc", path: "/Hearth & Co./Holiday drop" }),
    node({ id: "brief", name: "Launch brief.md", parentId: "drop", rootId: "hc", path: "/Hearth & Co./Holiday drop/Launch brief.md" }),
    node({ id: "sheet", name: "Inventory.csv", parentId: "drop", rootId: "hc", path: "/Hearth & Co./Holiday drop/Inventory.csv", mediaType: "text/csv" }),
    node({ id: "photo", name: "Table.png", parentId: "drop", rootId: "hc", path: "/Hearth & Co./Holiday drop/Table.png", mediaType: "image/png" }),
    node({ id: "tasks", name: "Tasks", kind: "folder", parentId: "hc", rootId: "hc", path: "/Hearth & Co./Tasks" }),
    node({ id: "task", name: "HC-32 Shipping cutoff.md", parentId: "tasks", rootId: "hc", path: "/Hearth & Co./Tasks/HC-32 Shipping cutoff.md" }),
    node({ id: "guide", name: "Gift guide", kind: "folder", parentId: "drop", rootId: "hc", path: "/Hearth & Co./Holiday drop/Gift guide" }),
    node({ id: "manifest", name: "design.json", parentId: "guide", rootId: "hc", path: "/Hearth & Co./Holiday drop/Gift guide/design.json", mediaType: "application/json" }),
    node({ id: "boards", name: "artboards", kind: "folder", parentId: "guide", rootId: "hc", path: "/Hearth & Co./Holiday drop/Gift guide/artboards" }),
    node({ id: "post", name: "Launch post.html", parentId: "boards", rootId: "hc", path: "/Hearth & Co./Holiday drop/Gift guide/artboards/Launch post.html", mediaType: "text/html" }),
    node({ id: "story", name: "Story.html", parentId: "boards", rootId: "hc", path: "/Hearth & Co./Holiday drop/Gift guide/artboards/Story.html", mediaType: "text/html" }),
  ]),
);

const waiting = (nodeId: string): ReviewFile => {
  const found = tree.nodes.get(nodeId)!;
  return {
    nodeId,
    node: found,
    name: found.name,
    path: found.path,
    version: 2,
    reviewed: 1,
    agent: { id: "otterflo", name: "Otterflo" },
    runId: "run-1",
    device: null,
    updatedAt: found.updatedAt,
  };
};

describe("review rows", () => {
  it("makes a row of each file, a task of a task's file, and one row of a design's files, in order", () => {
    const rows = reviewRows(["brief", "post", "task", "manifest", "sheet", "story"].map(waiting), tree);
    expect(rows.map((row) => [row.kind, row.name, row.files.map((file) => file.nodeId)])).toEqual([
      ["file", "Launch brief.md", ["brief"]],
      ["design", "Gift guide", ["post", "manifest", "story"]],
      ["task", "Shipping cutoff", ["task"]],
      ["file", "Inventory.csv", ["sheet"]],
    ]);
    const design = rows[1]!;
    expect(design.node.id).toBe("guide");
    expect(design.path).toBe("/Hearth & Co./Holiday drop/Gift guide");
    expect(rows[2]!.taskKey).toBe("HC-32");
  });

  it("reads a task's key and title from its file's name", () => {
    expect(taskFileParts("HC-32 Confirm the shipping cutoff.md")).toEqual({ key: "HC-32", title: "Confirm the shipping cutoff" });
    expect(taskFileParts("hc-7.md")).toEqual({ key: "HC-7", title: "HC-7" });
    expect(taskFileParts("Notes.md")).toBeNull();
  });

  it("reads each row's line from the right file: a page, a sheet, a task, one artboard", () => {
    const [page, design, task, sheet] = reviewRows(["brief", "post", "manifest", "task", "sheet"].map(waiting), tree);
    expect(changeSource(page!, tree)).toMatchObject({ subject: "page", read: "text", file: { nodeId: "brief" } });
    expect(changeSource(design!, tree)).toMatchObject({ subject: "artboard", read: "text", file: { nodeId: "post" } });
    expect(changeSource(task!, tree)).toMatchObject({ subject: "task", read: "text" });
    expect(changeSource(sheet!, tree)).toMatchObject({ subject: "sheet", read: "sheet" });
  });

  it("reads nothing for an image, or for a design whose changes are on several artboards", () => {
    const [photo] = reviewRows([waiting("photo")], tree);
    expect(changeSource(photo!, tree)).toBeNull();
    const [design] = reviewRows(["post", "story", "manifest"].map(waiting), tree);
    expect(designArtboards(design!, tree).map((file) => file.nodeId)).toEqual(["post", "story"]);
    expect(changeSource(design!, tree)).toBeNull();
  });
});
