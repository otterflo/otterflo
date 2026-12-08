import { describe, expect, it } from "vitest";
import { tasksPanelGroups, yourProjects } from "../panel-groups";
import type { Project, TaskSummary } from "../types";

const project = (id: string, teamId: string | null, name: string, extra: Partial<Project> = {}): Project => ({
  id,
  teamId,
  name,
  status: "in_progress",
  lead: null,
  targetDate: null,
  path: `/${teamId}/projects/${name}`,
  nodeId: null,
  progress: { done: 1, total: 3 },
  error: null,
  ...extra,
});

const task = (id: string, teamId: string | null, projectId: string | null, status: string): TaskSummary => ({ id, teamId, projectId, status }) as unknown as TaskSummary;

describe("Tasks' side panel", () => {
  const teams = [{ id: "mkt" }, { id: "sales" }, { id: "ops" }];
  const projects = [
    project("p1", "mkt", "Spring launch", { lead: { id: "u1", name: "Alex Morgan" } as Project["lead"] }),
    project("p2", "mkt", "Brand refresh"),
    project("p3", "sales", "Q4 push", { status: "completed" }),
    project("p4", "sales", "Broken", { error: "Can't read project.md" }),
  ];
  const tasks = [
    task("MKT-1", "mkt", null, "todo"),
    task("MKT-2", "mkt", null, "done"),
    task("MKT-3", "mkt", "p1", "in_progress"),
    task("SAL-1", "sales", null, "todo"),
  ];

  it("lists each teamspace's active projects, empty ones too, and counts its board's open tasks not in a project", () => {
    const groups = tasksPanelGroups(teams, projects, tasks);
    const [mkt, sales, ops] = groups.teams;
    expect(mkt!.projects.map((group) => group.project.name)).toEqual(["Brand refresh", "Spring launch"]);
    expect(groups.openOnBoard.get("mkt")).toBe(1);
    expect(mkt!.count).toBe(2);
    expect(sales!.projects).toEqual([]);
    expect(groups.openOnBoard.get("sales")).toBe(1);
    expect(ops).toMatchObject({ count: 0, projects: [] });
  });

  it("lists in Your projects only the active projects the person leads", () => {
    expect(yourProjects(projects, "u1").map((item) => item.id)).toEqual(["p1"]);
    expect(yourProjects(projects, "u2")).toEqual([]);
  });
});
