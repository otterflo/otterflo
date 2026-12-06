import { describe, expect, it } from "vitest";
import { applyRunEvent, applyRunEvents, emptyRunState, isRunActive, isTerminalStatus, withRun } from "@/features/chats/run-state";
import { applyRunEvent as applyTaskEvent, emptyRunView, furthestStatus, RUN_EVENT_TYPES, WAITING_HELPERS } from "@/features/tasks/run-events";
import { parseRunEvent, type Run, type RunEvent } from "@/features/chats/run-types";
import { DONE, HIDDEN, LEAD_RUN, NEEDS_YOU, READY, WORKING } from "../fixtures";
import { applySwarmEvent, liveRows, mergeHelperRows, parseSwarmEvent, stateCounts, type SwarmLive } from "../events";
import { helperKey } from "../types";

const event = (type: string, data: Record<string, unknown>): RunEvent => {
  const parsed = parseRunEvent(type, data);
  if (!parsed) throw new Error(`${type} didn't parse`);
  return parsed;
};

describe("a lead's events about its agents", () => {
  it("parse on the lead's own stream, with the chat's other events", () => {
    const started = event("helper.started", { seq: 4, helper: WORKING, at: "2026-12-06T10:01:00Z" });
    expect(started).toMatchObject({ type: "helper.started", seq: 4, helper: { helper: "DEV-13", state: "working" } });
    expect(started.at).toBe(Date.parse("2026-12-06T10:01:00Z"));
    expect(event("helper.ended", { seq: 9, helper: READY, result: { status: "finished", summary: "Done.", changedFiles: ["/a.md"], conflicts: [] } })).toMatchObject({
      type: "helper.ended",
      result: { status: "finished", summary: "Done.", changedFiles: ["/a.md"] },
    });
    expect(event("run.waiting_helpers", { seq: 10, helpers: ["DEV-13", "DEV-14"], until: "all", turn: 1 })).toMatchObject({ helpers: ["DEV-13", "DEV-14"], until: "all" });
    expect(event("run.woken", { seq: 12, reason: "message", helpers: [DONE], turn: 2 })).toMatchObject({ reason: "message", helpers: [{ helper: "DEV-19" }] });
  });

  it("drops what it can't read, as the stream drops any unknown event", () => {
    expect(parseRunEvent("helper.started", { seq: 4, helper: { state: "working" } })).toBeNull();
    expect(parseRunEvent("helper.updated", { seq: 4 })).toBeNull();
    expect(parseRunEvent("swarm.exploded", { seq: 4 })).toBeNull();
    expect(parseSwarmEvent("run.woken", 3, { reason: "sideways" })).toEqual({ type: "run.woken", seq: 3, reason: "helpers", helpers: [] });
  });

  it("fold into rows in start order, each as its newest event had it", () => {
    let live: SwarmLive | undefined;
    live = applySwarmEvent(live, { type: "helper.started", seq: 1, helper: WORKING, at: 100 });
    live = applySwarmEvent(live, { type: "helper.started", seq: 2, helper: NEEDS_YOU, at: 110 });
    live = applySwarmEvent(live, { type: "helper.updated", seq: 3, helper: { ...WORKING, state: "finished" }, at: 120 });
    // A row hidden from the reader has no handle to follow: the lead's list brings it.
    live = applySwarmEvent(live, { type: "helper.started", seq: 4, helper: HIDDEN, at: 130 });
    expect(liveRows(live).map((row) => [helperKey(row), row.state])).toEqual([
      ["DEV-13", "finished"],
      ["DEV-14", "needs_person"],
    ]);
    expect(live.lastSeq).toBe(4);
    expect(stateCounts(liveRows(live))).toEqual({ finished: 1, needs_person: 1 });
  });

  it("know when the lead waits, and when it is woken", () => {
    let live = applySwarmEvent(undefined, { type: "run.waiting_helpers", seq: 5, helpers: ["DEV-13"], until: "all" });
    expect(live.waiting).toEqual({ helpers: ["DEV-13"], until: "all" });
    live = applySwarmEvent(live, { type: "run.woken", seq: 6, reason: "helpers", helpers: [DONE], at: 200 });
    expect(live.waiting).toBeNull();
    expect(liveRows(live).map(helperKey)).toEqual(["DEV-19"]);
  });
});

