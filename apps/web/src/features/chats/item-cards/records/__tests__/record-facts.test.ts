import { describe, expect, it } from "vitest";
import {
  accountStatus,
  changedLabel,
  databaseStatus,
  failureLines,
  itemsLabel,
  lastRuns,
  parentLabel,
  peopleLabel,
  projectSplit,
  projectTrailing,
  rangeStatus,
  rangeTrailing,
  routineTrailing,
  runsLine,
  tableTrailing,
  taskTrailing,
} from "../record-facts";

/** Thursday, Dec 3 2026, 10:00 local. */
const NOW = new Date(2026, 11, 3, 10, 0);
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

const task = { status: "todo" as const, due: null, running: null, lastRun: null, updatedAt: ago(60) };

describe("the fact that counts in a task's row", () => {
  it("says what its run does, then how it ended, then when it is due, then its status", () => {
    expect(taskTrailing({ ...task, status: "in_progress", running: { runId: "r", agentName: "Otterflo", startedFor: "Alex", startedAt: ago(5) } }, NOW)).toEqual({ text: "Working" });
    expect(taskTrailing({ ...task, status: "in_progress", lastRun: { status: "failed", changedFiles: 0 } }, NOW)).toEqual({ text: "Run failed", tone: "destructive" });
    expect(taskTrailing({ ...task, status: "done", updatedAt: new Date(2026, 11, 2, 15).toISOString() }, NOW)).toEqual({ text: "Done Dec 2" });
    expect(taskTrailing({ ...task, status: "canceled" }, NOW)).toEqual({ text: "Canceled" });
    expect(taskTrailing({ ...task, due: "2026-12-19" }, NOW)).toEqual({ text: "Due Dec 19" });
    expect(taskTrailing({ ...task, due: "2026-12-03" }, NOW)).toEqual({ text: "Due today" });
    expect(taskTrailing({ ...task, due: "2026-12-01" }, NOW)).toEqual({ text: "2 days late", tone: "destructive" });
    expect(taskTrailing({ ...task, status: "in_review" }, NOW)).toEqual({ text: "In review" });
    expect(taskTrailing({ ...task, status: null }, NOW)).toBeNull();
  });

  it("forgets a failed run and a due date once the task is done or canceled", () => {
    expect(taskTrailing({ ...task, status: "canceled", lastRun: { status: "failed", changedFiles: 0 } }, NOW)).toEqual({ text: "Canceled" });
    expect(taskTrailing({ ...task, status: "canceled", due: "2026-12-01" }, NOW)).toEqual({ text: "Canceled" });
  });
});

describe("a range's row", () => {
  it("says Run failed when one's did, Done when all are, else how many", () => {
    const failed = { ...task, lastRun: { status: "failed" as const, changedFiles: 0 } };
    expect(rangeTrailing([task, failed], 2)).toEqual({ text: "Run failed", tone: "destructive" });
    expect(rangeTrailing([{ ...task, status: "done" }, { ...task, status: "canceled" }], 2)).toEqual({ text: "Done" });
    // One the person can't see: not all done.
    expect(rangeTrailing([{ ...task, status: "done" }], 2)).toEqual({ text: "2 tasks" });
    expect(rangeTrailing([task, task, task, task], 4)).toEqual({ text: "4 tasks" });
  });

  it("shows the first task that still waits on work", () => {
    expect(rangeStatus([{ status: "done" }, { status: "in_review" }, { status: "todo" }])).toBe("in_review");
    expect(rangeStatus([{ status: "done" }, { status: "canceled" }])).toBe("done");
  });
});

