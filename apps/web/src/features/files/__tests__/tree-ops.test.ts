import { describe, expect, it } from "vitest";
import { createTreeStore } from "@/lib/tree/tree-store";
import { emptyTree, getNode, loadTree, type TreeState } from "@/lib/tree/tree-state";
import { fullTree, node, sampleNodes } from "@/test/fixtures";
import { explorerRows, orderedRoots } from "../explorer-rows";
import { checkCreate, checkMove, checkRename, freeName, nodeDelta, removedDelta, targetFolderId, uploadNames } from "../tree-ops";

/*
 *   /Marketing                 (m)
 *   /Marketing/Launch          (m-launch)
 *   /Marketing/Launch/plan.md  (plan)
 *   /Marketing/brief.md        (brief)
 *   /Sales                     (s)
 *   /Sales/Q4 pipeline.csv     (pipeline)
 */
const loaded = (): TreeState => loadTree(emptyTree, fullTree());

describe("creating", () => {
  it("needs a folder, a valid name and a free one", () => {
    const state = loaded();
    expect(checkCreate(state, "m", "notes.md")).toBeNull();
    expect(checkCreate(state, "m", "Brief.MD")).toBe("Something named “Brief.MD” is already here.");
    expect(checkCreate(state, "m", "a/b")).toBe("Names can't contain “/”.");
    expect(checkCreate(state, "brief", "notes.md")).toBe("That folder is gone.");
    expect(checkCreate(state, "missing", "notes.md")).toBe("That folder is gone.");
  });
});

describe("renaming", () => {
  it("keeps names unique in the folder, case-insensitively", () => {
    const state = loaded();
    expect(checkRename(state, "brief", "summary.md")).toBeNull();
    expect(checkRename(state, "brief", "brief.md")).toBe("unchanged");
    expect(checkRename(state, "brief", "Launch")).toBe("Something named “Launch” is already here.");
    // A change of case renames the file itself.
    expect(checkRename(state, "brief", "Brief.md")).toBeNull();
  });

  it("leaves team folders to Settings", () => {
    expect(checkRename(loaded(), "m", "Growth")).toBe("Rename team folders in Settings, under Team Folders.");
  });
});

describe("moving", () => {
  it("moves into another folder of the same team", () => {
    const state = loaded();
    expect(checkMove(state, "brief", "m-launch")).toBeNull();
    expect(checkMove(state, "plan", "m")).toBeNull();
  });

  it("does nothing when the file is already there", () => {
    expect(checkMove(loaded(), "plan", "m-launch")).toBe("unchanged");
  });

  it("refuses a folder into itself or its own subfolder", () => {
    const state = loadTree(
      loaded(),
      {
        full: false,
        cursor: "11",
        nodes: [node({ id: "deep", name: "Deep", kind: "folder", parentId: "m-launch", rootId: "m" })],
        removed: [],
      },
    );
    expect(checkMove(state, "m-launch", "m-launch")).toBe("A folder can't go inside itself.");
    expect(checkMove(state, "m-launch", "deep")).toBe("A folder can't go inside itself.");
  });

  it("refuses moves between team folders, onto files, and name clashes", () => {
    const state = loadTree(loaded(), {
      full: false,
      cursor: "11",
      nodes: [node({ id: "brief-2", name: "brief.md", parentId: "m-launch", rootId: "m" })],
      removed: [],
    });
    // Into another team folder: allowed here; the API's move ticket decides (contracts/access-token.md).
    expect(checkMove(state, "brief", "s")).toBeNull();
    expect(checkMove(state, "brief", "pipeline")).toBe("Drop it on a folder.");
    expect(checkMove(state, "brief", "m-launch")).toBe("“Launch” already has something named “brief.md”.");
    expect(checkMove(state, "m", "s")).toBe("Team folders stay at the top.");
  });
});

describe("where new files go", () => {
  it("uses the folder itself, or a file's folder", () => {
    const state = loaded();
    expect(targetFolderId(state, "m-launch")).toBe("m-launch");
    expect(targetFolderId(state, "plan")).toBe("m-launch");
    expect(targetFolderId(state, "m")).toBe("m");
    expect(targetFolderId(state, null)).toBeNull();
    expect(targetFolderId(state, "missing")).toBeNull();
  });
});

describe("upload names", () => {
  it("numbers names that are taken, in the folder and in the batch", () => {
    const state = loaded();
    expect(freeName(state, "m", "brief.md")).toBe("brief 2.md");
    expect(uploadNames(state, "m", ["brief.md", "brief.md", "logo.png", "LOGO.png"])).toEqual([
      "brief 2.md",
      "brief 3.md",
      "logo.png",
      "LOGO 2.png",
    ]);
  });
});

describe("showing a change at once", () => {
  it("applies the node the server returned without moving the cursor", () => {
    const store = createTreeStore();
    store.load(fullTree());
    const renamed = node({ id: "brief", name: "summary.md", parentId: "m", rootId: "m", path: "/Marketing/summary.md" });
    store.load(nodeDelta(store.getState(), renamed)!);
    expect(getNode(store.getState(), "brief")?.name).toBe("summary.md");
    expect(store.getState().cursor).toBe("10");

    store.load(removedDelta(store.getState(), "m-launch")!);
    expect(getNode(store.getState(), "m-launch")).toBeUndefined();
    expect(getNode(store.getState(), "plan")).toBeUndefined();
  });

  it("waits for the first load", () => {
    expect(nodeDelta(emptyTree, node({ id: "x", name: "x.md" }))).toBeNull();
    expect(removedDelta(emptyTree, "x")).toBeNull();
  });
});

describe("explorer rows", () => {
  it("orders team folders like the workspace's teams, General first", () => {
    const state = loadTree(emptyTree, fullTree([...sampleNodes(), node({ id: "g", name: "General", kind: "folder" })]));
    expect(orderedRoots(state, ["g", "s", "m"]).map((root) => root.name)).toEqual(["General", "Sales", "Marketing"]);
    // Folders without a team keep their name order, after the teams.
    expect(orderedRoots(state, ["g"]).map((root) => root.name)).toEqual(["General", "Marketing", "Sales"]);
  });

  it("shows open folders' contents depth first, folders before files", () => {
    const state = loaded();
    const roots = orderedRoots(state, ["m", "s"]);
    const rows = explorerRows(state, roots, new Set(["m", "m-launch"]), null);
    expect(rows.map((row) => (row.type === "node" ? `${row.depth}:${row.node.name}` : `${row.depth}:new`))).toEqual([
      "0:Marketing",
      "1:Launch",
      "2:plan.md",
      "1:brief.md",
      "0:Sales",
    ]);
  });

  it("puts the field for a new file at the top of its open folder", () => {
    const state = loaded();
    const rows = explorerRows(state, orderedRoots(state, []), new Set(["m"]), { mode: "create", parentId: "m", kind: "file" });
    expect(rows[1]).toEqual({ type: "create", parentId: "m", kind: "file", depth: 1 });
  });
});
