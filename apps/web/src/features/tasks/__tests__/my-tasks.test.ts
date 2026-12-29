import { describe, expect, it } from "vitest";
import { myTasks, myTasksCount } from "../my-tasks-data";
import type { TaskReader } from "../task-display";
import type { TaskSummary } from "../types";

const ALEX = { type: "user", id: "u_alex", name: "Alex Morgan" };
const SAM = { type: "user", id: "u_sam", name: "Sam Taylor" };
const OTTERFLO = { type: "agent", id: "a_otterflo", name: "Otterflo" };

const task = (id: string, status: TaskSummary["status"], extra: Record<string, unknown> = {}): TaskSummary =>
  ({ id, title: id, status, rank: "a0", due: null, assignee: null, reviewer: null, running: null, lastRun: null, startedBy: null, parent: null, helperOf: null, path: `/${id}.md`, ...extra }) as unknown as TaskSummary;

const working = { running: { runId: "r1", agentName: "Otterflo", startedFor: "Alex Morgan", startedAt: "2026-12-27T09:00:00Z" }, lastRun: { id: "r1", status: "running", changedFiles: 0, agent: OTTERFLO } };
const finished = { lastRun: { id: "r1", status: "finished", changedFiles: 2, agent: OTTERFLO } };
const failed = { lastRun: { id: "r1", status: "failed", changedFiles: 0, agent: OTTERFLO } };
const alex: TaskReader = { me: "u_alex", asks: new Map() };

const ids = (tasks: readonly TaskSummary[], reader = alex) => {
  const { waiting, agents, assigned } = myTasks(tasks, reader);
  return { waiting: waiting.map((each) => each.id), agents: agents.map((each) => each.id), assigned: assigned.map((each) => each.id) };
};

describe("My tasks", () => {
  it("puts first what waits for the person: an agent's question, and finished work that is theirs to look at", () => {
    const tasks = [
      task("A-1", "todo", { assignee: ALEX }),
      task("A-2", "in_progress", { startedBy: SAM, assignee: OTTERFLO, ...working }),
      task("A-3", "in_review", { startedBy: ALEX, assignee: ALEX, ...finished }),
      task("A-4", "in_review", { startedBy: SAM, assignee: SAM, reviewer: ALEX, ...finished }),
    ];
    expect(ids(tasks, { me: "u_alex", asks: new Map([["A-2", { title: "Send it" }]]) })).toEqual({ waiting: ["A-2", "A-3", "A-4"], agents: [], assigned: ["A-1"] });
    expect(ids(tasks)).toEqual({ waiting: ["A-3", "A-4"], agents: [], assigned: ["A-1"] });
  });

  it("has the agents they started, those that stopped before those at work, and each task once", () => {
    const tasks = [
      task("A-1", "in_progress", { startedBy: ALEX, assignee: OTTERFLO, ...working }),
      task("A-2", "in_progress", { startedBy: ALEX, assignee: ALEX, ...failed }),
      task("A-3", "in_review", { startedBy: ALEX, assignee: ALEX, reviewer: SAM, ...finished }),
    ];
    expect(ids(tasks)).toEqual({ waiting: [], agents: ["A-2", "A-3", "A-1"], assigned: [] });
    expect(myTasksCount(myTasks(tasks, alex))).toBe(3);
  });

  it("leaves out what is done, and who only wrote their name into a copy without an agent", () => {
    expect(ids([task("A-1", "done", { assignee: ALEX }), task("A-2", "canceled", { assignee: ALEX }), task("A-3", "in_progress", { startedBy: ALEX, assignee: SAM })])).toEqual({
      waiting: [],
      agents: [],
      assigned: [],
    });
  });

  it("leaves out the parts a lead gave away, until one of them asks the person something", () => {
    const parent = { runId: "r0", taskId: "A-1" };
    const tasks = [
      task("A-1", "in_progress", { startedBy: ALEX, assignee: OTTERFLO, ...working }),
      task("A-2", "in_progress", { startedBy: ALEX, assignee: OTTERFLO, parent, ...working }),
      task("A-3", "in_review", { startedBy: ALEX, assignee: ALEX, helperOf: { runId: "r0" }, ...finished }),
    ];
    expect(ids(tasks)).toEqual({ waiting: [], agents: ["A-1"], assigned: [] });
    expect(ids(tasks, { me: "u_alex", asks: new Map([["A-2", { title: "Which date?" }]]) })).toEqual({ waiting: ["A-2"], agents: ["A-1"], assigned: [] });
  });
});
