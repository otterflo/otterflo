import { describe, expect, it } from "vitest";
import { MOST_TASKS, countText, isOpenTask, leftOut, tasksIn } from "../counts";
import { isDueThisWeek } from "../due-week";
import { myTasks, myTasksCount } from "../my-tasks-data";
import { isActiveProject, markedFolder, panelFolders, panelSelection, yourProjects } from "../panel-groups";
import { NO_PROJECT } from "../task-paths";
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

const task = (id: string | null, teamId: string | null, projectId: string | null, status: TaskSummary["status"], extra: Partial<TaskSummary> = {}): TaskSummary =>
  ({ id, title: id ?? "Notes", teamId, projectId, status, rank: "a0", due: null, assignee: null, running: null, lastRun: null, startedBy: null, path: `/${id}.md`, ...extra }) as unknown as TaskSummary;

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
  task("MKT-4", "mkt", "p1", "canceled"),
  task(null, "mkt", null, "todo"),
  task("SAL-1", "sales", null, "backlog"),
  task("SAL-2", "sales", "p3", "in_review"),
];

describe("Tasks' side panel", () => {
  it("has each team folder's projects that are going on, one that can't be read too, and what is in none", () => {
    const [mkt, sales, ops] = panelFolders(teams, projects, tasks);
    expect(mkt).toMatchObject({ open: 2, loose: 1 });
    expect(mkt!.projects.map(({ project, open }) => [project.name, open])).toEqual([
      ["Brand refresh", 0],
      ["Spring launch", 1],
    ]);
    // A task in a finished project counts for the folder, not among those in none.
    expect(sales).toMatchObject({ open: 2, loose: 1 });
    expect(sales!.projects.map(({ project }) => project.name)).toEqual(["Broken"]);
    expect(ops).toEqual({ team: { id: "ops" }, open: 0, projects: [], loose: null });
  });

  it("has a row for what is in no project only beside a project, and only when there is something", () => {
    expect(panelFolders(teams, [], tasks).map((folder) => folder.loose)).toEqual([null, null, null]);
    expect(panelFolders([{ id: "mkt" }], projects, [task("MKT-3", "mkt", "p1", "todo")])[0]!.loose).toBeNull();
  });

  it("lists as the person's own only the projects going on that they lead", () => {
    expect(yourProjects(projects, "u1").map((item) => item.id)).toEqual(["p1"]);
    expect(yourProjects(projects, "u2")).toEqual([]);
  });
});

describe("the row of the page in view", () => {
  const known = panelFolders(teams, projects, tasks);
  const all = new Set(teams.map((team) => team.id));

  it("a task in a project: the project's row, and the folder's own while it is closed", () => {
    const selection = panelSelection({ view: "task", taskId: "MKT-3" }, undefined, projects, { teamId: "mkt", projectId: "p1" });
    expect(selection).toEqual({ teamId: "mkt", projectId: "p1", loose: false });
    expect(markedFolder(selection, known, all)).toBeNull();
    expect(markedFolder(selection, known, new Set())).toBe("mkt");
  });

  it("a task in no project: the row for those", () => {
    const selection = panelSelection({ view: "task", taskId: "MKT-1" }, undefined, projects, { teamId: "mkt", projectId: null });
    expect(selection).toEqual({ teamId: "mkt", projectId: null, loose: true });
    expect(markedFolder(selection, known, all)).toBeNull();
  });

  it("a task whose project has no row (it is finished), or in a folder without rows: the folder", () => {
    const finished = panelSelection({ view: "task", taskId: "SAL-2" }, undefined, projects, { teamId: "sales", projectId: "p3" });
    expect(markedFolder(finished, known, all)).toBe("sales");
    const plain = panelSelection({ view: "task", taskId: "OPS-1" }, undefined, projects, { teamId: "ops", projectId: null });
    expect(markedFolder(plain, known, all)).toBe("ops");
  });

  it("nothing for a task until it is known", () => {
    const selection = panelSelection({ view: "task", taskId: "MKT-3" }, undefined, projects, null);
    expect(selection).toEqual({ teamId: null, projectId: null, loose: false });
    expect(markedFolder(selection, known, all)).toBeNull();
  });

  it("a board its folder, what is in no project its row, a project its own, a folder's projects the folder", () => {
    const mark = (selection: ReturnType<typeof panelSelection>) => markedFolder(selection, known, all);
    const board = panelSelection({ view: "team", teamId: "sales" }, undefined, projects, null);
    expect([board.loose, mark(board)]).toEqual([false, "sales"]);
    const loose = panelSelection({ view: "team", teamId: "sales" }, NO_PROJECT, projects, null);
    expect([loose.loose, mark(loose)]).toEqual([true, null]);
    // One project's tasks, picked on the folder's own board, are still that board.
    expect(mark(panelSelection({ view: "team", teamId: "mkt" }, "p1", projects, null))).toBe("mkt");
    expect(panelSelection({ view: "project", projectId: "p2" }, undefined, projects, null)).toEqual({ teamId: "mkt", projectId: "p2", loose: false });
    expect(mark(panelSelection({ view: "team-projects", teamId: "sales" }, undefined, projects, null))).toBe("sales");
    for (const view of ["my-tasks", "due", "all-tasks", "all-projects"] as const) expect(mark(panelSelection({ view }, undefined, projects, null))).toBeNull();
  });
});

