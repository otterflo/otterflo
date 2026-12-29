import { describe, expect, it } from "vitest";
import { replaceTask, toSummary } from "../board";
import {
  asksByTask,
  assigneeOf,
  awaitsReviewOf,
  changedFilesLabel,
  dueOf,
  inReview,
  isWorking,
  reviewerOf,
  runWaiting,
  tagOf,
  waitsForReader,
  workerOf,
  type TaskReader,
} from "../task-display";
import type { Approval, Task, TaskLastRun, TaskSummary } from "../types";

const RUNNING = { runId: "run-1", agentName: "Claude Code", startedFor: "Alex Morgan", startedAt: "2026-11-23T10:00:00.000Z" };

function task(status: TaskSummary["status"], lastRun: TaskLastRun | null, extra: Partial<TaskSummary> = {}): TaskSummary {
  return {
    id: "MKT-12",
    title: "Write the launch FAQ",
    status,
    priority: "none",
    assignee: { type: "user", id: "u_alex", name: "Alex Morgan" },
    labels: [],
    due: null,
    rank: "a0",
    teamId: "team",
    projectId: null,
    path: "/Marketing/tasks/MKT-12.md",
    updatedAt: "2026-11-23T10:00:00.000Z",
    error: null,
    running: null,
    lastRun,
    ...extra,
  };
}

describe("cards read the task list's lastRun, not each task's activity", () => {
  it("says how many files the finished run changed on a task in review", () => {
    expect(changedFilesLabel(task("in_review", { status: "finished", changedFiles: 3 }))).toBe("3 files");
    expect(changedFilesLabel(task("in_review", { status: "finished", changedFiles: 1 }))).toBe("1 file");
  });

  it("says nothing when no files changed, the run didn't finish, or the task isn't waiting for review", () => {
    expect(changedFilesLabel(task("in_review", { status: "finished", changedFiles: 0 }))).toBeUndefined();
    expect(changedFilesLabel(task("in_review", { status: "stopped", changedFiles: 2 }))).toBeUndefined();
    expect(changedFilesLabel(task("in_review", null))).toBeUndefined();
    expect(changedFilesLabel(task("done", { status: "finished", changedFiles: 2 }))).toBeUndefined();
    expect(changedFilesLabel(task("in_review", { status: "running", changedFiles: 0 }, { running: RUNNING }))).toBeUndefined();
  });

  it("shows a running agent that waits for an answer as waiting", () => {
    expect(runWaiting(task("in_progress", { status: "waiting_approval", changedFiles: 0 }, { running: RUNNING }))).toBe(true);
    expect(runWaiting(task("in_progress", { status: "running", changedFiles: 0 }, { running: RUNNING }))).toBe(false);
    expect(runWaiting(task("in_progress", { status: "waiting_approval", changedFiles: 0 }))).toBe(false);
    expect(inReview(task("in_review", null, { running: RUNNING }))).toBe(false);
  });

  it("is at work only while nobody has to answer it", () => {
    expect(isWorking(task("in_progress", { status: "running", changedFiles: 0 }, { running: RUNNING }))).toBe(true);
    expect(isWorking(task("in_progress", { status: "waiting_approval", changedFiles: 0 }, { running: RUNNING }))).toBe(false);
    expect(isWorking(task("todo", null))).toBe(false);
  });
});

const ALEX = { type: "user" as const, id: "u_alex", name: "Alex Morgan" };
const SAM = { type: "user" as const, id: "u_sam", name: "Sam Taylor" };
const DREW = { type: "user" as const, id: "u_drew", name: "Drew Ellis" };
const OTTERFLO = { id: "otterflo", name: "Otterflo agent" };
const FINISHED: TaskLastRun = { status: "finished", changedFiles: 1, agent: OTTERFLO };
/** Somebody looking, with nothing asked of them. */
const reader = (me: { id: string }, asks: TaskReader["asks"] = new Map()): TaskReader => ({ me: me.id, asks });

