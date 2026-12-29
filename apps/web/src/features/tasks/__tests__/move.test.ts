import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { patchTask, sortTasks } from "../board";
import { baseVersionOf, conflictMessage, sendMove, settleMove } from "../move";
import type { Task, TaskSummary } from "../types";

function summary(id: string, status: TaskSummary["status"], rank: string): TaskSummary {
  return {
    id,
    title: `Task ${id}`,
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
  };
}

function full(base: TaskSummary, extra: Partial<Task> = {}): Task {
  return {
    ...base,
    description: "",
    nodeId: `node-${base.id}`,
    version: 3,
    startedBy: null,
    createdAt: null,
    createdBy: null,
    updatedBy: { userId: "u_dana", name: "Dana Brooks", agent: null },
    ...extra,
  };
}

const conflict = (current: Task) =>
  new ApiError("api", 409, "conflict", "The task changed since version 2.", { error: { code: "conflict", message: "Changed", current } });

describe("moving a card", () => {
  const before = sortTasks([summary("MKT-1", "todo", "a0"), summary("MKT-2", "todo", "a1"), summary("MKT-3", "in_progress", "a0")]);

  it("sends the rank, the status and the base version, then takes the server's copy", async () => {
    const answer = full(summary("MKT-1", "in_progress", "a1"), { version: 3 });
    const patch = vi.fn().mockResolvedValue(answer);
    const outcome = await sendMove(patch, { status: "in_progress", rank: "a1" }, 2);
    expect(patch).toHaveBeenCalledWith({ rank: "a1", status: "in_progress", baseVersion: 2 });
    expect(outcome).toEqual({ kind: "moved", task: answer });

    const optimistic = patchTask(before, "MKT-1", { status: "in_progress", rank: "a1" });
    const settled = settleMove(optimistic, before, "MKT-1", outcome);
    expect(settled.find((t) => t.id === "MKT-1")).toMatchObject({ status: "in_progress", rank: "a1" });
    // The list gets summaries, not the detail fields.
    expect(settled.find((t) => t.id === "MKT-1")).not.toHaveProperty("version");
  });

  it("sends the status alone when the drop has no place, and the card goes where the server puts it", async () => {
    const answer = full(summary("MKT-1", "in_progress", "a7"));
    const patch = vi.fn().mockResolvedValue(answer);
    const outcome = await sendMove(patch, { status: "in_progress" }, 2);
    expect(patch).toHaveBeenCalledWith({ status: "in_progress", baseVersion: 2 });
    // It keeps its old rank until the answer says the new one.
    const optimistic = patchTask(before, "MKT-1", { status: "in_progress" });
    expect(optimistic.find((t) => t.id === "MKT-1")).toMatchObject({ status: "in_progress", rank: "a0" });
    expect(settleMove(optimistic, before, "MKT-1", outcome).find((t) => t.id === "MKT-1")).toMatchObject({ status: "in_progress", rank: "a7" });
  });

  it("leaves the base version out when it isn't known", async () => {
    const patch = vi.fn().mockResolvedValue(full(summary("MKT-2", "todo", "Zz")));
    await sendMove(patch, { rank: "Zz" }, undefined);
    expect(patch).toHaveBeenCalledWith({ rank: "Zz" });
  });

  it("refreshes the card from the 409 when someone changed the task first", async () => {
    // Dana moved MKT-1 to Done meanwhile; this person dragged it to In progress.
    const current = full(summary("MKT-1", "done", "a0"), { version: 4, title: "Renamed by Dana" });
    const patch = vi.fn().mockRejectedValue(conflict(current));
    const outcome = await sendMove(patch, { status: "in_progress", rank: "a1" }, 2);
    expect(outcome).toEqual({ kind: "conflict", current });

    const optimistic = patchTask(before, "MKT-1", { status: "in_progress", rank: "a1" });
    const settled = settleMove(optimistic, before, "MKT-1", outcome);
    expect(settled.find((t) => t.id === "MKT-1")).toMatchObject({ status: "done", rank: "a0", title: "Renamed by Dana" });
    // Done sorts after In progress: the list is in board order again.
    expect(settled.map((t) => t.id)).toEqual(["MKT-2", "MKT-3", "MKT-1"]);
    expect(conflictMessage(current)).toEqual({
      title: "Dana changed MKT-1 first",
      description: "It didn't move. The card now shows the latest version.",
    });
  });

  it("names the agent and its person when an agent changed it", () => {
    const current = full(summary("MKT-1", "in_review", "a0"), {
      updatedBy: { userId: "u_alex", name: "Alex Morgan", agent: { id: "claude-code", name: "Claude Code" } },
    });
    expect(conflictMessage(current).title).toBe("Claude Code for Alex changed MKT-1 first");
  });

  it("puts the card back when the move fails for another reason", async () => {
    const patch = vi.fn().mockRejectedValue(new ApiError("api", 403, "forbidden", "Join the Marketing team to work on its tasks."));
    const outcome = await sendMove(patch, { status: "done", rank: "a0" }, 2);
    expect(outcome.kind).toBe("failed");

    const optimistic = patchTask(before, "MKT-2", { status: "done", rank: "a0" });
    const settled = settleMove(optimistic, before, "MKT-2", outcome);
    expect(settled.find((t) => t.id === "MKT-2")).toMatchObject({ status: "todo", rank: "a1" });
  });

  it("bases the change on the newest version it has seen", () => {
    expect(baseVersionOf(2, 3)).toBe(3);
    expect(baseVersionOf(5, undefined)).toBe(5);
    expect(baseVersionOf(null, undefined)).toBeUndefined();
  });
});
