import { describe, expect, it } from "vitest";
import type { Task, TaskSummary, UpdateTaskInput } from "../types";
import { joinSaves, newest, wholeTask, withDetails, withWaiting } from "../task-saves";

/* What someone picks on a task's page counts at once and is never lost, however fast they are. */

const TASK = {
  id: "MKT-12",
  title: "Write the launch FAQ",
  status: "todo",
  priority: "none",
  assignee: { type: "user", id: "u-alex", name: "Alex Morgan" },
  reviewer: null,
  labels: [],
  due: null,
  updatedAt: "2026-12-27T09:00:00.000Z",
  running: null,
  lastRun: null,
} as unknown as TaskSummary;

/** A server whose answers the test gives, one at a time. */
function server() {
  const sent: UpdateTaskInput[] = [];
  const answers: Array<(saved: boolean) => void> = [];
  const shown: Array<UpdateTaskInput | null> = [];
  const saves = joinSaves(
    (input) => {
      sent.push(input);
      return new Promise((resolve) => answers.push(resolve));
    },
    (waiting) => shown.push(waiting),
  );
  const answer = async (saved: boolean) => {
    answers.shift()!(saved);
    await new Promise((resolve) => setTimeout(resolve));
  };
  return { sent, shown, saves, answer };
}

describe("several picks in a row", () => {
  it("sends the first at once, and all that is picked meanwhile together after it", async () => {
    const { sent, saves, answer } = server();
    const told = [saves.save({ status: "in_progress" }), saves.save({ due: "2026-12-30" }), saves.save({ priority: "high" }), saves.save({ due: "2027-01-04" })];
    expect(sent).toEqual([{ status: "in_progress" }]);
    await answer(true);
    expect(sent).toEqual([{ status: "in_progress" }, { due: "2027-01-04", priority: "high" }]);
    await answer(true);
    expect(await Promise.all(told)).toEqual([true, true, true, true]);
    expect(saves.waiting()).toBeNull();
  });

  it("shows what is picked until its answer is in, and nothing longer", async () => {
    const { shown, saves, answer } = server();
    void saves.save({ status: "done" });
    void saves.save({ due: "2026-12-30" });
    expect(shown.at(-1)).toEqual({ status: "done", due: "2026-12-30" });
    await answer(true);
    expect(shown.at(-1)).toEqual({ due: "2026-12-30" });
    await answer(false);
    expect(shown.at(-1)).toBeNull();
  });

  it("tells each pick how its own save went, and one that failed stops no other", async () => {
    const { sent, saves, answer } = server();
    const first = saves.save({ status: "done" });
    const second = saves.save({ due: "2026-12-30" });
    await answer(false);
    expect(await first).toBe(false);
    expect(sent).toHaveLength(2);
    await answer(true);
    expect(await second).toBe(true);
  });
});

describe("a task as it will be", () => {
  const names: Record<string, TaskSummary["assignee"]> = { "user:u-sam": { type: "user", id: "u-sam", name: "Sam Taylor" } };
  const whoIs = (ref: string) => names[ref] ?? null;

  it("has what was picked, a person by name", () => {
    const shown = withWaiting(TASK, { status: "in_review", reviewer: "user:u-sam", due: "2026-12-30", baseVersion: 4, rank: "a1" }, whoIs);
    expect(shown).toEqual({ ...TASK, status: "in_review", reviewer: names["user:u-sam"], due: "2026-12-30" });
  });

  it("has nobody when nobody was picked, and keeps who it has when nobody knows the one picked", () => {
    expect(withWaiting(TASK, { assignee: null }, whoIs).assignee).toBeNull();
    expect(withWaiting(TASK, { assignee: "user:u-gone" }, whoIs).assignee).toEqual(TASK.assignee);
  });

  it("is the task itself with nothing waiting", () => {
    expect(withWaiting(TASK, null, whoIs)).toBe(TASK);
  });
});

describe("a list and an answer about the same task", () => {
  const later = { ...TASK, status: "done", updatedAt: "2026-12-27T09:05:00.000Z" } as Task;

  it("goes by the newer of the two", () => {
    expect(newest(TASK, later).status).toBe("done");
    expect(newest(later, TASK).status).toBe("done");
    expect(newest(TASK, null)).toBe(TASK);
  });

  it("takes how its agent is from the task's own answer, which is asked for while one works", () => {
    const running = { runId: "r-1", agentName: "Otterflo", startedFor: "Alex Morgan", startedAt: "2026-12-27T09:04:00.000Z" };
    const own = { ...TASK, updatedAt: "2026-12-26T09:00:00.000Z", title: "An older title", running, startedBy: { type: "user", id: "u-alex", name: "Alex Morgan" } } as unknown as Task;
    expect(withDetails(TASK, own)).toMatchObject({ title: TASK.title, running, startedBy: { name: "Alex Morgan" } });
    expect(withDetails(TASK, undefined)).toBe(TASK);
  });

  it("keeps who made it and its text when the row is laid over it", () => {
    const own = { ...TASK, nodeId: "node-12", description: "Six questions.", version: 4, createdAt: "2026-12-20T09:00:00.000Z", createdBy: { userId: "u-sam", name: "Sam Taylor", agent: null }, updatedBy: null, startedBy: null } as unknown as Task;
    expect(wholeTask(own, { ...TASK, status: "done", nodeId: null, createdBy: undefined })).toMatchObject({ status: "done", nodeId: "node-12", description: "Six questions.", createdBy: { name: "Sam Taylor" } });
  });
});
