import { describe, expect, it } from "vitest";
import { emptyTree, loadTree, type TreeNode } from "@/lib/tree/tree-state";
import type { HomeSuggestion } from "../api";
import { homeCards, homeFileOf, taskOf } from "../group";

const ALEX = { userId: "u-alex", name: "Alex Morgan" };
const SAM = { userId: "u-sam", name: "Sam Taylor" };
const JORDAN = { userId: "u-jordan", name: "Jordan Hayes" };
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

// /Marketing/{plan.md, tasks/MKT-7 Pick a date.md}, /Marketing/Spring launch/{brief.md, p1.png}, /Marketing/Social posts (a design).
const tree = loadTree(emptyTree, {
  full: true,
  cursor: "40",
  removed: [],
  nodes: [
    folder("r-mkt", null, "Marketing", "r-mkt"),
    file("n-plan", "r-mkt", "plan.md", "r-mkt"),
    folder("f-tasks", "r-mkt", "tasks", "r-mkt"),
    file("n-task", "f-tasks", "MKT-7 Pick a date.md", "r-mkt", { updatedAt: "2026-12-05T08:00:00.000Z" }),
    folder("f-launch", "r-mkt", "Spring launch", "r-mkt"),
    file("n-brief", "f-launch", "brief.md", "r-mkt", { updatedAt: "2026-12-06T08:00:00.000Z", updatedBy: { ...SAM, agent: null } }),
    file("n-p1", "f-launch", "p1.png", "r-mkt"),
    folder("d-social", "r-mkt", "Social posts", "r-mkt"),
    file("n-manifest", "d-social", "design.json", "r-mkt"),
    folder("d-artboards", "d-social", "artboards", "r-mkt"),
    file("n-post", "d-artboards", "post-1.html", "r-mkt", { updatedAt: "2026-12-06T09:00:00.000Z", updatedBy: { ...JORDAN, agent: CLAUDE, runId: "run-9" } }),
    // Otterflo draws a design's picture by itself, after every change to it.
    file("n-preview", "d-social", "preview.png", "r-mkt", { updatedAt: "2026-12-06T09:30:00.000Z", updatedBy: { ...SAM, agent: null } }),
  ],
});
const more = (...nodes: TreeNode[]) => loadTree(tree, { full: false, cursor: "41", removed: [], nodes });

const at = (hour: number) => `2026-12-06T${String(hour).padStart(2, "0")}:00:00.000Z`;
const suggestion = (nodeId: string, reason: HomeSuggestion["reason"], when: string): HomeSuggestion => ({
  nodeId,
  rootId: "r-mkt",
  name: nodeId,
  path: `/Marketing/${nodeId}`,
  nodeKind: "file",
  mediaType: null,
  version: 2,
  reason,
  at: when,
  by: reason === "edited" ? null : SAM,
  runId: null,
});
const cardsOf = (suggestions: HomeSuggestion[], state = tree) => homeCards(suggestions, state, ALEX.userId);

