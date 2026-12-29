import { describe, expect, it } from "vitest";
import type { RunningRow } from "@/features/runs/running";
import { fixWords } from "../change-acts";
import { runsOn, runToShow, workWords } from "../working-on";

const run = (over: Partial<RunningRow> = {}): RunningRow => ({
  id: "run-1",
  kind: "chat",
  title: "Slow customer list",
  taskKey: null,
  target: { chatId: "chat-1" },
  status: "running",
  waiting: null,
  step: null,
  stepParts: null,
  place: null as unknown as RunningRow["place"],
  startedAt: "2026-12-27T08:00:00Z",
  costUsd: null,
  agentName: "Otterflo",
  startedBy: { userId: "u_sam", name: "Sam Taylor" },
  canStop: true,
  stopping: false,
  agents: null,
  ...over,
});
const FROM_CHAT = { chatId: "chat-1", taskId: null };

describe("who works on a change", () => {
  it("is whoever works in the chat or on the task it came from", () => {
    const other = run({ id: "run-2", target: { chatId: "chat-2" } });
    const task = run({ id: "run-3", target: { taskId: "ACME-142" } });
    const rows = [other, run(), task];
    expect(runsOn(rows, FROM_CHAT).map((row) => row.id)).toEqual(["run-1"]);
    expect(runsOn(rows, { chatId: null, taskId: "ACME-142" }).map((row) => row.id)).toEqual(["run-3"]);
  });

  it("is nobody for a change that came from nowhere, or from a chat the reader can't open", () => {
    // Runs without a chat and changes without one have the same nothing in common.
    const routine = run({ target: { routineId: "routine-1" } });
    expect(runsOn([routine], null)).toEqual([]);
    expect(runsOn([routine], { chatId: null, taskId: null })).toEqual([]);
    expect(runToShow([routine], { chatId: null, taskId: null })).toBeNull();
  });

  it("names the one that asks the reader first, and one that hasn't started last", () => {
    const queued = run({ id: "queued", status: "queued", waiting: { kind: "place", label: "Waiting for Alex's Mac" } });
    const working = run({ id: "working" });
    const asks = run({ id: "asks", status: "waiting_approval", waiting: { kind: "approval", label: "Push 2 commits" } });
    expect(runToShow([queued, working, asks], FROM_CHAT)?.id).toBe("asks");
    expect(runToShow([queued, working], FROM_CHAT)?.id).toBe("working");
    expect(runToShow([queued], FROM_CHAT)?.id).toBe("queued");
  });
});

describe("what the page says about it", () => {
  it("still works, asks the reader, or waits for somebody else", () => {
    expect(workWords(run(), "u_alex")).toEqual({ state: "working", text: "Otterflo is still working on this" });
    expect(workWords(run({ status: "waiting_approval", waiting: { kind: "approval", label: "Push 2 commits" } }), "u_sam")).toEqual({ state: "asks", text: "Push 2 commits" });
    // Its question goes to the person it works for: nobody else sees "Waiting for you".
    expect(workWords(run({ status: "waiting_approval" }), "u_alex")).toEqual({ state: "waits", text: "Otterflo waits for Sam" });
    expect(workWords(run({ status: "waiting_approval" }), "u_sam")).toEqual({ state: "waits", text: "Otterflo waits for an answer" });
  });

  it("isn't at work before it starts, nor while all it waits for has ended", () => {
    expect(workWords(run({ status: "queued" }), "u_sam")).toEqual({ state: "waits", text: "Otterflo hasn't started on this yet" });
    expect(workWords(run({ status: "queued", waiting: { kind: "place", label: "Waiting for Alex's Mac" } }), "u_sam")).toEqual({ state: "waits", text: "Waiting for Alex's Mac" });
    expect(workWords(run({ status: "waiting_helpers", agents: { going: 2, total: 3 } }), "u_sam")).toMatchObject({ state: "working", text: expect.stringMatching(/^Waiting for 2 of 3 /) });
    expect(workWords(run({ status: "waiting_helpers", agents: { going: 0, total: 3 } }), "u_sam").state).toBe("waits");
  });
});

describe("who fixes it", () => {
  it("says so in the answer's own terms", () => {
    expect(fixWords({ delivered: "new_run", taskId: "ACME-142" })).toBe("Otterflo goes on with ACME-142");
    expect(fixWords({ delivered: "new_run" })).toBe("Otterflo started on it");
    expect(fixWords({ delivered: "new_run" }, "Claude Code")).toBe("Claude Code started on it");
    // An agent at work has it as a message, whatever it works on.
    expect(fixWords({ delivered: "message", taskId: "ACME-142" })).toBe("Otterflo has your message");
  });
});
