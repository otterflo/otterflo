import { describe, expect, it } from "vitest";
import { compareTasks, groupByStatus, isOverdue, patchTask, planDrop, sortTasks } from "../board";
import { compareRanks, isRank, rankBetween } from "../rank";
import type { TaskSummary } from "../types";

function task(id: string, status: TaskSummary["status"], rank: string | null, extra: Partial<TaskSummary> = {}): TaskSummary {
  return {
    id,
    title: id,
    status,
    priority: "none",
    assignee: null,
    labels: [],
    due: null,
    rank,
    teamId: "team",
    projectId: null,
    path: `/Marketing/tasks/${id}.md`,
    updatedAt: "2026-11-22T09:00:00.000Z",
    error: null,
    running: null,
    lastRun: null,
    ...extra,
  };
}

describe("rankBetween", () => {
  it("makes the fractional-indexing package's keys", () => {
    expect(rankBetween(null, null)).toBe("a0");
    expect(rankBetween("a0", null)).toBe("a1");
    expect(rankBetween(null, "a0")).toBe("Zz");
    expect(rankBetween("a0", "a1")).toBe("a0V");
    expect(rankBetween("a0V", "a1")).toBe("a0l");
    expect(rankBetween("a0", "a0V")).toBe("a0G");
  });

  it("always lands strictly between its neighbours", () => {
    let low = "a0";
    let high = "a1";
    for (let i = 0; i < 50; i++) {
      const mid = rankBetween(low, high);
      expect(mid > low && mid < high).toBe(true);
      expect(isRank(mid)).toBe(true);
      if (i % 2) low = mid;
      else high = mid;
    }
  });

  it("refuses neighbours out of order", () => {
    expect(() => rankBetween("a1", "a0")).toThrow();
  });

  it("orders by character codes with missing ranks last", () => {
    expect(["a1", null, "Zz", "a0V"].sort(compareRanks)).toEqual(["Zz", "a0V", "a1", null]);
  });
});

describe("board order", () => {
  it("sorts by status column, then rank, then task number", () => {
    const tasks = [task("MKT-3", "todo", "a1"), task("MKT-2", "backlog", "a5"), task("MKT-1", "todo", "a0"), task("MKT-10", "todo", null), task("MKT-9", "todo", null)];
    expect(sortTasks(tasks).map((t) => t.id)).toEqual(["MKT-2", "MKT-1", "MKT-3", "MKT-9", "MKT-10"]);
  });

  it("groups into columns and leaves out files that aren't tasks", () => {
    const groups = groupByStatus([task("MKT-1", "done", "a0"), task("MKT-2", "todo", "a0"), task("MKT-3", null, null), { ...task("x", "todo", "a1"), id: null }]);
    expect(groups.get("todo")?.map((t) => t.id)).toEqual(["MKT-2"]);
    expect(groups.get("done")?.map((t) => t.id)).toEqual(["MKT-1"]);
    expect(groups.get("backlog")).toEqual([]);
  });

  it("re-sorts after a change", () => {
    const tasks = sortTasks([task("MKT-1", "todo", "a0"), task("MKT-2", "todo", "a1")]);
    expect(patchTask(tasks, "MKT-2", { rank: "Zz" }).map((t) => t.id)).toEqual(["MKT-2", "MKT-1"]);
    expect(compareTasks(task("A-1", "in_review", "a0"), task("A-2", "done", "a0"))).toBeLessThan(0);
  });

  it("knows overdue dates of open tasks only", () => {
    expect(isOverdue({ due: "2026-11-20", status: "todo" }, "2026-11-22")).toBe(true);
    expect(isOverdue({ due: "2026-11-22", status: "todo" }, "2026-11-22")).toBe(false);
    expect(isOverdue({ due: "2026-11-20", status: "done" }, "2026-11-22")).toBe(false);
  });
});

describe("planDrop", () => {
  const todo = [task("MKT-1", "todo", "a0"), task("MKT-2", "todo", "a1"), task("MKT-3", "todo", "a2")];

  it("moves a card to the top of its column", () => {
    const plan = planDrop(todo, todo[2]!, "todo", 0);
    expect(plan).toEqual({ rank: "Zz" });
    expect(compareRanks(plan!.rank, "a0")).toBeLessThan(0);
  });

  it("moves a card between two others, without sending the status", () => {
    // MKT-1 dropped between MKT-2 and MKT-3: index 1 among the other two cards.
    expect(planDrop(todo, todo[0]!, "todo", 1)).toEqual({ rank: "a1V" });
  });

  it("moves a card to the end of its column", () => {
    expect(planDrop(todo, todo[0]!, "todo", 2)).toEqual({ rank: "a3" });
  });

  it("does nothing when the card lands where it was", () => {
    expect(planDrop(todo, todo[1]!, "todo", 1)).toBeNull();
    expect(planDrop(todo, todo[0]!, "todo", 0)).toBeNull();
  });

  it("sends the status and a rank when the card changes column", () => {
    const review = task("MKT-9", "in_review", "a4");
    expect(planDrop(todo, review, "todo", 1)).toEqual({ status: "todo", rank: "a0V" });
    expect(planDrop([], review, "done", 0)).toEqual({ status: "done", rank: "a0" });
    expect(planDrop(todo, review, "todo", 99)).toEqual({ status: "todo", rank: "a3" });
  });

  it("goes after the last ranked card when the rest have no rank", () => {
    const column = [task("MKT-1", "todo", "a0"), task("MKT-2", "todo", null), task("MKT-3", "todo", null)];
    expect(planDrop(column, task("MKT-7", "backlog", "a9"), "todo", 2)).toEqual({ status: "todo", rank: "a1" });
  });

  it("finds room past tied and broken ranks", () => {
    const column = [task("MKT-1", "todo", "a0"), task("MKT-2", "todo", "a0"), task("MKT-3", "todo", "not a rank"), task("MKT-4", "todo", "a1")];
    expect(planDrop(column, task("MKT-7", "backlog", "a9"), "todo", 1)).toEqual({ status: "todo", rank: "a0V" });
  });
});
