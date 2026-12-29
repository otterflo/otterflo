import { describe, expect, it } from "vitest";
import { NO_PROJECT } from "../task-paths";
import { applyFilter, filterCount, NO_FILTER, type TaskFilter } from "../task-filter";
import type { TaskSummary } from "../types";

function task(id: string, extra: Partial<TaskSummary> = {}): TaskSummary {
  return {
    id,
    title: id,
    status: "todo",
    priority: "none",
    assignee: null,
    labels: [],
    due: null,
    rank: null,
    teamId: "team",
    projectId: null,
    path: `/Fernway/tasks/${id}.md`,
    updatedAt: "2026-12-04T09:00:00.000Z",
    error: null,
    running: null,
    lastRun: null,
    ...extra,
  };
}

const alex = { userId: "u-alex", name: "Alex Morgan", agent: null };
const sam = { userId: "u-sam", name: "Sam Taylor", agent: null };
const otterfloForAlex = { userId: "u-alex", name: "Alex Morgan", agent: { id: "otterflo", name: "Otterflo" } };

const tasks = [
  task("FERN-1", { createdBy: alex }),
  task("FERN-2", { createdBy: sam }),
  task("FERN-3", { createdBy: otterfloForAlex }),
  task("FERN-4", { createdBy: null }),
];

describe("the Created by filter", () => {
  it("keeps the tasks I made myself, not the ones an agent made for me", () => {
    expect(applyFilter(tasks, { ...NO_FILTER, createdBy: "me" }, "u-alex").map((t) => t.id)).toEqual(["FERN-1"]);
  });

  it("keeps the tasks agents made, for anyone", () => {
    expect(applyFilter(tasks, { ...NO_FILTER, createdBy: "agents" }, "u-sam").map((t) => t.id)).toEqual(["FERN-3"]);
  });

  it("keeps everything for Anyone, including tasks whose author isn't known", () => {
    expect(applyFilter(tasks, NO_FILTER, "u-alex")).toHaveLength(4);
  });

  it("counts as one filter on", () => {
    expect(filterCount(NO_FILTER)).toBe(0);
    expect(filterCount({ ...NO_FILTER, createdBy: "me" })).toBe(1);
    expect(filterCount({ ...NO_FILTER, createdBy: "agents", assignee: "me" })).toBe(2);
  });
});

describe("whose tasks a page shows", () => {
  const ALEX = { type: "user" as const, id: "u-alex", name: "Alex Morgan" };
  const SAM = { type: "user" as const, id: "u-sam", name: "Sam Taylor" };
  const OTTERFLO = { id: "otterflo", name: "Otterflo" };
  const running = { runId: "run-1", agentName: "Otterflo", startedFor: "Alex Morgan", startedAt: "2026-12-04T09:00:00.000Z" };
  const all = [
    task("FERN-1", { assignee: ALEX }),
    task("FERN-2", { assignee: SAM }),
    // An agent works on it for Alex.
    task("FERN-3", { status: "in_progress", assignee: { type: "agent", id: "otterflo", name: "Otterflo" }, startedBy: ALEX, running, lastRun: { status: "running", changedFiles: 0, agent: OTTERFLO } }),
    // An agent did it for Alex, and Sam looks at it.
    task("FERN-4", { status: "in_review", assignee: ALEX, startedBy: ALEX, reviewer: SAM, lastRun: { status: "finished", changedFiles: 1, agent: OTTERFLO } }),
    // A part of it that its lead gave to a subagent.
    task("FERN-5", { status: "in_progress", parent: { id: "FERN-3", title: "The whole" }, assignee: { type: "agent", id: "otterflo", name: "Otterflo" }, startedBy: ALEX, running, lastRun: { status: "running", changedFiles: 0, agent: OTTERFLO } }),
    task("FERN-6"),
    // Sam is to look at it once it is ready.
    task("FERN-7", { reviewer: SAM }),
  ];
  const idsFor = (assignee: TaskFilter["assignee"], me = "u-alex") => applyFilter(all, { ...NO_FILTER, assignee }, me).map(({ id }) => id);

  it("are a person's own, the ones an agent does for them, and the ones they look at now", () => {
    expect(idsFor("me")).toEqual(["FERN-1", "FERN-3", "FERN-4"]);
    expect(idsFor("me", "u-sam")).toEqual(["FERN-2", "FERN-4"]);
    expect(idsFor("user:u-sam")).toEqual(["FERN-2", "FERN-4"]);
    expect(idsFor("user:u-gone")).toEqual([]);
  });

  it("are for Agents and No one the ones whose card says so", () => {
    expect(idsFor("agents")).toEqual(["FERN-3", "FERN-4", "FERN-5"]);
    expect(idsFor("none")).toEqual(["FERN-6", "FERN-7"]);
  });

  it("can be one project's, or those in none", () => {
    const tasks = [task("FERN-1", { projectId: "p-1" }), task("FERN-2", { projectId: "p-2" }), task("FERN-3")];
    const idsIn = (project: string) => applyFilter(tasks, { ...NO_FILTER, project }, "u-alex").map(({ id }) => id);
    expect(idsIn("p-1")).toEqual(["FERN-1"]);
    expect(idsIn(NO_PROJECT)).toEqual(["FERN-3"]);
  });
});
