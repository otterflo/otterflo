import { describe, expect, it } from "vitest";
import {
  compareTasks,
  groupByStatus,
  hasColumn,
  isOverdue,
  needsFixing,
  patchTask,
  planDrop,
  planStatus,
  replaceTask,
  sameTask,
  sortTasks,
  taskKey,
  toSummary,
  unplacedTasks,
} from "../board";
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

  it("always lands strictly between its neighbors", () => {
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

  it("refuses neighbors out of order", () => {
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

  it("groups into columns, and puts files without an ID or a status in Needs fixing", () => {
    const noStatus = task("MKT-3", null, null, { updatedAt: "2026-11-22T10:00:00.000Z" });
    const noId = { ...task("x", "todo", "a1", { updatedAt: "2026-11-22T11:00:00.000Z" }), id: null };
    const tasks = [task("MKT-1", "done", "a0"), task("MKT-2", "todo", "a0"), noStatus, noId];
    const groups = groupByStatus(tasks);
    expect(groups.get("todo")?.map((t) => t.id)).toEqual(["MKT-2"]);
    expect(groups.get("done")?.map((t) => t.id)).toEqual(["MKT-1"]);
    expect(groups.get("backlog")).toEqual([]);
    // Never hidden (W72a): newest first in the group at the start.
    expect(unplacedTasks(tasks)).toEqual([noId, noStatus]);
    expect(hasColumn(noStatus)).toBe(false);
    expect(hasColumn(noId)).toBe(false);
  });

  it("keeps a broken task in its last good column, marked as needing a fix", () => {
    const broken = task("MKT-12", "in_progress", "a0", {
      title: "Draft launch emails",
      error: 'The status "doing!" isn\'t one Otterflo knows.',
      lastGoodVersion: 4,
      unreadFields: ["status"],
    });
    const groups = groupByStatus([broken, task("MKT-15", "in_progress", "a1")]);
    expect(groups.get("in_progress")?.map((t) => t.id)).toEqual(["MKT-12", "MKT-15"]);
    expect(needsFixing(broken)).toBe(true);
    expect(needsFixing(task("MKT-15", "todo", null))).toBe(false);
    expect(unplacedTasks([broken])).toEqual([]);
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

describe("matching rows", () => {
  it("knows a task file by its node, else by its ID", () => {
    expect(sameTask({ id: "MKT-1", nodeId: "a" }, { id: "MKT-1", nodeId: "b" })).toBe(false);
    expect(sameTask({ id: "MKT-1", nodeId: "a" }, { id: "MKT-9", nodeId: "a" })).toBe(true);
    expect(sameTask({ id: "MKT-1" }, { id: "MKT-1", nodeId: "a" })).toBe(true);
    expect(sameTask({ id: null }, { id: null })).toBe(false);
    expect(taskKey({ id: "MKT-1", nodeId: "a", path: "/p" })).toBe("a");
    expect(taskKey({ id: null, path: "/Marketing/tasks/idea.md" })).toBe("/Marketing/tasks/idea.md");
  });

  it("replaces the row of the same file, not a copy of its ID", () => {
    const owner = task("MKT-1", "todo", "a0", { nodeId: "a" });
    const copy = task("MKT-1", "todo", "a1", { nodeId: "b", error: "MKT-1 is also the ID of …", path: "/Marketing/tasks/MKT-1 copy.md" });
    const next = replaceTask([owner, copy], { ...owner, title: "Renamed", status: "done" });
    expect(next.find((t) => t.nodeId === "a")?.title).toBe("Renamed");
    expect(next.find((t) => t.nodeId === "b")?.title).toBe("MKT-1");
    // A move changes the file that owns the ID, not the copy.
    const moved = patchTask([copy, owner], "MKT-1", { rank: "Zz" });
    expect(moved.find((t) => t.nodeId === "a")?.rank).toBe("Zz");
    expect(moved.find((t) => t.nodeId === "b")?.rank).toBe("a1");
  });

  it("keeps the new fields in a summary, with defaults from older servers", () => {
    const summary = toSummary(task("MKT-1", "todo", "a0"));
    expect(summary).toMatchObject({ nodeId: null, recovered: false, lastGoodVersion: null, unreadFields: [] });
    expect(toSummary(task("MKT-1", null, null, { nodeId: "a", recovered: true, lastGoodVersion: 3, unreadFields: ["status"] }))).toMatchObject({
      nodeId: "a",
      recovered: true,
      lastGoodVersion: 3,
      unreadFields: ["status"],
    });
  });
});

describe("a card after a save", () => {
  const alex = { type: "user" as const, id: "u_alex", name: "Alex Morgan" };
  const drew = { type: "user" as const, id: "u_drew", name: "Drew Ellis" };
  const full = task("MKT-1", "in_review", "a0", {
    nodeId: "a",
    icon: "🚀",
    assignee: alex,
    reviewer: drew,
    startedBy: alex,
    design: "/Marketing/Launch cover",
    parent: { id: "MKT-9", title: "Launch" },
    lastRun: { status: "finished", changedFiles: 1, agent: { id: "otterflo", name: "Otterflo" } },
    designs: ["d1", "d2"],
  });

  it("keeps its icon, its reviewer, its agent and its pictures when the answer says less", () => {
    // The answer to a save holds one task: no designs, and from an older server no run, reviewer or icon either.
    const { designs: _designs, lastRun: _run, reviewer: _reviewer, icon: _icon, startedBy: _startedBy, ...answer } = full;
    const [next] = replaceTask([full], { ...answer, status: "done", title: "Renamed" } as TaskSummary);
    expect(next).toEqual({ ...full, status: "done", title: "Renamed" });
  });

  it("takes what the answer does say, nothing included", () => {
    const [next] = replaceTask([full], { ...full, reviewer: null, icon: null, lastRun: null, designs: undefined });
    expect(next).toMatchObject({ reviewer: null, icon: null, lastRun: null, designs: ["d1", "d2"] });
  });

  it("never takes what only a task's own page has", () => {
    const answer = { ...full, description: "Long", version: 7, updatedBy: { userId: "u_alex", name: "Alex Morgan", agent: null } } as unknown as TaskSummary;
    const summary = toSummary(answer);
    for (const field of ["description", "version", "updatedBy"]) {
      expect(summary).not.toHaveProperty(field);
      expect(replaceTask([full], answer)[0]).not.toHaveProperty(field);
    }
    expect(summary).toMatchObject({ reviewer: drew, design: "/Marketing/Launch cover", parent: { id: "MKT-9" }, startedBy: alex });
  });
});

describe("planStatus", () => {
  it("changes the status alone, where a place in the column means nothing", () => {
    expect(planStatus({ status: "todo" }, "in_progress")).toEqual({ status: "in_progress" });
    expect(planStatus({ status: "todo" }, "todo")).toBeNull();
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
