import { describe, expect, it } from "vitest";
import type { StorageNode } from "@/lib/storage/types";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { newItemFolder, openFoldersIn, sectionOf } from "../collapse-folders";

const author = { id: "u1", name: "Alex Morgan", agent: null } as unknown as StorageNode["updatedBy"];
const folder = (id: string, parentId: string | null, name: string, path: string): StorageNode => ({
  id,
  parentId,
  rootId: "root",
  kind: "folder",
  name,
  path,
  updatedAt: "2026-12-13T10:00:00Z",
  updatedBy: author,
});

// A private root's id has version 8 (features/files/my-files.ts, isPrivateRootId).
const PRIVATE = "0193c0de-0000-8000-8000-000000000001";

const state = loadTree(emptyTree, {
  full: true,
  cursor: "1",
  removed: [],
  nodes: [
    folder("marketing", null, "Marketing", "/Marketing"),
    folder("drop", "marketing", "Holiday drop", "/Marketing/Holiday drop"),
    folder("sales", null, "Sales", "/Sales"),
    folder(PRIVATE, null, "Alex Morgan", "/Alex Morgan"),
    folder("ideas", PRIVATE, "Ideas", "/Alex Morgan/Ideas"),
    { ...folder("brief", "drop", "Launch brief.md", "/Marketing/Holiday drop/Launch brief.md"), kind: "file" },
  ],
});

describe("Collapse all folders", () => {
  it("closes the open team folders and their open folders, not the person's Private ones", () => {
    expect(openFoldersIn(state, ["marketing", "drop", "ideas", PRIVATE, "sales"], "teams")).toEqual(["marketing", "drop", "sales"]);
  });

  it("leaves ids the tree doesn't know alone, and has nothing to do when nothing is open", () => {
    expect(openFoldersIn(state, ["gone", "drop"], "teams")).toEqual(["drop"]);
    expect(openFoldersIn(state, [], "teams")).toEqual([]);
  });

  it("in Private, closes only Private's folders", () => {
    expect(openFoldersIn(state, ["marketing", "drop", "ideas", PRIVATE, "sales"], "private")).toEqual(["ideas", PRIVATE]);
  });
});

describe("the section a file is listed in", () => {
  it("is Team Folders or Private by its root, and Shared with you for one whose root the person can't see", () => {
    expect(sectionOf(state, "brief")).toBe("teamspaces");
    expect(sectionOf(state, "sales")).toBe("teamspaces");
    expect(sectionOf(state, "ideas")).toBe("private");
    const shared = loadTree(emptyTree, { full: true, cursor: "1", removed: [], nodes: [folder("plan", "0193c0de-0000-8000-8000-000000000002", "Plan", "/Sam Taylor/Plan")] });
    expect(sectionOf(shared, "plan")).toBe("shared");
  });
});

describe("New file and New folder", () => {
  it("make it in the selected folder, or beside the selected file", () => {
    expect(newItemFolder(state, "drop", "general", "teams")).toEqual({ folderId: "drop", rootId: "marketing" });
    expect(newItemFolder(state, "brief", "general", "teams")).toEqual({ folderId: "drop", rootId: "marketing" });
    expect(newItemFolder(state, "sales", "general", "teams")).toEqual({ folderId: "sales", rootId: "sales" });
  });

  it("fall back to General when nothing in a team folder is selected, and to nothing without it", () => {
    expect(newItemFolder(state, "ideas", "marketing", "teams")).toEqual({ folderId: "marketing", rootId: "marketing" });
    expect(newItemFolder(state, null, "marketing", "teams")).toEqual({ folderId: "marketing", rootId: "marketing" });
    expect(newItemFolder(state, null, null, "teams")).toBeNull();
  });

  it("in Private, make it in the selected Private folder, else in Private itself", () => {
    expect(newItemFolder(state, "ideas", PRIVATE, "private")).toEqual({ folderId: "ideas", rootId: PRIVATE });
    expect(newItemFolder(state, "drop", PRIVATE, "private")).toEqual({ folderId: PRIVATE, rootId: PRIVATE });
  });
});
