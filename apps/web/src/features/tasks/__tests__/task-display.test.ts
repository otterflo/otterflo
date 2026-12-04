import { describe, expect, it } from "vitest";
import { replaceTask, toSummary } from "../board";
import { changedFilesLabel, inReview, runningOf, runWaiting } from "../task-display";
import type { Task, TaskLastRun, TaskSummary } from "../types";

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

  it("gives the card's strip the run's wait, so it keeps its sea with amber words", () => {
    const now = new Date(Date.parse(RUNNING.startedAt) + 4 * 60_000);
    expect(runningOf(task("in_progress", { status: "waiting_approval", changedFiles: 0 }, { running: RUNNING }), now)).toMatchObject({ waiting: true });
    expect(runningOf(task("in_progress", { status: "running", changedFiles: 0 }, { running: RUNNING }), now)).not.toHaveProperty("waiting");
    expect(runningOf(task("todo", null), now)).toBeNull();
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
