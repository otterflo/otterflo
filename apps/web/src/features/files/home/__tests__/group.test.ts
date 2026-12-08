import { describe, expect, it } from "vitest";
import { emptyTree, loadTree, type TreeNode } from "@/lib/tree/tree-state";
import type { HomeChange, HomeComment, HomeRun, HomeSuggestion } from "../api";
import { filterRows, homeCards, homeFileOf, homeRows, type HomeRow } from "../group";

const ALEX = { userId: "u-alex", name: "Alex Morgan" };
const SAM = { userId: "u-sam", name: "Sam Taylor" };
const JORDAN = { userId: "u-jordan", name: "Jordan Carter" };
const CLAUDE = { id: "claude-code", name: "Claude Code" };

function folder(id: string, parentId: string | null, name: string, rootId: string): TreeNode {
  return { id, parentId, rootId, kind: "folder", name, path: "", updatedAt: "2026-12-01T09:00:00.000Z", updatedBy: { ...ALEX, agent: null } };
}
function file(id: string, parentId: string, name: string, rootId: string, extra: Partial<TreeNode> = {}): TreeNode {
  return {
    id,
    parentId,
    rootId,
    kind: "file",
    name,
    path: "",
    version: 2,
    size: 100,
    mediaType: name.endsWith(".png") ? "image/png" : "text/markdown",
    updatedAt: "2026-12-01T09:00:00.000Z",
    updatedBy: { ...ALEX, agent: null },
    ...extra,
  };
}

// /Marketing/plan.md, /Marketing/Spring launch/{brief.md, photos…}, /Marketing/Social posts (a design).
const tree = loadTree(emptyTree, {
  full: true,
  cursor: "40",
  removed: [],
  nodes: [
    folder("r-mkt", null, "Marketing", "r-mkt"),
    file("n-plan", "r-mkt", "plan.md", "r-mkt"),
    folder("f-launch", "r-mkt", "Spring launch", "r-mkt"),
    file("n-brief", "f-launch", "brief.md", "r-mkt", { updatedAt: "2026-12-06T08:00:00.000Z", updatedBy: { ...SAM, agent: null } }),
    file("n-p1", "f-launch", "p1.png", "r-mkt"),
    file("n-p2", "f-launch", "p2.png", "r-mkt"),
    file("n-p3", "f-launch", "p3.png", "r-mkt"),
    folder("d-social", "r-mkt", "Social posts", "r-mkt"),
    file("n-manifest", "d-social", "design.json", "r-mkt"),
    folder("d-artboards", "d-social", "artboards", "r-mkt"),
    file("n-post", "d-artboards", "post-1.html", "r-mkt", { updatedAt: "2026-12-06T09:00:00.000Z", updatedBy: { ...JORDAN, agent: CLAUDE, runId: "run-9" } }),
  ],
});

let seq = 100;
function change(nodeId: string, patch: Partial<HomeChange> & { at: string }): HomeChange {
  seq += 1;
  return {
    seq,
    nodeId,
    rootId: "r-mkt",
    fromRootId: null,
    parentId: "r-mkt",
    kind: "update",
    nodeKind: "file",
    name: `${nodeId}.md`,
    path: `/Marketing/${nodeId}.md`,
    version: 2,
    size: 10,
    mediaType: "text/markdown",
    by: { ...SAM, agent: null, runId: null, device: null },
    ...patch,
  };
}
const at = (hour: number, minute = 0) => `2026-12-06T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00.000Z`;
const byAgent = (person: { userId: string; name: string }, runId: string | null) => ({ ...person, agent: CLAUDE, runId, device: null });
const run = (id: string, state: HomeRun["state"], person = ALEX): HomeRun => ({ id, status: "finished", state, agent: CLAUDE, person, chatId: null, taskId: null, finishedAt: at(9) });
const summary = (rows: HomeRow[]) => rows.map((row) => [row.key, row.actor.name, row.verb, row.files.map((each) => each.nodeId)]);

