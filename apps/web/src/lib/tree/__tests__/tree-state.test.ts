import { describe, expect, it } from "vitest";
import { event, fullTree, node, sampleNodes } from "@/test/fixtures";
import {
  ancestorsOf,
  applyEvent,
  applyEvents,
  childrenOf,
  comesIntoView,
  descendantIds,
  emptyTree,
  findChild,
  getNode,
  leavesView,
  listFiles,
  loadTree,
  nodeAtPath,
  pathOf,
  shareRoots,
  type TreeState,
} from "../tree-state";

const loaded = (): TreeState => loadTree(emptyTree, fullTree());
const names = (nodes: { name: string }[]) => nodes.map((n) => n.name);

describe("loading the tree", () => {
  it("builds a full tree with its cursor", () => {
    const state = loaded();
    expect(state.loaded).toBe(true);
    expect(state.cursor).toBe("10");
    expect(state.nodes.size).toBe(6);
    expect(names(shareRoots(state))).toEqual(["Marketing", "Sales"]);
  });

  it("replaces everything on a full load", () => {
    const state = loadTree(loaded(), fullTree([node({ id: "g", name: "General", kind: "folder" })], "20"));
    expect([...state.nodes.keys()]).toEqual(["g"]);
    expect(state.cursor).toBe("20");
    expect(state.children.get("m")).toBeUndefined();
  });

  it("merges a delta: changed nodes, and removed ids with everything inside them", () => {
    const state = loadTree(loaded(), {
      full: false,
      cursor: "14",
      nodes: [node({ id: "notes", name: "notes.md", parentId: "s", rootId: "s" })],
      removed: ["m-launch"],
    });
    expect(getNode(state, "m-launch")).toBeUndefined();
    expect(getNode(state, "plan")).toBeUndefined();
    expect(names(childrenOf(state, "m"))).toEqual(["brief.md"]);
    expect(names(childrenOf(state, "s"))).toEqual(["notes.md", "Q4 pipeline.csv"]);
    expect(state.cursor).toBe("14");
    expect(state.loaded).toBe(true);
  });

  it("never moves the cursor back when a delta is older than events already applied", () => {
    const ahead = applyEvent(loaded(), event({ seq: 15, nodeId: "x", kind: "create" }));
    const state = loadTree(ahead, { full: false, cursor: "12", nodes: [], removed: [] });
    expect(state.cursor).toBe("15");
  });
});