describe("homeCards", () => {
  it("shows what was touched last first, whatever order the API has them in", () => {
    const cards = cardsOf([suggestion("n-plan", "commented", at(7)), suggestion("n-p1", "shared", at(12)), suggestion("n-brief", "commented", at(10)), suggestion("n-post", "commented", at(11))]);
    expect(cards.map((card) => [card.file.nodeId, card.reason])).toEqual([
      ["n-p1", "shared"],
      ["d-social", "commented"],
      ["n-brief", "commented"],
      ["n-plan", "commented"],
    ]);
  });

  it("shows a design's file as the design, one card for each thing", () => {
    const [card, ...others] = cardsOf([suggestion("n-post", "commented", at(12)), suggestion("n-manifest", "edited", at(11))]).filter((each) => each.file.kind === "design");
    expect(others).toEqual([]);
    expect(card).toMatchObject({ reason: "commented", file: { nodeId: "d-social", title: "Social posts", path: "/Marketing/Social posts" } });
  });

  it("says who changed it when that came after the API's reason", () => {
    const [design] = cardsOf([suggestion("n-post", "commented", at(8))]);
    // The agent's edit at nine, not Sam's comment before it, and not the picture Otterflo drew after it.
    expect(design).toMatchObject({ reason: "recent", at: at(9), by: { name: "Jordan Hayes", agent: CLAUDE } });
    const mine = cardsOf([suggestion("n-plan", "commented", at(8))], more(file("n-plan", "r-mkt", "plan.md", "r-mkt", { updatedAt: at(14) })));
    expect(mine[0]).toMatchObject({ reason: "edited", at: at(14), file: { nodeId: "n-plan" } });
  });

  it("fills the row with what changed last, whoever changed it", () => {
    expect(cardsOf([suggestion("n-plan", "commented", at(12))]).map((card) => [card.file.title, card.reason, card.by?.name ?? null])).toEqual([
      ["plan.md", "commented", "Sam Taylor"],
      ["Social posts", "recent", "Jordan Hayes"],
      ["brief.md", "recent", "Sam Taylor"],
      ["Pick a date", "edited", "Alex Morgan"],
    ]);
  });

  it("leaves out a page setup made with only its title in it, until somebody writes in it", () => {
    const setup = { userId: ALEX.userId, name: ALEX.name, agent: { id: "otterflo", name: "Otterflo" } };
    const pricing = (version: number, size: number) => more(file("n-pricing", "r-mkt", "pricing.md", "r-mkt", { updatedAt: at(15), updatedBy: setup, version, size }));
    expect(cardsOf([], pricing(1, 10)).map((card) => card.file.nodeId)).not.toContain("n-pricing");
    expect(cardsOf([], pricing(2, 30)).map((card) => card.file.nodeId)).toContain("n-pricing");
    expect(cardsOf([], pricing(1, 900)).map((card) => card.file.nodeId)).toContain("n-pricing");
  });

  it("never has more than four", () => {
    expect(cardsOf(["n-plan", "n-brief", "n-p1", "n-post", "n-task"].map((id, index) => suggestion(id, "commented", at(10 + index))))).toHaveLength(4);
  });

  it("leaves out what is gone, and files the tree doesn't have", () => {
    const gone = loadTree(tree, { full: false, cursor: "42", removed: ["n-brief"], nodes: [] });
    const ids = cardsOf([suggestion("n-elsewhere", "shared", at(12)), suggestion("n-brief", "edited", at(11))], gone).map((card) => card.file.nodeId);
    expect(ids).toEqual(["d-social", "n-task", "n-plan", "n-p1"]);
  });

  it("leaves out a file only Otterflo's own services wrote", () => {
    const service = { userId: "otterflo-tasks", name: "otterflo-tasks", agent: null };
    expect(cardsOf([], more(file("n-index", "r-mkt", "index.md", "r-mkt", { updatedAt: at(15), updatedBy: service }))).map((card) => card.file.nodeId)).not.toContain("n-index");
  });

  it("never shows hidden files: a dotfile, or anything in a dot-folder", () => {
    const hidden = more(
      folder("r-mine", null, "My files", "r-mine"),
      file("n-marker", "r-mine", ".otterflo-demo", "r-mine", { updatedAt: at(10) }),
      folder("f-cache", "r-mkt", ".cache", "r-mkt"),
      file("n-cached", "f-cache", "notes.md", "r-mkt", { updatedAt: at(11) }),
    );
    const marker = { ...suggestion("n-marker", "edited", at(10)), rootId: "r-mine", name: ".otterflo-demo", path: "/My files/.otterflo-demo" };
    expect(cardsOf([marker, suggestion("n-plan", "edited", at(9))], hidden).map((card) => card.file.nodeId)).toEqual(["n-plan", "d-social", "n-brief", "n-task"]);
  });

  it("gives a project.md its folder's icon, and other files their own", () => {
    const cards = cardsOf([suggestion("n-project", "edited", at(13)), suggestion("n-plan", "edited", at(12))], more(file("n-project", "f-launch", "project.md", "r-mkt")));
    expect(cards.slice(0, 2).map((card) => [card.file.nodeId, card.file.iconId ?? null])).toEqual([
      ["n-project", "f-launch"],
      ["n-plan", null],
    ]);
  });

  it("is empty in a workspace without files", () => {
    expect(cardsOf([], loadTree(emptyTree, { full: true, cursor: "1", removed: [], nodes: [folder("r-mkt", null, "Marketing", "r-mkt")] }))).toEqual([]);
  });
});

describe("homeFileOf", () => {
  const ref = (nodeId: string, name: string, path: string) => ({ nodeId, name, path, rootId: "r-mkt", mediaType: "text/markdown", nodeKind: "file" as const });

  it("is null for a plain folder", () => {
    expect(homeFileOf(tree, { ...ref("f-launch", "Spring launch", "/Marketing/Spring launch"), nodeKind: "folder" })).toBeNull();
  });

  it("calls a task by its title, also once it is deleted", () => {
    expect(homeFileOf(tree, ref("n-task", "MKT-7 Pick a date.md", "/Marketing/tasks/MKT-7 Pick a date.md"))).toMatchObject({ title: "Pick a date", name: "MKT-7 Pick a date.md", gone: false });
    expect(homeFileOf(tree, ref("n-old", "MKT-3 Book a room.md", "/Marketing/tasks/MKT-3 Book a room.md"), new Set(["n-old"]))).toMatchObject({ title: "Book a room", gone: true });
    // The same name outside a tasks folder is a page like any other.
    expect(taskOf("MKT-7 Pick a date.md", "/Marketing/MKT-7 Pick a date.md")).toBeNull();
  });
});