describe("a number in the panel is what its page shows", () => {
  const now = new Date(2026, 11, 30, 23, 30);
  const statuses = ["backlog", "todo", "in_progress", "in_review", "done", "canceled"] as const;
  const dues = [null, "2026-12-01", "2026-12-30", "2027-01-03", "2027-01-04"];
  /** A workspace with something of everything, two hundred files without an ID or a status among them. */
  const everything = Array.from({ length: 2000 }, (_, index) => {
    const teamId = [...teams.map((team) => team.id), null][index % 4]!;
    const inTeam = projects.filter((each) => each.teamId === teamId);
    const projectId = index % 3 === 0 ? null : (inTeam[index % Math.max(1, inTeam.length)]?.id ?? null);
    const extra: Partial<TaskSummary> = { due: dues[index % dues.length]!, ...(index % 7 === 0 ? { assignee: { type: "user", id: `u${index % 3}`, name: "Alex Morgan" } } : {}) };
    if (index % 10 === 0) return index % 20 === 0 ? task(null, teamId, projectId, "todo", extra) : task(`T-${index}`, teamId, projectId, null, extra);
    return task(`T-${index}`, teamId, projectId, statuses[index % statuses.length]!, extra);
  });
  // Whoever reads has only the folders they can open in their list, so three people have three lists.
  const people = { everyone: everything, "without Sales": everything.filter((each) => each.teamId !== "sales"), "only what is shared": everything.filter((each) => !each.teamId) };

  for (const [person, list] of Object.entries(people)) {
    it(`for ${person}`, () => {
      const shown = (place: Parameters<typeof tasksIn>[0]) => tasksIn(place, list).filter(isOpenTask).length;
      const folders = panelFolders(teams, projects, list);
      for (const folder of folders) {
        expect(folder.open).toBe(shown({ kind: "team", teamId: folder.team.id }));
        for (const each of folder.projects) expect(each.open).toBe(shown({ kind: "project", projectId: each.project.id }));
        if (folder.loose !== null) expect(folder.loose).toBe(shown({ kind: "loose", teamId: folder.team.id }));
      }
      // The folder's number is its projects', those of finished projects and those in none together.
      const finished = projects.filter((each) => !isActiveProject(each));
      for (const { team, open, projects: own, loose } of folders) {
        const rest = finished.filter((each) => each.teamId === team.id).reduce((sum, each) => sum + shown({ kind: "project", projectId: each.id }), 0);
        if (own.length > 0) expect(own.reduce((sum, each) => sum + each.open, 0) + rest + (loose ?? 0)).toBe(open);
      }
      expect(list.filter((each) => isDueThisWeek(each, now)).every(isOpenTask)).toBe(true);
      const mine = myTasks(list, { me: "u1", asks: new Map() });
      expect(myTasksCount(mine)).toBe(new Set([...mine.waiting, ...mine.agents, ...mine.assigned]).size);
    });
  }

  it("and says so when there are more tasks than the list has", () => {
    expect(countText(1204)).toBe("1,204");
    expect(countText(MOST_TASKS, true)).toBe("5,000+");
    const many = (status: TaskSummary["status"]) => Array.from({ length: MOST_TASKS }, (_, index) => task(`T-${index}`, "mkt", null, status));
    expect(leftOut(tasks)).toEqual({ done: false, open: false });
    // What is open comes first in the list: with something done in it, nothing open is missing.
    expect(leftOut([...many("todo").slice(1), task("T-last", "mkt", null, "done")])).toEqual({ done: true, open: false });
    expect(leftOut(many("todo"))).toEqual({ done: true, open: true });
  });
});
