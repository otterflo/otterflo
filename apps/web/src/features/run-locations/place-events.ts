/*
 * A run's place as its events change it (contracts/run-locations.md, "Fields and events"), for
 * the task's and the chat's run cards: `run.waiting` when it starts waiting for an away place,
 * `run.rerouted` when it was placed again before it started, and `run.started`, whose Run may
 * leave the place fields out. Plain functions, tested on their own (__tests__/place-events.test.ts).
 */
import type { FallbackReason, PlaceBilling, PlaceKind, PlaceOffer, PlaceRef, RunLocationFields } from "./types";

type Data = Record<string, unknown>;
type Waiting = NonNullable<RunLocationFields["waiting"]>;
type Location = NonNullable<RunLocationFields["location"]>;
type Fallback = NonNullable<RunLocationFields["fallback"]>;

const KINDS: readonly PlaceKind[] = ["mac", "server", "runner", "cloud", "machine"];
const REASONS: readonly FallbackReason[] = ["asleep", "offline", "not_taken", "signed_out", "moved"];

const record = (value: unknown): Data | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Data) : null);
const text = (value: unknown): string | null => (typeof value === "string" && value.length > 0 ? value : null);

function ref(value: unknown): PlaceRef | null {
  const data = record(value);
  const where = text(data?.where);
  const name = text(data?.name);
  return where && name ? { where, name } : null;
}

function billing(value: unknown): PlaceBilling | null {
  const data = record(value);
  const model = data?.model === "plan" || data?.model === "keys" ? data.model : null;
  const compute = data?.compute === "own" || data?.compute === "otterflo" ? data.compute : null;
  return model && compute ? { model, compute } : null;
}

const reasonOf = (value: unknown): FallbackReason | null => (REASONS.includes(value as FallbackReason) ? (value as FallbackReason) : null);

function offers(value: unknown): PlaceOffer[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const place = ref(item);
    const paid = billing(record(item)?.billing);
    return place && paid ? [{ ...place, billing: paid, costs: record(item)?.costs === true }] : [];
  });
}

/** `run.waiting`'s data as the run's `waiting`, or null when it isn't what the contract says. */
export function waitingFromEvent(data: unknown, now: () => Date = () => new Date()): Waiting | null {
  const event = record(data);
  const waitsFor = ref(event?.for);
  const reason = reasonOf(event?.reason);
  if (!waitsFor || !reason) return null;
  return { for: waitsFor, since: text(event?.since) ?? now().toISOString(), reason, offers: offers(event?.offers) };
}

/**
 * `run.rerouted`'s data as the run's new `location` and `fallback`, or null when it isn't what
 * the contract says. `to` is the whole location (kind and billing); without them, the card waits
 * for the run itself.
 */
export function reroutedFromEvent(data: unknown, now: () => Date = () => new Date()): { location: Location; fallback: Fallback } | null {
  const event = record(data);
  const from = ref(event?.from);
  const to = ref(event?.to);
  const kind = record(event?.to)?.kind;
  const paid = billing(record(event?.to)?.billing);
  const reason = reasonOf(event?.reason);
  if (!from || !to || !KINDS.includes(kind as PlaceKind) || !paid || !reason) return null;
  const allowedBy = event?.allowedBy === "setting" || event?.allowedBy === "person" ? event.allowedBy : null;
  return {
    location: { ...to, kind: kind as PlaceKind, billing: paid },
    fallback: { from, reason, billingChanged: event?.billingChanged === true, allowedBy, at: text(event?.at) ?? now().toISOString() },
  };
}

/** A run's place fields after one of these events; `current` as it was for any other. */
export function placeAfterEvent(current: RunLocationFields, type: string, data: unknown): RunLocationFields {
  if (type === "run.waiting") {
    const waiting = waitingFromEvent(data);
    return waiting ? { ...current, waiting } : current;
  }
  if (type === "run.rerouted") {
    const rerouted = reroutedFromEvent(data);
    return rerouted ? { ...current, ...rerouted, waiting: null } : current;
  }
  return current;
}

/**
 * The Run `run.started` carries, with the place it had: that Run leaves the place fields out, and
 * a run that started waits for nothing.
 */
export function withPlaceKept<T extends RunLocationFields>(previous: RunLocationFields | null | undefined, run: T): T {
  if (run.location !== undefined || !previous) return run;
  return { ...run, location: previous.location ?? null, fallback: previous.fallback ?? null, movedFrom: previous.movedFrom ?? null, waiting: null };
}

/** A run's place fields with what its events said since it loaded (`live`) over them. */
export function livePlace(run: RunLocationFields, live: RunLocationFields | null | undefined): RunLocationFields {
  if (!live) return run;
  return {
    location: live.location !== undefined ? live.location : run.location,
    fallback: live.fallback !== undefined ? live.fallback : run.fallback,
    movedFrom: live.movedFrom !== undefined ? live.movedFrom : run.movedFrom,
    waiting: live.waiting !== undefined ? live.waiting : run.waiting,
  };
}
