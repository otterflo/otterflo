import { describe, expect, it } from "vitest";
import { livePlace, placeAfterEvent, reroutedFromEvent, waitingFromEvent, withPlaceKept } from "../place-events";
import type { RunLocationFields } from "../types";

const MAC = { where: "mac:3f0c8a52-6d1e-4a8e-9a3c-2a9e7f1b0c11", name: "Sam's MacBook Pro" };
const SERVER = { where: "server:4a1d9b63-7e2f-4b9f-8b4d-3b0f8a2c1d22", name: "sam-server" };
const NOW = () => new Date("2026-11-28T10:00:00.000Z");

const REROUTED = {
  from: MAC,
  to: { ...SERVER, kind: "server", billing: { model: "plan", compute: "own" } },
  reason: "asleep",
  billingChanged: false,
  allowedBy: null,
  at: "2026-11-28T09:59:30.000Z",
};

describe("a run's place from its events", () => {
  it("reads run.waiting, with when it started waiting", () => {
    const offer = { where: "cloud", name: "Otterflo cloud", billing: { model: "keys", compute: "otterflo" }, costs: true };
    expect(waitingFromEvent({ for: MAC, since: "2026-11-28T09:58:00.000Z", reason: "asleep", offers: [offer, { name: "half" }] })).toEqual({
      for: MAC,
      since: "2026-11-28T09:58:00.000Z",
      reason: "asleep",
      offers: [offer],
    });
    // An older server's event has no `since`: it started waiting about now.
    expect(waitingFromEvent({ for: MAC, reason: "offline" }, NOW)?.since).toBe("2026-11-28T10:00:00.000Z");
    expect(waitingFromEvent({ for: MAC, reason: "napping" })).toBeNull();
    expect(waitingFromEvent({ reason: "asleep" })).toBeNull();
  });

  it("reads run.rerouted as the new location and why, and nothing without the whole location", () => {
    expect(reroutedFromEvent(REROUTED)).toEqual({
      location: { ...SERVER, kind: "server", billing: { model: "plan", compute: "own" } },
      fallback: { from: MAC, reason: "asleep", billingChanged: false, allowedBy: null, at: "2026-11-28T09:59:30.000Z" },
    });
    expect(reroutedFromEvent({ ...REROUTED, to: SERVER })).toBeNull();
    expect(reroutedFromEvent({ ...REROUTED, reason: "bored" })).toBeNull();
  });

  it("changes the fields: waiting, then placed again elsewhere", () => {
    const waiting = placeAfterEvent({ location: null, fallback: null, waiting: null }, "run.waiting", { for: MAC, reason: "asleep", offers: [] });
    expect(waiting.waiting?.for).toEqual(MAC);
    const rerouted = placeAfterEvent(waiting, "run.rerouted", REROUTED);
    expect(rerouted).toMatchObject({ waiting: null, location: { name: "sam-server" }, fallback: { reason: "asleep" } });
    expect(placeAfterEvent(rerouted, "run.rerouted", { nonsense: true })).toBe(rerouted);
    expect(placeAfterEvent(rerouted, "message.delta", { text: "Hi" })).toBe(rerouted);
  });

  it("keeps the place through run.started, whose Run leaves it out", () => {
    const before: RunLocationFields = { location: { ...SERVER, kind: "server", billing: { model: "plan", compute: "own" } }, fallback: reroutedFromEvent(REROUTED)!.fallback, waiting: null };
    const started = withPlaceKept(before, { id: "run-1" } as { id: string } & RunLocationFields);
    expect(started).toMatchObject({ id: "run-1", location: { name: "sam-server" }, fallback: { from: MAC }, waiting: null });
    const own = { id: "run-1", location: null };
    expect(withPlaceKept(before, own)).toBe(own);
  });

  it("lays what the events said over the run's own fields", () => {
    const run: RunLocationFields = { location: { ...MAC, kind: "mac", billing: { model: "plan", compute: "own" } }, fallback: null, waiting: { for: MAC, since: "2026-11-28T09:58:00.000Z", reason: "asleep", offers: [] } };
    expect(livePlace(run, null)).toBe(run);
    expect(livePlace(run, { waiting: null })).toMatchObject({ location: { name: "Sam's MacBook Pro" }, waiting: null });
    expect(livePlace(run, placeAfterEvent({}, "run.rerouted", REROUTED))).toMatchObject({ location: { name: "sam-server" }, waiting: null, fallback: { reason: "asleep" } });
  });
});