describe("a lead's list with its events", () => {
  const live = applySwarmEvent(applySwarmEvent(undefined, { type: "helper.updated", seq: 1, helper: { ...WORKING, state: "needs_person" }, at: 2_000 }), {
    type: "helper.started",
    seq: 2,
    helper: DONE,
    at: 2_000,
  });

  it("takes an event newer than the list, and adds agents only events know so far", () => {
    const rows = mergeHelperRows([WORKING, HIDDEN], 1_000, live);
    expect(rows.map((row) => [helperKey(row), row.state])).toEqual([
      ["DEV-13", "needs_person"],
      ["hidden-9", "working"],
      ["DEV-19", "finished"],
    ]);
  });

  it("keeps the list where it is newer than the events", () => {
    const rows = mergeHelperRows([WORKING, HIDDEN], 3_000, live);
    expect(rows.map((row) => [helperKey(row), row.state])).toEqual([
      ["DEV-13", "working"],
      ["hidden-9", "working"],
      ["DEV-19", "finished"],
    ]);
    expect(mergeHelperRows([WORKING], 0, undefined)).toEqual([WORKING]);
  });
});

describe("the chat's run state", () => {
  const lead = { ...LEAD_RUN, kind: "chat", chatId: "chat-1", taskId: null, status: "running" } as unknown as Run;
  const start = applyRunEvents(emptyRunState("run-lead"), [event("run.started", { seq: 1, run: lead }), event("message.delta", { seq: 2, text: "Splitting it up." })]);

  it("keeps the lead's agents beside its blocks", () => {
    const state = applyRunEvents(start, [event("helper.started", { seq: 3, helper: WORKING }), event("helper.started", { seq: 4, helper: NEEDS_YOU })]);
    expect(liveRows(state.swarm).map(helperKey)).toEqual(["DEV-13", "DEV-14"]);
    expect(state.blocks).toHaveLength(1);
    expect(state.lastSeq).toBe(4);
  });

  it("waits for its agents without ending, then wakes and works again", () => {
    const waiting = applyRunEvents(start, [event("helper.started", { seq: 3, helper: WORKING }), event("run.waiting_helpers", { seq: 4, helpers: ["DEV-13"] })]);
    expect(waiting.status).toBe("waiting_helpers");
    expect(waiting.ended).toBe(false);
    expect(isTerminalStatus(waiting.status)).toBe(false);
    // Not at work: no clock, no Stop in the composer, and a message goes out (it wakes the lead).
    expect(isRunActive(waiting)).toBe(false);
    const woken = applyRunEvent(waiting, event("run.woken", { seq: 5, reason: "helpers", helpers: [{ ...WORKING, state: "finished" }] }));
    expect(woken.status).toBe("queued");
    expect(woken.swarm?.waiting).toBeNull();
    const working = applyRunEvent(woken, event("run.started", { seq: 6, run: lead, turn: 2 }));
    expect(working.status).toBe("running");
    expect(isRunActive(working)).toBe(true);
  });

  it("never waits once it ended", () => {
    const ended = applyRunEvents(start, [event("run.finished", { seq: 3, status: "finished", summary: null, usage: null, changedFiles: [], conflicts: [] })]);
    expect(applyRunEvent(ended, event("run.waiting_helpers", { seq: 4, helpers: [] })).status).toBe("finished");
  });

  it("reads a waiting lead from the API as still going", () => {
    const loaded = withRun(emptyRunState("run-lead"), { ...lead, status: "waiting_helpers" } as Run);
    expect(loaded.status).toBe("waiting_helpers");
    expect(loaded.ended).toBe(false);
  });
});

describe("a task lead's run card", () => {
  it("listens for its lead waiting and waking", () => {
    expect(RUN_EVENT_TYPES).toEqual(expect.arrayContaining(["run.waiting_helpers", "run.woken"]));
  });

  it("waits for its agents without ending, then works again once woken", () => {
    const working = applyTaskEvent(emptyRunView, "step.started", { seq: 1, stepId: "s1", tool: { name: "edit", server: "acp" }, title: "Edit" });
    const waiting = applyTaskEvent(working, "run.waiting_helpers", { seq: 2, helpers: ["DEV-13"], until: "all", turn: 1 });
    expect(waiting.status).toBe(WAITING_HELPERS);
    expect(waiting.ended).toBe(false);
    const woken = applyTaskEvent(waiting, "run.woken", { seq: 3, reason: "helpers", helpers: [], turn: 2 });
    expect(woken.status).toBe("queued");
    expect(applyTaskEvent(woken, "run.started", { seq: 4 }).status).toBe("running");
    const done = applyTaskEvent(working, "run.finished", { seq: 2, status: "finished", changedFiles: [], conflicts: [] });
    expect(applyTaskEvent(done, "run.waiting_helpers", { seq: 3, helpers: [] }).status).toBe("finished");
  });

  it("takes the stored status of a waiting lead as still going, until its events move on", () => {
    expect(furthestStatus(null, WAITING_HELPERS)).toBe(WAITING_HELPERS);
    expect(furthestStatus("running", WAITING_HELPERS)).toBe("running");
    expect(furthestStatus(WAITING_HELPERS, "finished")).toBe("finished");
  });
});
