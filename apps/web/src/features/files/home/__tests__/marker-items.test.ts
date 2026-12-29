import { describe, expect, it } from "vitest";
import { emptyTree, loadTree, type TreeNode } from "@/lib/tree/tree-state";
import type { FilesEntry } from "@/features/changes/change-entries";
import { teamSuggestions } from "@/features/home/suggestions";
import { kindLabel } from "@/features/home/words";
import type { HomeChange, HomeSuggestion } from "../api";
import { changedRows, rowWords } from "../changed";
import { askDocuments, homeCards } from "../group";

/*
 * Home names a skill, a project and a memory file for what they are, never "SKILL": a skill's files
 * are the skill, by its title, in Jump back in, in what changed and in a team folder's suggestions;
 * a project.md is its project; a memory file is never suggested, and its changes read "Fernway memory".
 */

const ALEX = { userId: "u-alex", name: "Alex Morgan" };
const SAM = { userId: "u-sam", name: "Sam Taylor" };
const OTTERFLO = { id: "otterflo", name: "Otterflo" };

function folder(id: string, parentId: string | null, name: string): TreeNode {
  return { id, parentId, rootId: "r-fern", kind: "folder", name, path: "", updatedAt: "2026-12-01T09:00:00.000Z", updatedBy: { ...ALEX, agent: null } };
}
function file(id: string, parentId: string, name: string, extra: Partial<TreeNode> = {}): TreeNode {
  return { id, parentId, rootId: "r-fern", kind: "file", name, path: "", version: 3, size: 400, mediaType: "text/markdown", updatedAt: "2026-12-01T09:00:00.000Z", updatedBy: { ...ALEX, agent: null }, ...extra };
}

// /Fernway: MEMORY.md, Skills/Launch email/{SKILL.md, template.md}, Projects/Spring launch/project.md, docs/Launch plan.md.
const tree = loadTree(emptyTree, {
  full: true,
  cursor: "1",
  removed: [],
  nodes: [
    folder("r-fern", null, "Fernway"),
    file("n-memory", "r-fern", "MEMORY.md"),
    folder("f-skills", "r-fern", "Skills"),
    folder("s-launch", "f-skills", "Launch email"),
    file("n-skill", "s-launch", "SKILL.md", { version: 7, size: 900 }),
    file("n-template", "s-launch", "template.md"),
    folder("f-projects", "r-fern", "Projects"),
    folder("p-spring", "f-projects", "Spring launch"),
    file("n-project", "p-spring", "project.md"),
    folder("f-docs", "r-fern", "docs"),
    file("n-plan", "f-docs", "Launch plan.md"),
  ],
});

const PATHS: Record<string, string> = {
  "n-memory": "/Fernway/MEMORY.md",
  "s-launch": "/Fernway/Skills/Launch email",
  "n-skill": "/Fernway/Skills/Launch email/SKILL.md",
  "n-template": "/Fernway/Skills/Launch email/template.md",
  "n-project": "/Fernway/Projects/Spring launch/project.md",
  "n-plan": "/Fernway/docs/Launch plan.md",
};
const nameOf = (nodeId: string) => PATHS[nodeId]!.split("/").pop()!;
const at = (hour: number) => `2026-12-08T${String(hour).padStart(2, "0")}:00:00.000Z`;

const suggestion = (nodeId: string, hour: number): HomeSuggestion => ({
  nodeId,
  rootId: "r-fern",
  name: nameOf(nodeId),
  path: PATHS[nodeId]!,
  nodeKind: "file",
  mediaType: "text/markdown",
  version: 3,
  reason: "agent_changed",
  at: at(hour),
  by: { ...SAM, agent: OTTERFLO },
  runId: null,
});
// The newest first, as the API lists them: what Otterflo remembered, then a skill's files, a project, a page.
const suggestions = [suggestion("n-memory", 12), suggestion("n-skill", 11), suggestion("n-template", 10), suggestion("n-project", 9), suggestion("n-plan", 8)];