describe("homeRows", () => {
  it("gives an agent's changes one row per run, with its files and where the run stands", () => {
    const rows = homeRows(
      {
        changes: [
          change("n-plan", { at: at(9, 30), by: byAgent(ALEX, "run-1") }),
          change("n-brief", { at: at(9, 20), by: byAgent(ALEX, "run-1"), path: "/Marketing/Spring launch/brief.md" }),
          change("n-plan", { at: at(9, 10), by: byAgent(ALEX, "run-1") }),
        ],
        runs: [run("run-1", "open")],
        comments: [],
      },
      tree,
    );
    expect(summary(rows)).toEqual([["run:run-1", "Alex Morgan", "changed", ["n-plan", "n-brief"]]]);
    expect(rows[0]!.actor).toEqual({ kind: "agent", agent: CLAUDE, userId: ALEX.userId, name: ALEX.name });
    expect(rows[0]!.run?.state).toBe("open");
    expect(rows[0]!.at).toBe(at(9, 30));
  });

  it("gives people's changes one row per file, naming everyone who changed it, newest first", () => {
    const rows = homeRows(
      {
        changes: [change("n-plan", { at: at(10), by: { ...JORDAN, agent: null, runId: null, device: null } }), change("n-plan", { at: at(9) }), change("n-plan", { at: at(8) })],
        runs: [],
        comments: [],
      },
      tree,
    );
    expect(summary(rows)).toEqual([["file:n-plan", "Jordan Carter", "edited", ["n-plan"]]]);
    expect(rows[0]!.others.map((other) => other.name)).toEqual(["Sam Taylor"]);
  });

  it("says added, renamed, moved or deleted when that is all that happened", () => {
    const rows = homeRows(
      {
        changes: [
          change("n-brief", { at: at(10), kind: "rename" }),
          change("n-p1", { at: at(9, 50), kind: "move" }),
          change("n-gone", { at: at(9, 40), kind: "delete", name: "old.md", path: "/Marketing/old.md" }),
          change("n-plan", { at: at(9, 30), kind: "create" }),
        ],
        runs: [],
        comments: [],
      },
      tree,
    );
    expect(rows.map((row) => [row.files[0]!.nodeId, row.verb, row.files[0]!.gone])).toEqual([
      ["n-brief", "renamed", false],
      ["n-p1", "moved", false],
      ["n-gone", "deleted", true],
      ["n-plan", "added", false],
    ]);
    expect(rows[2]!.files[0]!.name).toBe("old.md");
  });

  it("puts three or more files one person added to one folder in one row", () => {
    const added = ["n-p1", "n-p2", "n-p3"].map((id, index) => change(id, { at: at(9, index), kind: "create", path: `/Marketing/Spring launch/${id}.png`, mediaType: "image/png" }));
    const rows = homeRows({ changes: [...added].reverse(), runs: [], comments: [] }, tree);
    expect(summary(rows)).toEqual([["added:u-sam|/Marketing/Spring launch", "Sam Taylor", "added", ["n-p3", "n-p2", "n-p1"]]]);
    expect(rows[0]!.at).toBe(at(9, 2));
    // Two are just two rows.
    expect(homeRows({ changes: added.slice(0, 2), runs: [], comments: [] }, tree)).toHaveLength(2);
  });

  it("leaves out a file made and deleted since the last visit, and one that left the person's view", () => {
    const rows = homeRows(
      {
        changes: [
          change("n-temp", { at: at(10), kind: "delete", name: "temp.md", path: "/Marketing/temp.md" }),
          change("n-temp", { at: at(9), kind: "create", name: "temp.md", path: "/Marketing/temp.md" }),
          // Not in the tree, and not deleted: it moved where the person can't follow.
          change("n-away", { at: at(8), name: "away.md", path: "/Marketing/away.md" }),
          change("n-temp-2", { at: at(7, 30), kind: "delete", by: byAgent(ALEX, "run-2"), name: "scratch.md", path: "/Marketing/scratch.md" }),
          change("n-temp-2", { at: at(7), kind: "create", by: byAgent(ALEX, "run-2"), name: "scratch.md", path: "/Marketing/scratch.md" }),
        ],
        runs: [],
        comments: [],
      },
      tree,
    );
    expect(rows).toEqual([]);
  });

  it("counts a design's files as the design", () => {
    const rows = homeRows(
      {
        changes: [
          change("n-post", { at: at(9), path: "/Marketing/Social posts/artboards/post-1.html", by: byAgent(JORDAN, "run-9") }),
          change("n-manifest", { at: at(8), path: "/Marketing/Social posts/design.json", by: byAgent(JORDAN, "run-9") }),
          // An artboard deleted since: still the design.
          change("n-old-board", { at: at(7), kind: "delete", path: "/Marketing/Social posts/artboards/old.html", by: { ...SAM, agent: null, runId: null, device: null } }),
        ],
        runs: [run("run-9", "kept", JORDAN)],
        comments: [],
      },
      tree,
    );
    expect(summary(rows)).toEqual([
      ["run:run-9", "Jordan Carter", "changed", ["d-social"]],
      ["file:d-social", "Sam Taylor", "edited", ["d-social"]],
    ]);
    expect(rows[0]!.files[0]).toMatchObject({ kind: "design", name: "Social posts", path: "/Marketing/Social posts" });
  });

  it("gives comments one row per file, with the newest comment and how many", () => {
    const comment = (id: string, nodeId: string, when: string, body: string, author = SAM): HomeComment => ({
      id,
      threadId: id,
      nodeId,
      rootId: "r-mkt",
      name: "plan.md",
      path: "/Marketing/plan.md",
      nodeKind: "file",
      mediaType: "text/markdown",
      body,
      author,
      agent: null,
      at: when,
    });
    const rows = homeRows({ changes: [], runs: [], comments: [comment("c2", "n-plan", at(11), "Can we drop the third tier?"), comment("c1", "n-plan", at(10), "Looks good")] }, tree);
    expect(summary(rows)).toEqual([["comment:n-plan", "Sam Taylor", "commented", ["n-plan"]]]);
    expect(rows[0]!.comment).toEqual({ body: "Can we drop the third tier?", count: 2 });
  });

  it("sorts everything newest first", () => {
    const rows = homeRows(
      {
        changes: [change("n-plan", { at: at(12) }), change("n-brief", { at: at(8), by: byAgent(ALEX, "run-1") })],
        runs: [],
        comments: [{ id: "c", threadId: "c", nodeId: "n-p1", rootId: "r-mkt", name: "p1.png", path: "/Marketing/Spring launch/p1.png", nodeKind: "file", mediaType: "image/png", body: "Nice", author: JORDAN, agent: null, at: at(10) }],
      },
      tree,
    );
    expect(rows.map((row) => row.key)).toEqual(["file:n-plan", "comment:n-p1", "run:run-1"]);
  });
});

