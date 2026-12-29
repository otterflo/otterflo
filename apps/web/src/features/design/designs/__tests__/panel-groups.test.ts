import { describe, expect, it } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { listEverything } from "../brand-kits";
import { listDesigns } from "../list";
import { designPanelGroups } from "../panel-groups";

const MINE = "11111111-1111-8111-8111-111111111111";
const THEIRS = "22222222-2222-8222-8222-222222222222";

const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "m", name: "Marketing", kind: "folder" }),
    node({ id: "s", name: "Sales", kind: "folder" }),
    node({ id: "o", name: "Ops", kind: "folder" }),
    node({ id: MINE, name: "Private", kind: "folder" }),
    // Marketing's projects folder: Spring launch holds a design, Q1 holds none.
    node({ id: "mp", name: "projects", kind: "folder", parentId: "m", rootId: "m" }),
    node({ id: "sl", name: "Spring launch", kind: "folder", parentId: "mp", rootId: "m" }),
    node({ id: "slp", name: "project.md", parentId: "sl", rootId: "m" }),
    node({ id: "slf", name: "assets", kind: "folder", parentId: "sl", rootId: "m" }),
    node({ id: "d1", name: "Hero", kind: "folder", parentId: "slf", rootId: "m" }),
    node({ id: "d1m", name: "design.json", parentId: "d1", rootId: "m" }),
    node({ id: "q1", name: "Q1", kind: "folder", parentId: "mp", rootId: "m" }),
    node({ id: "q1p", name: "project.md", parentId: "q1", rootId: "m" }),
    // A design at Marketing's level, and a legacy one in Sales.
    node({ id: "d2", name: "Social posts", kind: "folder", parentId: "m", rootId: "m" }),
    node({ id: "d2m", name: "design.json", parentId: "d2", rootId: "m" }),
    node({ id: "d3", name: "pitch.design", kind: "folder", parentId: "s", rootId: "s" }),
    // The person's own, and one shared with them from someone's Private.
    node({ id: "d4", name: "Moodboard", kind: "folder", parentId: MINE, rootId: MINE }),
    node({ id: "d4m", name: "design.json", parentId: "d4", rootId: MINE }),
    node({ id: "d5", name: "Their deck.design", kind: "folder", parentId: THEIRS, rootId: THEIRS }),
    // A folder that isn't a design, and a teamspace the panel doesn't list.
    node({ id: "plain", name: "Mockups", kind: "folder", parentId: "s", rootId: "s" }),
    node({ id: "h", name: "Hidden team", kind: "folder" }),
    node({ id: "d6", name: "secret.design", kind: "folder", parentId: "h", rootId: "h" }),
  ]),
);

const teams = [
  { id: "t-m", rootId: "m", name: "Marketing" },
  { id: "t-s", rootId: "s", name: "Sales" },
  { id: "t-o", rootId: "o", name: "Ops" },
];

describe("Design's side panel", () => {
  it("groups designs by teamspace, under the project holding them, hiding projects without one", () => {
    const groups = designPanelGroups(tree, teams, listDesigns(tree));
    const [marketing, sales, ops] = groups.teams;
    expect(marketing!.projects.map((project) => [project.project.name, project.items.map((design) => design.node.id)])).toEqual([["Spring launch", ["d1"]]]);
    expect(marketing!.items.map((design) => design.node.id)).toEqual(["d2"]);
    expect(sales!.items.map((design) => design.stem)).toEqual(["pitch"]);
    // Ops holds no design: it still shows, empty.
    expect(ops).toMatchObject({ count: 0, items: [], projects: [] });
  });

  it("puts the person's own designs in Private and others' in Shared with you, and leaves out teamspaces it doesn't list", () => {
    const groups = designPanelGroups(tree, teams, listDesigns(tree));
    expect(groups.private.map((design) => design.node.id)).toEqual(["d4"]);
    expect(groups.shared.map((design) => design.node.id)).toEqual(["d5"]);
    const all = [...groups.teams.flatMap((group) => [...group.items, ...group.projects.flatMap((project) => project.items)]), ...groups.private, ...groups.shared];
    expect(all.map((design) => design.node.id)).not.toContain("d6");
  });

  it("keeps the order it is given, newest first, and lists brand kits among the designs", () => {
    const at = (day: number) => `2026-12-${String(day).padStart(2, "0")}T09:00:00Z`;
    const inM = (partial: Parameters<typeof node>[0]) => node({ rootId: "m", ...partial });
    const state = loadTree(
      emptyTree,
      fullTree([
        node({ id: "m", name: "Marketing", kind: "folder" }),
        inM({ id: "old", name: "Old post", kind: "folder", parentId: "m" }),
        inM({ id: "old-m", name: "design.json", parentId: "old", updatedAt: at(2) }),
        inM({ id: "tide", name: "Tide brand", kind: "folder", parentId: "m" }),
        inM({ id: "tide-t", name: "tokens.json", parentId: "tide", updatedAt: at(9) }),
        inM({ id: "new", name: "New post", kind: "folder", parentId: "m" }),
        inM({ id: "new-m", name: "design.json", parentId: "new", updatedAt: at(12) }),
      ]),
    );
    const [marketing] = designPanelGroups(state, teams.slice(0, 1), listEverything(state, "Acme")).teams;
    expect(marketing!.items.map((design) => design.node.id)).toEqual(["new", "tide", "old"]);
    expect(marketing!.count).toBe(3);
  });
});
