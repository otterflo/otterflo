import { describe, expect, it } from "vitest";
import type { MoveOutcome } from "../move";
import { inTurn, isMoving, withMoves } from "../moving";
import type { Task, TaskSummary } from "../types";

/* A card stands at its new place until the API has answered, whatever arrives meanwhile. */

const WS = "ws-moving";

function task(id: string, extra: Partial<TaskSummary> = {}): TaskSummary {
  return {
    id,
    title: id,
    status: "todo",
    priority: "none",
    assignee: null,
    labels: [],
    due: null,
    rank: "a0",
    teamId: "team",
    projectId: null,
    path: `/Marketing/tasks/${id}.md`,
    updatedAt: "2026-12-04T09:00:00.000Z",
    error: null,
    running: null,
    lastRun: null,
    ...extra,
  };
}

const moved = (id: string): MoveOutcome => ({ kind: "moved", task: { ...task(id), nodeId: null, description: "", version: 2, startedBy: null, createdAt: null, createdBy: null, updatedBy: null } as unknown as Task });

/** An answer that comes when the test says so. */
function later<T>() {
  let give!: (value: T) => void;
  const answer = new Promise<T>((resolve) => (give = resolve));
  return { answer, give };
}

const statusesOf = (tasks: readonly TaskSummary[]) => Object.fromEntries(tasks.map(({ id, status }) => [id, status]));

describe("a move that is on its way", () => {
  it("lies over every list that arrives until it is answered", async () => {
    const arriving = [task("MKT-1"), task("MKT-2", { rank: "a1" })];
    const { answer, give } = later<MoveOutcome>();
    const done = inTurn(WS, "MKT-1", { status: "in_progress", rank: "a5" }, () => answer);

    expect(isMoving(WS)).toBe(true);
    expect(statusesOf(withMoves(WS, arriving))).toEqual({ "MKT-1": "in_progress", "MKT-2": "todo" });
    // Another workspace may have a task of the same ID.
    expect(isMoving("ws-other")).toBe(false);
    expect(withMoves("ws-other", arriving)).toBe(arriving);

    give(moved("MKT-1"));
    expect(await done).toMatchObject({ last: true, outcome: { kind: "moved" } });
    expect(isMoving(WS)).toBe(false);
    expect(withMoves(WS, arriving)).toBe(arriving);
  });

  it("goes out after the one before it, and only the last one's answer says where the card is", async () => {
    const first = later<MoveOutcome>();
    const second = later<MoveOutcome>();
    const sent: string[] = [];
    const one = inTurn(WS, "MKT-1", { status: "in_progress", rank: "a5" }, () => (sent.push("one"), first.answer));
    const two = inTurn(WS, "MKT-1", { rank: "a7" }, () => (sent.push("two"), second.answer));
    await Promise.resolve();
    expect(sent).toEqual(["one"]);
    // The second one only changed its place: what the first one changed still counts.
    expect(withMoves(WS, [task("MKT-1")])[0]).toMatchObject({ status: "in_progress", rank: "a7" });

    first.give(moved("MKT-1"));
    expect(await one).toMatchObject({ last: false });
    expect(sent).toEqual(["one", "two"]);
    expect(isMoving(WS)).toBe(true);

    second.give(moved("MKT-1"));
    expect(await two).toMatchObject({ last: true });
    expect(isMoving(WS)).toBe(false);
  });

  it("goes out as well when the one before it failed", async () => {
    const one = inTurn(WS, "MKT-1", { status: "done" }, () => Promise.resolve({ kind: "failed", error: new Error("No connection") }));
    const two = inTurn(WS, "MKT-1", { status: "in_review" }, () => Promise.resolve(moved("MKT-1")));
    expect((await one).outcome.kind).toBe("failed");
    expect(await two).toMatchObject({ last: true, outcome: { kind: "moved" } });
    expect(isMoving(WS)).toBe(false);
  });

  it("leaves the moves of other cards alone", async () => {
    const slow = later<MoveOutcome>();
    const one = inTurn(WS, "MKT-1", { status: "done" }, () => slow.answer);
    expect(await inTurn(WS, "MKT-2", { status: "in_review" }, () => Promise.resolve(moved("MKT-2")))).toMatchObject({ last: true });
    expect(isMoving(WS)).toBe(true);
    slow.give(moved("MKT-1"));
    await one;
  });
});