describe("paths", () => {
  it("computes paths from parentId", () => {
    const state = loaded();
    expect(pathOf(state, "m")).toBe("/Marketing");
    expect(pathOf(state, "plan")).toBe("/Marketing/Launch/plan.md");
    expect(pathOf(state, "pipeline")).toBe("/Sales/Q4 pipeline.csv");
    expect(pathOf(state, "missing")).toBeNull();
  });

  it("updates every path inside a folder when the folder is renamed", () => {
    const state = applyEvent(
      loaded(),
      event({ seq: 11, nodeId: "m-launch", kind: "rename", nodeKind: "folder", name: "Launch 2027", version: null }),
    );
    expect(pathOf(state, "plan")).toBe("/Marketing/Launch 2027/plan.md");
    // The node's own stored path is stale; the computed one is right.
    expect(getNode(state, "plan")?.path).toBe("/Marketing/Launch/plan.md");
  });

  it("follows team folder renames", () => {
    const state = applyEvent(
      loaded(),
      event({ seq: 11, nodeId: "m", kind: "rename", nodeKind: "folder", parentId: null, rootId: "m", name: "Brand", version: null }),
    );
    expect(pathOf(state, "plan")).toBe("/Brand/Launch/plan.md");
  });

  it("finds the person's own root by its old name, My files, and back", () => {
    const mine = "0b9c1d2e-3f40-8a5b-9c6d-7e8f9a0b1c2d";
    const named = (name: string) =>
      loadTree(
        emptyTree,
        fullTree([
          ...sampleNodes(),
          node({ id: mine, name, kind: "folder", parentId: null, rootId: mine, path: `/${name}` }),
          node({ id: "notes", name: "notes.md", parentId: mine, rootId: mine, path: `/${name}/notes.md` }),
        ]),
      );
    for (const state of [named("Private"), named("My files")]) {
      expect(nodeAtPath(state, "/My files/notes.md")?.id).toBe("notes");
      expect(nodeAtPath(state, "/private/notes.md")?.id).toBe("notes");
    }
    // Never a team folder by the alias.
    const team = loadTree(emptyTree, fullTree([...sampleNodes(), node({ id: "t", name: "Private", kind: "folder", parentId: null, rootId: "t", path: "/Private" })]));
    expect(nodeAtPath(team, "/My files")).toBeUndefined();
  });

  it("finds what others shared with the person, by the name it has for them", () => {
    const theirs = "1c0d2e3f-4051-8b6c-8d7e-9f0a1b2c3d4e";
    const shared = [
      // Two people shared a folder of one name. The folder each is in isn't in this person's tree.
      node({ id: "pitch", name: "Pitch", kind: "folder", parentId: "sams", rootId: theirs, path: "/Shared with you/Pitch" }),
      node({ id: "photo", name: "photo.png", parentId: "pitch", rootId: theirs, path: "/Shared with you/Pitch/photo.png" }),
      node({ id: "other", name: "Pitch", kind: "folder", parentId: "danas", rootId: theirs, path: "/Shared with you/Pitch (Dana Brooks)" }),
      node({ id: "notes", name: "notes.md", parentId: "other", rootId: theirs, path: "/Shared with you/Pitch (Dana Brooks)/notes.md" }),
    ];
    const state = loadTree(emptyTree, fullTree([...sampleNodes(), ...shared]));
    for (const { id, path } of shared) {
      expect(pathOf(state, id)).toBe(path);
      expect(nodeAtPath(state, path)?.id).toBe(id);
    }
    expect(nodeAtPath(state, "/shared with you/PITCH/Photo.png")?.id).toBe("photo");
    for (const path of ["/Shared with you", "/Shared with you/Pitch/notes.md", "/Shared with you/photo.png", "/Shared with you/Marketing", "/Pitch"]) {
      expect(nodeAtPath(state, path)).toBeUndefined();
    }
    // A team folder that has the name from before it was kept is found first, as in the storage service.
    const team = loadTree(state, fullTree([...sampleNodes(), ...shared, node({ id: "t", name: "Shared with you", kind: "folder", path: "/Shared with you" })]));
    expect(nodeAtPath(team, "/Shared with you")?.id).toBe("t");
    expect(nodeAtPath(team, "/Shared with you/Pitch")).toBeUndefined();
  });

  it("falls back to the server path when ancestors aren't visible", () => {
    const state = loadTree(emptyTree, fullTree([node({ id: "orphan", name: "a.md", parentId: "hidden", path: "/Secret/a.md" })]));
    expect(pathOf(state, "orphan")).toBe("/Secret/a.md");
  });

  it("finds nodes by path and by name, case-insensitively", () => {
    const state = loaded();
    expect(nodeAtPath(state, "/marketing/LAUNCH/Plan.md")?.id).toBe("plan");
    expect(nodeAtPath(state, "/Marketing/nope.md")).toBeUndefined();
    expect(findChild(state, "m", "BRIEF.MD")?.id).toBe("brief");
    expect(findChild(state, null, "sales")?.id).toBe("s");
  });

  it("finds a node by its new name once it has one, and in the earlier state by its old one", () => {
    const before = loaded();
    expect(findChild(before, "m", "brief.md")?.id).toBe("brief");
    const after = applyEvent(before, event({ seq: 11, nodeId: "brief", kind: "rename", name: "Summary.md", path: "/Marketing/Summary.md", parentId: "m", rootId: "m" }));
    expect(findChild(after, "m", "summary.md")?.id).toBe("brief");
    expect(findChild(after, "m", "brief.md")).toBeUndefined();
    expect(findChild(before, "m", "brief.md")?.id).toBe("brief");
  });

  it("reads a folder once, however many names are looked up in it", () => {
    let readings = 0;
    class Counted extends Set<string> {
      override [Symbol.iterator]() {
        readings += 1;
        return super[Symbol.iterator]();
      }
    }
    const state = loaded();
    const tree: TreeState = { ...state, children: new Map(state.children).set("m", new Counted(state.children.get("m"))) };
    expect(["brief.md", "Launch", "SKILL.md", "design.json"].map((name) => findChild(tree, "m", name)?.id)).toEqual(["brief", "m-launch", undefined, undefined]);
    expect(readings).toBe(1);
  });

  it("lists ancestors from the share root down", () => {
    expect(names(ancestorsOf(loaded(), "plan"))).toEqual(["Marketing", "Launch"]);
    expect(ancestorsOf(loaded(), "m")).toEqual([]);
  });

  it("lists every file with its path", () => {
    expect(listFiles(loaded()).map((f) => f.path)).toEqual([
      "/Marketing/brief.md",
      "/Marketing/Launch/plan.md",
      "/Sales/Q4 pipeline.csv",
    ]);
  });
});