describe("filterRows", () => {
  const rows = homeRows(
    {
      changes: [change("n-plan", { at: at(12) }), change("n-brief", { at: at(8), by: byAgent(ALEX, "run-1") })],
      runs: [],
      comments: [{ id: "c", threadId: "c", nodeId: "n-p1", rootId: "r-mkt", name: "p1.png", path: "/Marketing/Spring launch/p1.png", nodeKind: "file", mediaType: "image/png", body: "Done", author: ALEX, agent: CLAUDE, at: at(10) }],
    },
    tree,
  );

  it("shows everyone's, people's or agents' changes", () => {
    expect(filterRows(rows, "everyone").map((row) => row.key)).toEqual(["file:n-plan", "comment:n-p1", "run:run-1"]);
    expect(filterRows(rows, "people").map((row) => row.key)).toEqual(["file:n-plan"]);
    // An agent's comment counts as the agent's.
    expect(filterRows(rows, "agents").map((row) => row.key)).toEqual(["comment:n-p1", "run:run-1"]);
  });

  it("counts Otterflo's own services (an otterflo-… actor) as Otterflo, an agent", () => {
    const moved = homeRows(
      { changes: [change("n-plan", { at: at(12), by: { userId: "otterflo-projects-mover", name: "Otterflo", agent: null, runId: null, device: null } })], runs: [], comments: [] },
      tree,
    );
    expect(filterRows(moved, "agents").map((row) => row.actor)).toEqual([{ kind: "agent", agent: { id: "otterflo", name: "Otterflo" }, userId: "otterflo-projects-mover", name: "Otterflo" }]);
    expect(filterRows(moved, "people")).toEqual([]);
  });
});