describe("who a card names", () => {
  it("is whoever has the task, before anyone started an agent", () => {
    for (const status of ["backlog", "todo", "in_progress", "in_review", "done", "canceled"] as const) {
      expect(workerOf(task(status, null))).toEqual(ALEX);
      expect(workerOf(task(status, null, { assignee: null }))).toBeNull();
    }
    expect(workerOf(task("todo", null, { assignee: { type: "agent", id: "otterflo", name: "x" } }))).toEqual({ type: "agent", id: "otterflo", name: "Otterflo" });
  });

  it("is the agent while it works, whoever has the task", () => {
    const run: TaskLastRun = { status: "running", changedFiles: 0, agent: { id: "claude-code", name: "Claude Code" } };
    expect(workerOf(task("in_progress", run, { running: RUNNING }))).toEqual({ type: "agent", id: "claude-code", name: "Claude Code" });
    // An older server doesn't say which agent it is, only its name.
    expect(workerOf(task("in_progress", { status: "running", changedFiles: 0 }, { running: RUNNING }))).toEqual({ type: "agent", id: "", name: "Claude Code" });
  });

  it("stays the agent once the work is back with the person it was for", () => {
    for (const status of ["in_review", "done"] as const) {
      expect(workerOf(task(status, FINISHED, { startedBy: ALEX }))).toEqual({ type: "agent", id: "otterflo", name: "Otterflo" });
    }
  });

  it("is the person who took the work over, or who takes it up again", () => {
    expect(workerOf(task("in_review", FINISHED, { startedBy: ALEX, assignee: SAM }))).toEqual(SAM);
    expect(workerOf(task("in_review", FINISHED, { startedBy: ALEX, assignee: null }))).toBeNull();
    expect(workerOf(task("in_progress", FINISHED, { startedBy: ALEX }))).toEqual(ALEX);
    expect(workerOf(task("todo", FINISHED, { startedBy: ALEX }))).toEqual(ALEX);
  });

  it("is the person when the agent failed or was stopped, or the run doesn't say who it was", () => {
    expect(workerOf(task("in_review", { ...FINISHED, status: "failed" }, { startedBy: ALEX }))).toEqual(ALEX);
    expect(workerOf(task("in_review", { ...FINISHED, status: "stopped" }, { startedBy: ALEX }))).toEqual(ALEX);
    expect(workerOf(task("in_review", { ...FINISHED, agent: null }, { startedBy: ALEX }))).toEqual(ALEX);
    expect(workerOf(task("in_review", FINISHED))).toEqual(ALEX);
  });

  it("is never the reviewer, and the reviewer is never the assignee", () => {
    const reviewed = task("in_review", null, { reviewer: DREW });
    expect(assigneeOf(reviewed)).toEqual(ALEX);
    expect(reviewerOf(reviewed)).toEqual(DREW);
    expect(reviewerOf(task("in_review", null))).toBeNull();
  });
});

describe("the one tag", () => {
  const asks = new Map([["MKT-12", { title: "Send the email" }]]);
  const waiting: TaskLastRun = { status: "waiting_approval", changedFiles: 0, agent: OTTERFLO };

  it("is Waiting for you for the reviewer, and says who reviews to everyone else", () => {
    const reviewed = task("in_review", FINISHED, { startedBy: ALEX, reviewer: DREW });
    expect(tagOf(reviewed, reader(DREW))).toEqual({ tone: "amber", text: "Waiting for you" });
    for (const other of [ALEX, SAM]) expect(tagOf(reviewed, reader(other))).toEqual({ tone: "gray", text: "Drew reviews", title: "Drew Ellis reviews" });
    // It isn't the reviewer's yet while the work goes on.
    expect(tagOf({ ...reviewed, status: "in_progress" }, reader(DREW))).toBeNull();
    expect(tagOf({ ...reviewed, status: "done" }, reader(DREW))).toBeNull();
  });

  it("is Waiting for you for the person an agent finished it for, when nobody is named to check it", () => {
    const finished = task("in_review", FINISHED, { startedBy: ALEX });
    expect(tagOf(finished, reader(ALEX))?.text).toBe("Waiting for you");
    expect(tagOf(finished, reader(SAM))).toBeNull();
    // Their own work in review waits for somebody else, and the app doesn't know for whom.
    expect(tagOf(task("in_review", null), reader(ALEX))).toBeNull();
  });

  it("isn't there while an agent still works on something in review", () => {
    const working = task("in_review", { status: "running", changedFiles: 0, agent: OTTERFLO }, { running: RUNNING, startedBy: ALEX, reviewer: DREW });
    for (const each of [ALEX, DREW, SAM]) expect(tagOf(working, reader(each))).toBeNull();
    expect(isWorking(working)).toBe(true);
  });

  it("is Waiting for you when the agent asks the person reading, with the question", () => {
    const asking = task("in_progress", waiting, { running: RUNNING, startedBy: ALEX });
    expect(tagOf(asking, reader(ALEX, asks))).toEqual({ tone: "amber", text: "Waiting for you", title: "Send the email" });
    expect(tagOf(asking, reader(SAM))).toEqual({ tone: "gray", text: "Waiting for Alex", title: "Waiting for Alex Morgan" });
    expect(isWorking(asking)).toBe(false);
  });

  it("follows the person's own questions, which are fresher than the list", () => {
    // Just asked: the list still says the agent works.
    const working = task("in_progress", { status: "running", changedFiles: 0, agent: OTTERFLO }, { running: RUNNING, startedBy: ALEX });
    expect(tagOf(working, reader(ALEX, asks))?.text).toBe("Waiting for you");
    // Just answered: the list still says it waits. Nothing is said for that moment.
    const asking = task("in_progress", waiting, { running: RUNNING, startedBy: ALEX });
    expect(tagOf(asking, reader(ALEX))).toBeNull();
    // Not known yet: the list is all there is.
    expect(tagOf(asking, reader(ALEX, null))?.text).toBe("Waiting for you");
    expect(tagOf(asking, reader(SAM, null))?.text).toBe("Waiting for Alex");
  });

  it("is never Waiting for you on a subagent's part that is only in review, whoever looks", () => {
    const helper = { runId: "r", swarmId: "s", leadAgent: OTTERFLO, leadTaskId: null, startedFor: "Alex Morgan" };
    for (const part of [{ parent: { id: "MKT-9", title: null } }, { helperOf: helper }]) {
      expect(tagOf(task("in_review", FINISHED, { startedBy: ALEX, ...part }), reader(ALEX))).toBeNull();
      expect(tagOf(task("in_review", FINISHED, { startedBy: ALEX, reviewer: ALEX, ...part }), reader(ALEX))).toEqual({ tone: "gray", text: "Alex reviews", title: "Alex Morgan reviews" });
      // But it is when that subagent asks.
      expect(tagOf(task("in_progress", waiting, { running: RUNNING, startedBy: ALEX, ...part }), reader(ALEX, asks))?.text).toBe("Waiting for you");
    }
  });

  it("is Run failed until somebody takes it further, after what waits for the person", () => {
    const failed: TaskLastRun = { status: "failed", changedFiles: 0, agent: OTTERFLO };
    expect(tagOf(task("in_progress", failed, { startedBy: ALEX }), reader(ALEX))).toEqual({ tone: "red", text: "Run failed" });
    expect(tagOf(task("in_review", failed, { startedBy: ALEX, reviewer: DREW }), reader(SAM))?.text).toBe("Run failed");
    expect(tagOf(task("in_review", failed, { startedBy: ALEX, reviewer: DREW }), reader(DREW))?.text).toBe("Waiting for you");
    expect(tagOf(task("done", failed), reader(ALEX))).toBeNull();
    expect(tagOf(task("canceled", failed), reader(ALEX))).toBeNull();
  });

  it("calls whoever left by all of their name", () => {
    expect(tagOf(task("in_review", null, { reviewer: { ...DREW, name: "Former member" } }), reader(ALEX))?.text).toBe("Former member reviews");
  });

  it("knows whose finished work it is", () => {
    const finished = task("in_review", FINISHED, { startedBy: ALEX });
    expect([ALEX, SAM].map((each) => awaitsReviewOf(finished, each.id))).toEqual([true, false]);
    expect(waitsForReader(finished, reader(ALEX))).toBe(true);
  });
});