describe("sorting", () => {
  it("puts folders first, then names in natural order", () => {
    const state = loadTree(
      emptyTree,
      fullTree([
        node({ id: "r", name: "Root", kind: "folder" }),
        node({ id: "f10", name: "file 10.md", parentId: "r" }),
        node({ id: "f2", name: "file 2.md", parentId: "r" }),
        node({ id: "b", name: "b.md", parentId: "r" }),
        node({ id: "z", name: "zeta", kind: "folder", parentId: "r" }),
        node({ id: "A", name: "Alpha.md", parentId: "r" }),
      ]),
    );
    expect(names(childrenOf(state, "r"))).toEqual(["zeta", "Alpha.md", "b.md", "file 2.md", "file 10.md"]);
  });
});

describe("applying feed events", () => {
  it("adds a created file under its parent", () => {
    const state = applyEvent(
      loaded(),
      event({ seq: 11, nodeId: "notes", kind: "create", parentId: "m-launch", name: "notes.md", path: "/Marketing/Launch/notes.md" }),
    );
    const created = getNode(state, "notes");
    expect(created).toMatchObject({ kind: "file", version: 1, parentId: "m-launch", size: null });
    expect(names(childrenOf(state, "m-launch"))).toEqual(["notes.md", "plan.md"]);
    expect(pathOf(state, "notes")).toBe("/Marketing/Launch/notes.md");
    expect(state.cursor).toBe("11");
  });

  it("records a new version, who made it, and clears the stale size and hash", () => {
    const by = { userId: "u_alex", name: "Alex Morgan", agent: { id: "claude-code", name: "Claude Code" } };
    const state = applyEvent(
      loaded(),
      event({ seq: 11, nodeId: "plan", kind: "update", parentId: "m-launch", name: "plan.md", version: 4, by }),
    );
    expect(getNode(state, "plan")).toMatchObject({
      version: 4,
      updatedBy: by,
      updatedAt: "2026-11-21T12:00:00.000Z",
      size: null,
      contentHash: null,
      mediaType: "text/markdown",
      createdAt: "2026-11-20T09:00:00.000Z",
    });
  });

  it("moves a node to its new parent", () => {
    const state = applyEvent(loaded(), event({ seq: 11, nodeId: "brief", kind: "move", parentId: "m-launch", name: "brief.md" }));
    expect(names(childrenOf(state, "m"))).toEqual(["Launch"]);
    expect(names(childrenOf(state, "m-launch"))).toEqual(["brief.md", "plan.md"]);
    expect(pathOf(state, "brief")).toBe("/Marketing/Launch/brief.md");
    // A move doesn't change content, so size and hash stay.
    expect(getNode(state, "brief")?.size).toBe(10);
  });

  it("removes a node, and everything in it, that moves into a share root the tree can't list", () => {
    const moved = event({ seq: 11, nodeId: "m-launch", kind: "move", nodeKind: "folder", rootId: "hidden", parentId: "h1", fromRootId: "m", name: "Launch", path: "/Hidden/Launch", version: null });
    expect(leavesView(loaded().nodes, moved)).toBe(true);
    const state = applyEvent(loaded(), moved);
    expect(getNode(state, "m-launch")).toBeUndefined();
    expect(getNode(state, "plan")).toBeUndefined();
    expect(childrenOf(state, "m").map((n) => n.id)).toEqual(["brief"]);
    expect(state.cursor).toBe("11");
  });

  it("removes a node that a move sends without where it went", () => {
    const moved = event({ seq: 11, nodeId: "plan", kind: "move", rootId: "hidden", fromRootId: "m", parentId: null, name: null, path: null });
    expect(leavesView(loaded().nodes, moved)).toBe(true);
    const state = applyEvent(loaded(), moved);
    expect(getNode(state, "plan")).toBeUndefined();
    expect(childrenOf(state, "m-launch")).toEqual([]);
  });

  it("keeps a move between share roots it can list, and moves everything inside along", () => {
    const moved = event({ seq: 11, nodeId: "m-launch", kind: "move", nodeKind: "folder", rootId: "s", parentId: "s", fromRootId: "m", name: "Launch", path: "/Sales/Launch", version: null });
    expect(leavesView(loaded().nodes, moved)).toBe(false);
    expect(comesIntoView(loaded(), moved)).toBe(false);
    const state = applyEvent(loaded(), moved);
    expect(pathOf(state, "plan")).toBe("/Sales/Launch/plan.md");
    expect(getNode(state, "plan")?.rootId).toBe("s");
    expect(getNode(state, "brief")?.rootId).toBe("m");
  });

  it("knows a move brings a node into view when it hasn't seen it, or it left a root it can't list", () => {
    const unseen = event({ seq: 11, nodeId: "research", kind: "move", nodeKind: "folder", name: "Research", path: "/Marketing/Research", version: null, fromRootId: "hidden" });
    expect(comesIntoView(loaded(), unseen)).toBe(true);
    const withinView = event({ seq: 11, nodeId: "brief", kind: "move", parentId: "m-launch", name: "brief.md", path: "/Marketing/Launch/brief.md" });
    expect(comesIntoView(loaded(), withinView)).toBe(false);
    expect(comesIntoView(loaded(), event({ seq: 11, nodeId: "brief", kind: "rename", name: "b.md" }))).toBe(false);
  });

  it("removes a deleted folder and everything inside it", () => {
    const state = applyEvent(loaded(), event({ seq: 11, nodeId: "m-launch", kind: "delete", nodeKind: "folder", version: null }));
    expect(getNode(state, "m-launch")).toBeUndefined();
    expect(getNode(state, "plan")).toBeUndefined();
    expect(state.children.has("m-launch")).toBe(false);
    expect(names(childrenOf(state, "m"))).toEqual(["brief.md"]);
    expect(descendantIds(state, "m")).toEqual(["brief"]);
  });

  it("knows a folder that comes back brings what went with it, which its one event doesn't name", () => {
    const gone = applyEvent(loaded(), event({ seq: 11, nodeId: "m-launch", kind: "delete", nodeKind: "folder", version: null }));
    const back = event({ seq: 12, nodeId: "m-launch", kind: "restore", nodeKind: "folder", name: "Launch 2", path: "/Marketing/Launch 2", version: null });
    expect(comesIntoView(gone, back)).toBe(true);
    const state = applyEvent(gone, back);
    expect(pathOf(state, "m-launch")).toBe("/Marketing/Launch 2");
    expect(childrenOf(state, "m-launch")).toEqual([]);
    // Still so when the folder is in the tree already, from the answer that brought it back.
    expect(comesIntoView(state, back)).toBe(true);
    // A file's restore says all there is: a rewind, or a deleted file that came back.
    const rewound = event({ seq: 11, nodeId: "plan", kind: "restore", parentId: "m-launch", name: "plan.md", version: 4 });
    expect(comesIntoView(loaded(), rewound)).toBe(false);
    expect(comesIntoView(gone, event({ seq: 12, nodeId: "brief", kind: "restore", name: "brief.md" }))).toBe(false);
  });

  it("doesn't take a file that comes back for a new one", () => {
    const gone = applyEvent(loaded(), event({ seq: 11, nodeId: "brief", kind: "delete" }));
    const state = applyEvent(gone, event({ seq: 12, nodeId: "brief", kind: "restore", name: "brief.md", version: 7 }));
    expect(getNode(state, "brief")).toMatchObject({ name: "brief.md", version: 7, updatedAt: "2026-11-21T12:00:00.000Z" });
    // The event doesn't say when it was made; a new file's does.
    expect(getNode(state, "brief")?.createdAt).toBeUndefined();
    const made = applyEvent(gone, event({ seq: 12, nodeId: "new", kind: "create" }));
    expect(getNode(made, "new")?.createdAt).toBe("2026-11-21T12:00:00.000Z");
    // A rewind keeps what the tree knows.
    const rewound = applyEvent(loaded(), event({ seq: 11, nodeId: "brief", kind: "restore", name: "brief.md", version: 2 }));
    expect(getNode(rewound, "brief")?.createdAt).toBe("2026-11-20T09:00:00.000Z");
  });

  it("applies a restore as a new version", () => {
    const state = applyEvent(
      loaded(),
      event({ seq: 11, nodeId: "plan", kind: "restore", parentId: "m-launch", name: "plan.md", version: 4 }),
    );
    expect(getNode(state, "plan")?.version).toBe(4);
  });

  it("skips events the tree already includes", () => {
    const start = loaded();
    const same = applyEvent(start, event({ seq: 10, nodeId: "dup", kind: "create" }));
    expect(same).toBe(start);
    const older = applyEvent(start, event({ seq: 3, nodeId: "dup", kind: "create" }));
    expect(older).toBe(start);
  });

  it("applies a batch in order and advances the cursor to the last one", () => {
    const state = applyEvents(loaded(), [
      event({ seq: 11, nodeId: "a", kind: "create", name: "a.md" }),
      event({ seq: 12, nodeId: "a", kind: "rename", name: "b.md" }),
      event({ seq: 12, nodeId: "a", kind: "rename", name: "ignored.md" }),
      event({ seq: 14, nodeId: "a", kind: "delete" }),
      event({ seq: 15, nodeId: "c", kind: "create", name: "c.md" }),
    ]);
    expect(getNode(state, "a")).toBeUndefined();
    expect(getNode(state, "c")?.name).toBe("c.md");
    expect(state.cursor).toBe("15");
  });

  it("accepts gaps in seq (events in roots the token can't list are skipped)", () => {
    const state = applyEvent(loaded(), event({ seq: 25, nodeId: "late", kind: "create" }));
    expect(state.cursor).toBe("25");
    expect(getNode(state, "late")).toBeDefined();
  });

  it("ignores a delete for a node it never saw, but advances the cursor", () => {
    const state = applyEvent(loaded(), event({ seq: 11, nodeId: "unknown", kind: "delete" }));
    expect(state.nodes.size).toBe(6);
    expect(state.cursor).toBe("11");
  });

  it("leaves earlier states untouched", () => {
    const before = loaded();
    const snapshot = { children: names(childrenOf(before, "m")), plan: getNode(before, "plan") };
    applyEvents(before, [
      event({ seq: 11, nodeId: "brief", kind: "move", parentId: "m-launch", name: "brief.md" }),
      event({ seq: 12, nodeId: "plan", kind: "delete" }),
    ]);
    expect(names(childrenOf(before, "m"))).toEqual(snapshot.children);
    expect(getNode(before, "plan")).toBe(snapshot.plan);
    expect([...(before.children.get("m") ?? [])].sort()).toEqual(["brief", "m-launch"]);
  });

  it("works on an empty tree too", () => {
    const state = applyEvent(emptyTree, event({ seq: 1, nodeId: "g", kind: "create", nodeKind: "folder", parentId: null, rootId: "g", name: "General", version: null }));
    expect(names(shareRoots(state))).toEqual(["General"]);
    expect(state.loaded).toBe(false);
  });
});