let seq = 1;
function change(nodeId: string, hour: number, patch: Partial<HomeChange> = {}): HomeChange {
  seq += 1;
  return {
    seq,
    nodeId,
    rootId: "r-fern",
    fromRootId: null,
    parentId: tree.nodes.get(nodeId)!.parentId,
    kind: "update",
    nodeKind: "file",
    name: nameOf(nodeId),
    path: PATHS[nodeId]!,
    version: 3,
    size: 10,
    mediaType: "text/markdown",
    by: { ...SAM, agent: null, runId: null, device: null },
    at: at(hour),
    ...patch,
  };
}

describe("Jump back in", () => {
  it("shows a skill as the skill, by its title, previewing its SKILL.md; never a memory file", () => {
    const cards = homeCards(suggestions, tree, ALEX.userId);
    expect(cards.map((card) => [card.file.nodeId, card.file.kind, card.file.title])).toEqual([
      ["s-launch", "skill", "Launch email"],
      ["n-project", "file", "Spring launch"],
      ["n-plan", "file", "Launch plan.md"],
    ]);
    // Its card reads the SKILL.md: its version and size.
    expect(cards[0]).toMatchObject({ version: 7, size: 900, file: { pageId: "n-skill", path: "/Fernway/Skills/Launch email" } });
    expect(kindLabel(cards[0]!.file)).toBe("Skill");
    expect(kindLabel(cards[1]!.file)).toBe("Project");
  });
});

describe("a team folder's suggestions", () => {
  it("pick up a skill by its title, never SKILL, and never what Otterflo remembers", () => {
    const documents = askDocuments(suggestions, tree);
    expect(documents.map((each) => each.title)).toEqual(["Launch email", "Spring launch", "Launch plan"]);
    const team = { teamId: "t-fern", name: "Fernway", rootId: "r-fern" };
    expect(teamSuggestions(team, { comments: [], documents, projects: [] }).map((each) => each.text)).toContain("Pick up where I left off in Launch email");
  });

  it("name them from their paths before the tree loads", () => {
    expect(askDocuments(suggestions, emptyTree).map((each) => each.title)).toEqual(["Launch email", "template", "Spring launch", "Launch plan"]);
  });
});

describe("What changed", () => {
  const rowsOf = (changes: HomeChange[], state = tree) => changedRows({ since: null, changes, runs: [], comments: [], repoChanges: [] }, state, ALEX.userId) as FilesEntry[];
  const titleOf = (row: FilesEntry) => rowWords(row).title;

  it("counts a skill's files as the skill, by its title", () => {
    expect(rowsOf([change("n-template", 10), change("n-skill", 9)]).map((row) => [titleOf(row), row.happened, row.things.map((each) => each.nodeId)])).toEqual([["Launch email", "changed", ["s-launch"]]]);
  });

  it("calls a memory file its place's memory, and a project.md its project", () => {
    const rows = rowsOf([change("n-memory", 11, { by: { ...ALEX, agent: OTTERFLO, runId: "run-1", device: null } }), change("n-project", 10)]);
    expect(rows.map((row) => [titleOf(row), row.things[0]!.kind])).toEqual([
      ["Fernway memory", "memory"],
      ["Spring launch", "file"],
    ]);
  });

  it("names a deleted SKILL.md for its skill", () => {
    const gone = loadTree(tree, { full: false, cursor: "2", removed: ["n-skill"], nodes: [] });
    expect(rowsOf([change("n-skill", 10, { kind: "delete" })], gone).map((row) => [titleOf(row), row.happened])).toEqual([["Launch email", "deleted"]]);
  });

  it("names a skill that was deleted as a whole for its folder", () => {
    const gone = loadTree(tree, { full: false, cursor: "2", removed: ["n-skill", "n-template", "s-launch"], nodes: [] });
    const folder = change("s-launch", 11, { kind: "delete", nodeKind: "folder", version: null, mediaType: null });
    expect(rowsOf([folder, change("n-skill", 10)], gone).map((row) => [titleOf(row), row.happened])).toEqual([["Launch email", "deleted"]]);
  });
});