describe("the person's open questions by task", () => {
  const approval = (id: string, taskId: string | null, status = "pending") =>
    ({ id, title: id, status, run: { kind: taskId ? "task" : "chat", chatId: null, taskId, agent: { id: "otterflo", name: "Otterflo", harness: "otterflo" } } }) as unknown as Approval;

  it("keeps the first of each task, and only what is still open", () => {
    const asks = asksByTask([approval("a", "MKT-1", "allowed"), approval("b", "MKT-1"), approval("c", "MKT-1"), approval("d", null), { ...approval("e", "MKT-2"), run: undefined }]);
    expect([...asks!].map(([taskId, each]) => [taskId, each.id])).toEqual([["MKT-1", "b"]]);
    expect(asksByTask(undefined)).toBeNull();
    expect(asksByTask([])?.size).toBe(0);
  });
});

describe("when it is due", () => {
  const NOW = new Date(2026, 11, 28, 9, 0);

  it("is late only while there is something left to do", () => {
    expect(dueOf({ due: "2026-12-25", status: "in_review" }, NOW)).toEqual({ text: "3 days late", tone: "late" });
    expect(dueOf({ due: "2026-12-25", status: "done" }, NOW)).toEqual({ text: "Dec 25", tone: "plain" });
    expect(dueOf({ due: "2026-12-25", status: "canceled" }, NOW)).toEqual({ text: "Dec 25", tone: "plain" });
    expect(dueOf({ due: "2026-12-28", status: "todo" }, NOW)).toEqual({ text: "Today", tone: "today" });
    expect(dueOf({ due: null, status: "todo" }, NOW)).toBeNull();
    expect(dueOf({ due: "soon", status: "todo" }, NOW)).toBeNull();
  });
});

describe("lastRun through the list's caches", () => {
  it("stays on a card when a change comes back", () => {
    const reviewed = task("in_review", { status: "finished", changedFiles: 3 });
    expect(toSummary({ ...reviewed, description: "", nodeId: "n1", version: 4 } as Task).lastRun).toEqual({ status: "finished", changedFiles: 3 });
  });

  it("keeps the list's lastRun when an answer doesn't carry one, and takes the answer's when it does", () => {
    const list = [task("in_review", { status: "finished", changedFiles: 3 })];
    const { lastRun: _dropped, ...withoutRun } = task("done", null);
    expect(replaceTask(list, withoutRun as TaskSummary)[0]).toMatchObject({ status: "done", lastRun: { status: "finished", changedFiles: 3 } });
    expect(replaceTask(list, task("in_progress", { status: "queued", changedFiles: 0 }, { running: RUNNING }))[0]?.lastRun).toEqual({
      status: "queued",
      changedFiles: 0,
    });
  });
});
