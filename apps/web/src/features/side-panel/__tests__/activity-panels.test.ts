import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { smallDom } from "@/test/small-dom";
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
import { expandableKeys, linesByTeam, PanelTree, visibleLines, type PanelNode } from "../panel-tree";
import { groupByTeamspace, projectOfPath } from "../teamspace-groups";
import { defaultOpenKeys, teamspaceNodes } from "../teamspace-tree";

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
    const saved = ["chats", "teamspaces", "tasks-teamspaces", "tasks-favorites"];
    const moved = ["design-teamspaces", "design-favorites", "design-shared", "design-private"];
    expect(savedOrder(saved, design, moved)).toEqual([...moved, ...saved]);
    // Back to the default: Design's ids leave the list, the others stay.
    expect(savedOrder([...moved, ...saved], design, design)).toEqual(saved);
    // Each activity reads only its own.
    expect(resolveOrder([...moved, ...saved], design)).toEqual(moved);
    expect(resolveOrder([...moved, ...saved], DEFAULT_SECTION_ORDER)).toEqual(["chats", "favorites", "teamspaces", "shared", "private"]);
  });

  it("collapses and opens one activity's sections without touching another's", () => {
    const routines = ACTIVITY_SECTION_ORDER.routines!.map((id) => panelSectionId("routines", id));
    const collapsed = setCollapsed(["chats", "inbox-from"], "routines-on", true);
    expect(collapsed).toEqual(["chats", "inbox-from", "routines-on"]);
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

describe("the Teamspaces rows", () => {
  const team = (id: string, name: string) => ({ id, name, color: "indigo", icon: "home" }) as Parameters<typeof teamspaceNodes>[0][number]["team"];
  const render = {
    item: (item: { id: string }) => ({ key: `item:${item.id}`, label: item.id, icon: null }),
    project: ({ project, items }: { project: { id: string; name: string }; items: { id: string }[] }) => ({
      key: `project:${project.id}`,
      label: project.name,
      icon: null,
      children: items.map((item) => ({ key: `item:${item.id}`, label: item.id, icon: null })),
    }),
  };

  it("labels the projects and what's in no project, and leaves out a label over nothing", () => {
    const grouped = groupByTeamspace(
      [team("a", "Marketing"), team("b", "Sales"), team("c", "Ops")],
      [{ id: "p1", teamId: "a", name: "Spring launch" }, { id: "p2", teamId: "b", name: "Q4" }],
      [
        { id: "d1", teamId: "a", projectId: "p1" },
        { id: "d2", teamId: "a", projectId: null },
        { id: "d3", teamId: "b", projectId: "p2" },
      ],
      (item) => ({ teamId: item.teamId, projectId: item.projectId }),
    );
    const nodes = teamspaceNodes(grouped.teams, render);
    const open = new Set(defaultOpenKeys(nodes));
    const text = visibleLines(nodes, new Set([...open, "team:c"])).map((line) =>
      line.type === "node" ? `${line.depth}:${line.node.label}` : `${line.depth}:${line.type === "heading" ? "—" : ""}${line.text}`,
    );
    expect(text).toEqual([
      "0:Marketing",
      "1:—Projects",
      "1:Spring launch",
      "2:d1",
      "1:—Not in a project",
      "1:d2",
      "0:Sales",
      "1:—Projects",
      "1:Q4",
      "2:d3",
      "0:Ops",
      "1:Nothing yet",
    ]);
    // Labels aren't rows: a project's parent is its teamspace.
    const q4 = visibleLines(nodes, open).find((line) => line.type === "node" && line.node.label === "Q4");
    expect(q4).toMatchObject({ parent: "team:b" });
    expect(open.has("project:p1")).toBe(true);
  });

  it("lists a teamspace's items without a Not in a project label when it has no projects", () => {
    const grouped = groupByTeamspace([team("s", "Sales")], [], [{ id: "t1", teamId: "s", projectId: null }], (item) => ({
      teamId: item.teamId,
      projectId: item.projectId,
    }));
    const nodes = teamspaceNodes(grouped.teams, render);
    const text = visibleLines(nodes, new Set(["team:s"])).map((line) =>
      line.type === "node" ? `${line.depth}:${line.node.label}` : `${line.depth}:${line.type === "heading" ? "—" : ""}${line.text}`,
    );
    expect(text).toEqual(["0:Sales", "1:t1"]);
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

  const boxed: PanelNode[] = [
    { key: "everyone", label: "Everyone's", icon: null },
    { key: "mine", label: "Mine", icon: null },
    { key: "team:a", label: "Marketing", icon: null, team: { color: "magenta", icon: "megaphone" }, children: [{ key: "x", label: "X", icon: null }] },
    { key: "team:b", label: "Sales", icon: null, team: { color: "red", icon: "chart" }, selected: true },
    { key: "other", label: "Other", icon: null, children: [{ key: "y", label: "Y", icon: null }] },
  ];

  it("keep a team folder's rows together, and those of no team apart from them", () => {
    const groups = linesByTeam(visibleLines(boxed, new Set(["team:a", "other"])));
    expect(groups.map((group) => [group.key, group.team?.icon ?? null, group.lines.length])).toEqual([
      ["everyone", null, 2],
      ["team:a", "megaphone", 2],
      ["team:b", "chart", 1],
      ["other", null, 2],
    ]);
  });

  it("draw each team folder in a box of its color, and a closed one that is selected as one", () => {
    const tree = smallDom(renderToStaticMarkup(createElement(PanelTree, { nodes: boxed, open: new Set(["team:a"]), onToggle: () => {}, label: "Team Folders" })));
    const boxes = tree.querySelectorAll("[data-slot=team-box]");
    expect(boxes.map((box) => box.textContent)).toEqual(["MarketingX", "Sales"]);
    expect(boxes.map((box) => box.getAttribute("class")!.includes("bg-(--team-selected)"))).toEqual([false, true]);
    // Tab stops at the row that shows now, and nowhere else.
    expect(tree.querySelectorAll('[tabindex="0"]').map((row) => [row.textContent, row.getAttribute("aria-current")])).toEqual([["Sales", "page"]]);
  });
});
