import { describe, expect, it } from "vitest";
import { livePlace } from "@/features/run-locations/place-events";
import { applyRunEvent, emptyRunView, RUN_EVENT_TYPES, type RunView } from "../run-events";

/*
 * A task's run card as its place changes (contracts/run-locations.md, "Fields and events"): the
 * card's events redraw the note when `run.waiting` and `run.rerouted` arrive, over the Run the
 * activity loaded.
 */

const MAC = { where: "mac:3f0c8a52-6d1e-4a8e-9a3c-2a9e7f1b0c11", name: "Sam's MacBook Pro" };
const SERVER = { where: "server:4a1d9b63-7e2f-4b9f-8b4d-3b0f8a2c1d22", name: "sam-server" };
const OWN = { model: "plan", compute: "own" } as const;

function play(events: Array<[string, Record<string, unknown>]>, from: RunView = emptyRunView): RunView {
  return events.reduce((view, [type, data]) => applyRunEvent(view, type, data), from);
}

describe("a task run's place, live", () => {
  it("listens for both events", () => {
    expect(RUN_EVENT_TYPES).toContain("run.waiting");
    expect(RUN_EVENT_TYPES).toContain("run.rerouted");
  });

  it("waits, is placed again, and waits for nothing once it starts", () => {
    const loaded = { location: { ...MAC, kind: "mac" as const, billing: OWN }, fallback: null, movedFrom: null, waiting: null };
    const waiting = play([["run.waiting", { seq: 1, for: MAC, since: "2026-11-28T09:58:05.000Z", reason: "asleep", offers: [] }]]);
    expect(livePlace(loaded, waiting.place).waiting).toMatchObject({ for: MAC, reason: "asleep" });

    const rerouted = play(
      [["run.rerouted", { seq: 2, from: MAC, to: { ...SERVER, kind: "server", billing: OWN }, reason: "asleep", billingChanged: false, allowedBy: null, at: "2026-11-28T09:59:30.000Z" }]],
      waiting,
    );
    expect(livePlace(loaded, rerouted.place)).toMatchObject({ waiting: null, location: { name: "sam-server" }, fallback: { from: MAC, reason: "asleep" } });

    // The activity loaded it waiting; run.started says it waits no more.
    const started = play([["run.started", { seq: 1, run: { id: "run-1" } }]]);
    expect(livePlace({ ...loaded, waiting: { for: MAC, since: "2026-11-28T09:58:05.000Z", reason: "asleep", offers: [] } }, started.place).waiting).toBeNull();
  });

  it("changes nothing for an event it can't read, or one it saw already", () => {
    const view = play([["run.waiting", { seq: 3, for: MAC, reason: "asleep", offers: [] }]]);
    expect(play([["run.waiting", { seq: 2, for: SERVER, reason: "offline", offers: [] }]], view)).toBe(view);
    expect(play([["run.rerouted", { seq: 4, from: MAC, to: SERVER, reason: "asleep" }]], view).place).toEqual(view.place);
  });
});
