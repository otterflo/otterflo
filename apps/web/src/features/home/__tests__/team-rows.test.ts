import { describe, expect, it } from "vitest";
import type { CodeChange } from "@/features/code/list";
import type { ChangedRow } from "@/features/files/home/changed";
import type { Places } from "@/features/files/home/place";
import type { Routine } from "@/features/routines/types";
import type { TaskSummary } from "@/features/tasks/types";
import type { Member, Team } from "@/lib/api/types";
import { teamMembers } from "../team-people";
import { openFirst, projectLeads } from "../team-projects";
import { codeRow, designsRow, newestIn, routinesRow, rowsOfTeam, tasksRow, usablePlugins, waitsText } from "../team-rows";
import type { TeamProject } from "../teamspaces";
import { emptyTree, loadTree, type TreeNode } from "@/lib/tree/tree-state";

const ME = "u-alex";
const task = (id: string | null, patch: Partial<TaskSummary> = {}) =>
  ({ id, title: "A task", status: "todo", teamId: "t-sales", projectId: null, assignee: null, reviewer: null, running: null, lastRun: null, startedBy: null, ...patch }) as TaskSummary;
const reader = { me: ME, asks: new Map() };

describe("Tasks on a team folder's page", () => {
  it("counts what is open in this team folder, and what waits for the reader", () => {
    const tasks = [task("SAL-1"), task("SAL-2", { status: "in_review", reviewer: { type: "user", id: ME, name: "Alex Morgan" } }), task("SAL-3", { status: "done" }), task("OPS-1", { teamId: "t-ops" })];
    expect(tasksRow(tasks, "t-sales", reader)).toEqual({ text: "2 open", waits: 1 });
    expect(tasksRow(tasks, "t-sales", { ...reader, me: "u-sam" })?.waits).toBe(0);
  });

  it("says when all is done, and has no row without a task", () => {
    expect(tasksRow([task("SAL-3", { status: "done" })], "t-sales", reader)?.text).toBe("All done");
    expect(tasksRow([task("OPS-1", { teamId: "t-ops" }), task(null)], "t-sales", reader)).toBeNull();
  });
});

describe("Designs, Code and Routines on a team folder's page", () => {
  it("names the newest design of this folder only", () => {
    const designs = [{ node: { rootId: "r-ops" }, stem: "Ops poster" }, { node: { rootId: "r-sales" }, stem: "One pager" }];
    expect(designsRow(designs, "r-sales")?.text).toBe("One pager");
    expect(designsRow(designs, "r-general")).toBeNull();
  });

  it("counts open changes, and those that ask the reader in its own repositories", () => {
    const repos = [{ id: "m-api", name: "acme-api" }, { id: "m-app", name: "acme-app" }];
    const changes = [{ id: "1", mountId: "m-api" }, { id: "2", mountId: "m-other" }] as CodeChange[];
    expect(codeRow(repos, "2", changes, () => "asks")).toEqual({ text: "2 open changes", waits: 1 });
    expect(codeRow(repos.slice(0, 1), "1", [], () => null)?.text).toBe("1 open change");
    expect(codeRow(repos, null, [], () => null)?.text).toBe("acme-api and 1 more");
    expect(codeRow([], null, [], () => null)).toBeNull();
  });

  const routine = (name: string, patch: Partial<Routine> = {}) =>
    ({ id: name, name, folder: { teamId: "t-sales" }, owner: { userId: ME, name: "Alex Morgan" }, state: "active", triggers: [{ kind: "webhook" }], lastRun: null, lastFiring: null, ...patch }) as unknown as Routine;

  it("names the routine that waits for the reader before the others", () => {
    const waiting = routine("Weekly recap", { lastRun: { status: "waiting_approval", at: "2026-12-28T09:00:00Z" } } as unknown as Partial<Routine>);
    expect(routinesRow([routine("Brief")], "t-sales", ME, new Map())).toEqual({ text: "Brief, when a webhook calls", waits: 0 });
    expect(routinesRow([routine("Brief"), waiting], "t-sales", ME, new Map())).toEqual({ text: "Weekly recap, when a webhook calls, and 1 more", waits: 1 });
    // Somebody else's waits for them.
    expect(routinesRow([routine("Brief"), waiting], "t-sales", "u-sam", new Map())?.waits).toBe(0);
  });

  it("counts them when all are paused, and has no row without one", () => {
    expect(routinesRow([routine("Brief", { state: "paused" })], "t-sales", ME, new Map())?.text).toBe("1 paused");
    expect(routinesRow([routine("Brief")], "t-ops", ME, new Map())).toBeNull();
  });

  it("says how many wait", () => {
    expect([0, 1, 3].map(waitsText)).toEqual([null, "1 waits for you", "3 wait for you"]);
  });

  it("shows only plugins agents can use", () => {
    expect(usablePlugins([{ available: true }, { available: false }])).toHaveLength(1);
  });
});

