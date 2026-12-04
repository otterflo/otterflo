import { describe, expect, it } from "vitest";
import { applyFilter, filterCount, NO_FILTER } from "../task-filter";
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