describe("other kinds", () => {
  it("gives a project its progress and its bar's split", () => {
    expect(projectTrailing({ progress: { done: 3, total: 8 } })).toEqual({ text: "3/8 tasks" });
    expect(projectTrailing({ progress: { done: 0, total: 1 } })).toEqual({ text: "0/1 task" });
    expect(projectTrailing({ progress: { done: 0, total: 0 } })).toEqual({ text: "No tasks" });
    const statuses = ["done", "done", "in_review", "in_progress", "todo", "backlog", "canceled"] as const;
    expect(projectSplit(statuses.map((status) => ({ status })))).toEqual({ done: 2, review: 1, progress: 1, todo: 2 });
  });

  it("says when a file or a design changed as every list does, never how long ago", () => {
    expect(changedLabel("Edited", ago(120), NOW)).toBe("Edited 8:00 AM");
    expect(changedLabel("Built", ago(60 * 30), NOW)).toBe("Built Wed");
    expect(changedLabel("Edited", new Date(2026, 10, 20, 9).toISOString(), NOW)).toBe("Edited Nov 20");
    expect(changedLabel("Edited", null, NOW)).toBeNull();
  });

  it("counts a folder's items and names where a node is", () => {
    expect(itemsLabel(12)).toBe("12 items");
    expect(itemsLabel(1)).toBe("1 item");
    expect(itemsLabel(0)).toBe("Empty");
    expect(parentLabel("/Marketing/campaigns/Launch plan.md")).toBe("Marketing/campaigns");
    expect(parentLabel("/Marketing")).toBeNull();
  });

  it("says when a routine runs next, or that it is paused", () => {
    expect(routineTrailing({ state: "active", nextRunAt: new Date(2026, 11, 7, 9).toISOString() }, NOW)).toEqual({ text: "Next Mon" });
    expect(routineTrailing({ state: "active", nextRunAt: new Date(2026, 11, 4, 9).toISOString() }, NOW)).toEqual({ text: "Runs tomorrow" });
    expect(routineTrailing({ state: "active", nextRunAt: new Date(2026, 11, 3, 18).toISOString() }, NOW)).toEqual({ text: "Runs today" });
    expect(routineTrailing({ state: "active", nextRunAt: new Date(2026, 11, 15, 9).toISOString() }, NOW)).toEqual({ text: "Next Dec 15" });
    expect(routineTrailing({ state: "paused", nextRunAt: null }, NOW)).toEqual({ text: "Paused" });
    expect(routineTrailing({ state: "active", nextRunAt: null }, NOW)).toBeNull();
  });

  it("gives a routine's last runs, oldest first, and a line about them", () => {
    const firings = [
      { id: "a", status: "started" as const, run: { id: "1", status: "finished" }, receivedAt: new Date(2026, 10, 30, 9).toISOString() },
      { id: "b", status: "skipped" as const, run: null, receivedAt: new Date(2026, 10, 27, 9).toISOString() },
      { id: "c", status: "started" as const, run: { id: "2", status: "failed" }, receivedAt: new Date(2026, 10, 23, 9).toISOString() },
      { id: "d", status: "failed_to_start" as const, run: null, receivedAt: new Date(2026, 10, 16, 9).toISOString() },
    ];
    const runs = lastRuns(firings);
    expect(runs.map((run) => [run.id, run.ok])).toEqual([
      ["d", false],
      ["c", false],
      ["a", true],
    ]);
    expect(runsLine(runs, new Date(2026, 11, 7, 9).toISOString(), NOW)).toBe("Last 3 runs · 2 failed, last Nov 23 · next Dec 7");
    expect(runsLine([], null, NOW)).toBe("No runs yet");
    expect(lastRuns(firings, 1).map((run) => run.id)).toEqual(["a"]);
  });

  it("says in words whether a plugin is connected, and how many rows a table has", () => {
    expect(databaseStatus("ready")).toEqual({ text: "Connected" });
    expect(databaseStatus("warning")).toEqual({ text: "Connected, with a warning" });
    expect(databaseStatus("unreachable")).toEqual({ text: "Unreachable", tone: "destructive" });
    expect(accountStatus("needs_reconnect")).toEqual({ text: "Needs reconnecting", tone: "destructive" });
    expect(accountStatus("disconnected")).toEqual({ text: "Disconnected" });
    expect(accountStatus("paused")).toEqual({ text: "Paused" });
    expect(tableTrailing(1284)).toEqual({ text: "1,284 rows" });
    expect(tableTrailing(undefined)).toBeNull();
    expect(peopleLabel(3)).toBe("3 people");
    expect(peopleLabel(1)).toBeNull();
  });
});

describe("a failed run's box", () => {
  it("titles it with the error's first line when it has several", () => {
    expect(failureLines("The repo checkout failed\nfatal: could not read from remote repository (exit 128)", ago(60 * 48), NOW)).toEqual({
      title: "The repo checkout failed",
      detail: "fatal: could not read from remote repository (exit 128) · Tue",
    });
  });

  it("says the run failed over a one-line error, and copes with none", () => {
    expect(failureLines("Out of budget.", null, NOW)).toEqual({ title: "The run failed", detail: "Out of budget." });
    expect(failureLines(null, null, NOW)).toEqual({ title: "The run failed", detail: null });
  });
});