describe("what changed in a team folder", () => {
  it("leaves out other folders, Private and what is in several", () => {
    const team = (id: string) => ({ kind: "team" as const, team: { id } as Team });
    const places: Places = { ofRoot: (id) => (id === "r-sales" ? team("t-sales") : id === "r-ops" ? team("t-ops") : id ? { kind: "private" } : null), ofTeam: (id) => (id ? team(id) : null) };
    const rows = [
      { kind: "files", key: "1", rootId: "r-sales" },
      { kind: "files", key: "2", rootId: "r-ops" },
      { kind: "files", key: "3", rootId: "r-me" },
      { kind: "files", key: "4", rootId: null },
      { kind: "repo", key: "5", teamId: "t-sales" },
      { kind: "comment", key: "6", file: { rootId: "r-sales" } },
    ] as unknown as ChangedRow[];
    expect(rowsOfTeam(rows, places, "t-sales").map(({ key }) => key)).toEqual(["1", "5", "6"]);
  });

  it("finds the newest file, never a hidden one or another folder's", () => {
    const file = (name: string, day: number, rootId = "r-sales") => ({ rootId, parentId: rootId, kind: "file", name, updatedAt: `2026-12-${day}T09:00:00Z` });
    expect(newestIn([file("a.md", 10), file("b.md", 12), file(".state", 20), file("c.md", 21, "r-ops")], "r-sales")?.name).toBe("b.md");
    expect(newestIn([], "r-sales")).toBeNull();
  });
});

describe("the people and projects of a team folder", () => {
  it("lists everyone for General, else the team's members", () => {
    const member = (userId: string, teamIds?: string[]) => ({ userId, name: userId, email: `${userId}@acme.example`, image: null, role: "member", ...(teamIds ? { teamIds } : {}) }) as Member & { teamIds?: string[] };
    const members = [member("alex", ["t-sales"]), member("sam"), member("dana", ["t-ops"])];
    expect(teamMembers({ id: "t-general", isGeneral: true }, members).map((each) => each.userId)).toEqual(["alex", "sam", "dana"]);
    expect(teamMembers({ id: "t-sales", isGeneral: false }, members).map((each) => each.userId)).toEqual(["alex"]);
  });

  it("puts projects that are over after the others", () => {
    const project = (name: string, status: string | null) => ({ nodeId: name, name, project: status ? { status } : null }) as unknown as TeamProject;
    expect(openFirst([project("A", "completed"), project("B", "in_progress"), project("C", null)]).map(({ name }) => name)).toEqual(["B", "C", "A"]);
  });

  it("opens a project's page, else its place in Tasks, else its folder", () => {
    const node = (id: string, parentId: string | null, kind: "file" | "folder", name: string) => ({ id, parentId, rootId: "r", kind, name, path: "", updatedAt: "2026-12-28T09:00:00Z", updatedBy: { userId: ME, name: "Alex Morgan", agent: null, runId: null } }) as TreeNode;
    const tree = loadTree(emptyTree, { full: true, cursor: "1", removed: [], nodes: [node("r", null, "folder", "Sales"), node("q1", "r", "folder", "Q1"), node("page", "q1", "file", "project.md"), node("q2", "r", "folder", "Q2")] });
    expect(projectLeads(tree, { nodeId: "q1", name: "Q1", project: null })).toMatchObject({ kind: "node", node: { id: "page" } });
    expect(projectLeads(tree, { nodeId: "q2", name: "Q2", project: { id: "pr", name: "Q2" } as never })).toMatchObject({ kind: "project", project: { id: "pr" } });
    expect(projectLeads(tree, { nodeId: "q2", name: "Q2", project: null })).toEqual({ kind: "node", node: { id: "q2", name: "Q2", kind: "folder" } });
  });
});