describe("homeCards", () => {
  const suggestion = (nodeId: string, reason: HomeSuggestion["reason"], when: string, nodeKind: "file" | "folder" = "file"): HomeSuggestion => ({
    nodeId,
    rootId: "r-mkt",
    name: nodeId,
    path: `/Marketing/${nodeId}`,
    nodeKind,
    mediaType: null,
    version: 2,
    reason,
    at: when,
    by: reason === "edited" ? null : SAM,
    runId: null,
  });

  it("shows the suggestions as the tree has their files, a design's file as the design, one card each", () => {
    const cards = homeCards([suggestion("n-plan", "edited", at(9)), suggestion("n-post", "commented", at(8)), suggestion("n-manifest", "edited", at(7))], tree, { me: ALEX.userId, minimum: 0 });
    expect(cards.map((card) => [card.file.nodeId, card.file.kind, card.reason])).toEqual([
      ["n-plan", "file", "edited"],
      ["d-social", "design", "commented"],
    ]);
    expect(cards[0]).toMatchObject({ version: 2, size: 100, file: { name: "plan.md", path: "/Marketing/plan.md" } });
  });

  it("gives a project.md its folder's icon, and other files their own", () => {
    const withProject = loadTree(tree, { full: false, cursor: "41", removed: [], nodes: [file("n-project", "f-launch", "project.md", "r-mkt")] });
    const cards = homeCards([suggestion("n-project", "edited", at(9)), suggestion("n-plan", "edited", at(8))], withProject, { me: ALEX.userId, minimum: 0 });
    expect(cards.map((card) => [card.file.nodeId, card.file.iconId ?? null])).toEqual([
      ["n-project", "f-launch"],
      ["n-plan", null],
    ]);
  });

  it("leaves out files the tree doesn't have", () => {
    expect(homeCards([suggestion("n-elsewhere", "shared", at(9))], tree, { me: ALEX.userId, minimum: 0 })).toEqual([]);
  });

  it("fills the row with the newest files someone else changed, never the person's own", () => {
    const cards = homeCards([suggestion("n-plan", "edited", at(9))], tree, { me: ALEX.userId, minimum: 3 });
    expect(cards.map((card) => [card.file.nodeId, card.reason, card.by?.name ?? null])).toEqual([
      ["n-plan", "edited", null],
      ["d-social", "recent", "Jordan Carter"],
      ["n-brief", "recent", "Sam Taylor"],
    ]);
    expect(cards[1]!.by?.agent).toEqual(CLAUDE);
  });

  it("never shows hidden files: a dotfile, or anything in a dot-folder, in Jump back in or Since you were here", () => {
    const hidden = loadTree(tree, {
      full: false,
      cursor: "41",
      removed: [],
      nodes: [
        folder("r-mine", null, "My files", "r-mine"),
        file("n-marker", "r-mine", ".otterflo-demo", "r-mine", { mediaType: "application/json", updatedAt: "2026-12-06T10:00:00.000Z", updatedBy: { ...SAM, agent: null } }),
        folder("f-cache", "r-mkt", ".cache", "r-mkt"),
        file("n-cached", "f-cache", "notes.md", "r-mkt", { updatedAt: "2026-12-06T10:30:00.000Z", updatedBy: { ...SAM, agent: null } }),
      ],
    });
    const marker = { ...suggestion("n-marker", "edited", at(10)), rootId: "r-mine", name: ".otterflo-demo", path: "/My files/.otterflo-demo" };
    const cards = homeCards([marker, suggestion("n-plan", "edited", at(9))], hidden, { me: ALEX.userId, minimum: 3 });
    expect(cards.map((card) => card.file.nodeId)).toEqual(["n-plan", "d-social", "n-brief"]);
    const rows = homeRows(
      {
        changes: [
          change("n-marker", { at: at(10), rootId: "r-mine", name: ".otterflo-demo", path: "/My files/.otterflo-demo" }),
          change("n-cached", { at: at(10, 30), name: "notes.md", path: "/Marketing/.cache/notes.md" }),
          change("n-plan", { at: at(9), name: "plan.md", path: "/Marketing/plan.md" }),
        ],
        runs: [],
        comments: [],
      },
      hidden,
    );
    expect(rows.map((row) => row.files.map((each) => each.nodeId))).toEqual([["n-plan"]]);
  });

  it("stops at the limit", () => {
    expect(homeCards([suggestion("n-plan", "edited", at(9)), suggestion("n-brief", "edited", at(8))], tree, { me: ALEX.userId, minimum: 0, limit: 1 })).toHaveLength(1);
  });
});

describe("homeFileOf", () => {
  it("is null for a plain folder", () => {
    expect(homeFileOf(tree, { nodeId: "f-launch", name: "Spring launch", path: "/Marketing/Spring launch", rootId: "r-mkt", mediaType: null, nodeKind: "folder" })).toBeNull();
  });
});
