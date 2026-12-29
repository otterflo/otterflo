import { createElement } from "react";
import { describe, expect, it } from "vitest";
import { getNode } from "@/lib/tree/tree-state";
import { draw, drawTree, PRIVATE, rowsOf, TREE } from "./tree-fixture";

const { FolderMark } = await import("../folder-mark");

/*
 * A folder's mark in the lists and pickers outside the tree: "Agents work in" on a task, Move
 * to…, Save to Files, an export's folder, a repo's folder and the "…" in a file's path.
 */

const mark = (id: string, size?: "sm" | "xs") => draw(createElement(FolderMark, { folder: getNode(TREE, id)!, state: TREE, size }));

describe("a folder's mark outside the tree", () => {
  it("is the one its row in the tree has", () => {
    const rows = Object.fromEntries([...rowsOf(drawTree("teams")), ...rowsOf(drawTree("private"))].map(({ name, icon }) => [name, icon]));
    const folders = {
      General: "general",
      Marketing: "marketing",
      Studio: "studio",
      "Spring launch": "/Marketing/projects/Spring launch",
      Tasks: "/Marketing/tasks",
      Campaigns: "/Marketing/Campaigns",
      // A repo's folder.
      web: "/Engineering/web",
      Trips: "/Private/Trips",
    };
    for (const [name, id] of Object.entries(folders)) expect(mark(id), name).toBe(rows[name]);
  });

  it("is Private's for a person's own folder", () => {
    expect(mark(PRIVATE)).toContain('data-name="private"');
  });

  it("is 14px in a chip, whatever the folder is", () => {
    for (const id of ["general", "studio", PRIVATE, "/Marketing/projects/Spring launch", "/Marketing/Campaigns", "/Engineering/web"]) {
      expect(mark(id, "xs"), id).toContain("width:14px;height:14px");
    }
  });
});
