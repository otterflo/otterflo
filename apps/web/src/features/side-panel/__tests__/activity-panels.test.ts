import { describe, expect, it } from "vitest";
import {
  ACTIVITY_SECTION_ORDER,
  DEFAULT_SECTION_ORDER,
  HOME_PANEL,
  isSectionId,
  MAX_SECTION_IDS,
  panelSectionId,
  resolveOrder,
  savedOrder,
  setAllCollapsed,
  setCollapsed,
} from "../sections";
import { expandableKeys, visibleLines, type PanelNode } from "../panel-tree";
import { groupByTeamspace, projectOfPath } from "../teamspace-groups";

/* Every activity's side panel keeps its own section order and collapsed sections in the one UI settings document. */

describe("each activity's section ids in UI settings", () => {
  it("keeps Home's ids bare and scopes every other activity's by its id", () => {
    expect(panelSectionId(HOME_PANEL, "teamspaces")).toBe("teamspaces");
    expect(panelSectionId("design", "teamspaces")).toBe("design-teamspaces");
    expect(panelSectionId("inbox", "personal")).toBe("inbox-personal");
  });

  it("gives every activity's sections ids the API takes, unique, and few enough to all fit in one order list", () => {
    const all = [
      ...DEFAULT_SECTION_ORDER.map((id) => panelSectionId(HOME_PANEL, id)),
      ...Object.entries(ACTIVITY_SECTION_ORDER).flatMap(([activity, ids]) => ids.map((id) => panelSectionId(activity, id))),
    ];
    expect(all.every(isSectionId)).toBe(true);
    expect(new Set(all).size).toBe(all.length);
    expect(all.length).toBeLessThanOrEqual(MAX_SECTION_IDS);
  });

  it("saves an activity's order beside the others', and none at all when it is back to the default", () => {
    const design = ACTIVITY_SECTION_ORDER.design!.map((id) => panelSectionId("design", id));
    const saved = ["chats", "teamspaces", "tasks-teamspaces", "tasks-yours"];
    const moved = ["design-teamspaces", "design-favorites", "design-shared", "design-private"];
    expect(savedOrder(saved, design, moved)).toEqual([...moved, ...saved]);
    // Back to the default: Design's ids leave the list, the others stay.
    expect(savedOrder([...moved, ...saved], design, design)).toEqual(saved);
    // Each activity reads only its own.
    expect(resolveOrder([...moved, ...saved], design)).toEqual(moved);
    expect(resolveOrder([...moved, ...saved], DEFAULT_SECTION_ORDER)).toEqual(["favorites", "chats", "teamspaces", "shared", "private"]);
  });

  it("collapses and opens one activity's sections without touching another's", () => {
    const routines = ACTIVITY_SECTION_ORDER.routines!.map((id) => panelSectionId("routines", id));
    const collapsed = setCollapsed(["chats", "inbox-from"], "routines-views", true);
    expect(collapsed).toEqual(["chats", "inbox-from", "routines-views"]);
    expect(setAllCollapsed(collapsed, routines, false)).toEqual(["chats", "inbox-from", ...routines]);
    expect(setAllCollapsed([...collapsed, "routines-teamspaces"], routines, true)).toEqual(["chats", "inbox-from"]);
  });
});

describe("the Teamspaces grouping", () => {
  const teams = [
    { id: "t1", name: "Marketing" },
    { id: "t2", name: "Sales" },
  ];
  const projects = [
    { id: "p1", teamId: "t1", name: "Spring launch" },
    { id: "p2", teamId: "t1", name: "Empty one" },
    { id: "p3", teamId: "t2", name: "Q4" },
  ];

  it("puts items under their project, else at their teamspace, keeps every teamspace, and sets aside what fits none", () => {
    const items = [
      { id: "a", teamId: "t1", projectId: "p1" },
      { id: "b", teamId: "t1", projectId: null },
      // A project of another team: at the teamspace's level.
      { id: "c", teamId: "t1", projectId: "p3" },
      { id: "d", teamId: "gone", projectId: null },
    ];
    const grouped = groupByTeamspace(teams, projects, items, (item) => ({ teamId: item.teamId, projectId: item.projectId }));
    expect(grouped.teams.map((group) => group.team.id)).toEqual(["t1", "t2"]);
    const [marketing, sales] = grouped.teams;
    expect(marketing!.projects.map((project) => [project.project.id, project.items.map((item) => item.id)])).toEqual([["p1", ["a"]]]);
    expect(marketing!.items.map((item) => item.id)).toEqual(["b", "c"]);
    expect(marketing!.count).toBe(3);
    // Sales holds nothing: it stays, empty.
    expect(sales).toMatchObject({ count: 0, items: [], projects: [] });
    expect(grouped.outside.map((item) => item.id)).toEqual(["d"]);
  });

  it("keeps empty projects when the activity lists projects themselves (Tasks)", () => {
    const grouped = groupByTeamspace(teams, projects, [], () => null, { keepEmptyProjects: true });
    expect(grouped.teams[0]!.projects.map((project) => project.project.id)).toEqual(["p1", "p2"]);
  });

  it("finds the deepest project folder holding a path", () => {
    const folders = [
      { id: "p1", path: "/Marketing/projects/Spring launch" },
      { id: "p2", path: "/Marketing/projects/Spring" },
    ];
    expect(projectOfPath("/Marketing/projects/Spring launch/hero", folders)?.id).toBe("p1");
    expect(projectOfPath("/marketing/projects/spring/x", folders)?.id).toBe("p2");
    expect(projectOfPath("/Marketing/notes.md", folders)).toBeNull();
  });
});

describe("panel rows", () => {
  const nodes: PanelNode[] = [
    { key: "team:a", label: "Marketing", icon: null, empty: "Nothing yet", children: [{ key: "projects:a", label: "Projects", icon: null, children: [{ key: "x", label: "X", icon: null }] }] },
    { key: "team:b", label: "Sales", icon: null, empty: "Nothing yet", children: [] },
  ];

  it("shows open rows' children, and an open empty teamspace's gray Nothing yet", () => {
    const lines = visibleLines(nodes, new Set(["team:a", "team:b"]));
    expect(lines.map((line) => (line.type === "node" ? `${line.depth}:${line.node.key}` : `${line.depth}:${line.text}`))).toEqual([
      "0:team:a",
      "1:projects:a",
      "0:team:b",
      "1:Nothing yet",
    ]);
    expect(visibleLines(nodes, new Set()).map((line) => line.type === "node" && line.node.key)).toEqual(["team:a", "team:b"]);
  });

  it("expands every row that has rows inside", () => {
    expect(expandableKeys(nodes)).toEqual(["team:a", "projects:a", "team:b"]);
  });
});