describe("sample data sanity", () => {
  it("has unique ids", () => {
    const ids = sampleNodes().map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("Work's folders in a folder's contents", () => {
  it("lists a team's Projects, then Tasks, then other folders, then files; a projects folder deeper down is ordinary", () => {
    const state = loadTree(
      emptyTree,
      fullTree([
        node({ id: "g", name: "General", kind: "folder" }),
        node({ id: "a", name: "Archive", kind: "folder", parentId: "g", rootId: "g" }),
        node({ id: "p", name: "projects", kind: "folder", parentId: "g", rootId: "g" }),
        node({ id: "t", name: "tasks", kind: "folder", parentId: "g", rootId: "g" }),
        node({ id: "f", name: "Untitled.md", parentId: "g", rootId: "g" }),
        node({ id: "x", name: "Test", kind: "folder", parentId: "p", rootId: "g" }),
        node({ id: "xm", name: "project.md", parentId: "x", rootId: "g" }),
        node({ id: "xt", name: "tasks", kind: "folder", parentId: "x", rootId: "g" }),
        node({ id: "xa", name: "Assets", kind: "folder", parentId: "x", rootId: "g" }),
        node({ id: "dp", name: "projects", kind: "folder", parentId: "a", rootId: "g" }),
        node({ id: "da", name: "Alpha", kind: "folder", parentId: "a", rootId: "g" }),
      ]),
    );
    expect(childrenOf(state, "g").map((n) => n.name)).toEqual(["projects", "tasks", "Archive", "Untitled.md"]);
    expect(childrenOf(state, "x").map((n) => n.name)).toEqual(["tasks", "Assets", "project.md"]);
    expect(childrenOf(state, "a").map((n) => n.name)).toEqual(["Alpha", "projects"]);
  });
});
