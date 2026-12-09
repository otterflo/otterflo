import { describe, expect, it } from "vitest";
import { panelSelection, tasksPanelGroups, yourProjects } from "../panel-groups";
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

  describe("highlights the row of what's in view", () => {
    it("a task in a project: its project's row, not its teamspace's Tasks board", () => {
      expect(panelSelection({ view: "task", taskId: "MKT-3" }, projects, { teamId: "mkt", projectId: "p1" })).toEqual({ projectId: "p1", boardTeamId: null, teamId: "mkt" });
    });

    it("a task in no project: its teamspace's Tasks board", () => {
      expect(panelSelection({ view: "task", taskId: "MKT-1" }, projects, { teamId: "mkt", projectId: null })).toEqual({ projectId: null, boardTeamId: "mkt", teamId: "mkt" });
    });

    it("a task in a project the panel doesn't list (completed): the board, where the panel counts it", () => {
      expect(panelSelection({ view: "task", taskId: "SAL-2" }, projects, { teamId: "sales", projectId: "p3" })).toEqual({ projectId: null, boardTeamId: "sales", teamId: "sales" });
    });

    it("nothing for a task until it loads", () => {
      expect(panelSelection({ view: "task", taskId: "MKT-3" }, projects, null)).toEqual({ projectId: null, boardTeamId: null, teamId: null });
    });

    it("a project its row, a board its row, a teamspace's projects only its teamspace", () => {
      expect(panelSelection({ view: "project", projectId: "p2" }, projects, null)).toEqual({ projectId: "p2", boardTeamId: null, teamId: "mkt" });
      expect(panelSelection({ view: "team", teamId: "sales" }, projects, null)).toEqual({ projectId: null, boardTeamId: "sales", teamId: "sales" });
      expect(panelSelection({ view: "team-projects", teamId: "sales" }, projects, null)).toEqual({ projectId: null, boardTeamId: null, teamId: "sales" });
      expect(panelSelection({ view: "my-tasks" }, projects, null)).toEqual({ projectId: null, boardTeamId: null, teamId: null });
    });
  });
});
