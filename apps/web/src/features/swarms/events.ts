import { parseHelperRow, parseHelperRows } from "./parse";
import { helperKey, isHiddenHelper, type HelperRow, type HelperState } from "./types";

/*
 * A lead's own events about the agents it started (contracts/agent-swarms.md, "Events"): the chat
 * reads them on the lead's stream with its other events (features/chats/run-types.ts), and folds
 * them into `RunState.swarm` here, so the agents card and the session panel's tree stay live on
 * one stream. Plain data, rebuilt on each event.
 */

export interface HelperEndResult {
  status: "finished" | "failed" | "stopped";
  /** Null when its run hides it from this reader. */
  summary: string | null;
  changedFiles: string[];
}

export type SwarmRunEvent =
  | { type: "helper.started" | "helper.updated"; seq: number; helper: HelperRow }
  | { type: "helper.ended"; seq: number; helper: HelperRow; result: HelperEndResult | null }
  /** The lead's turn ended while its agents work: it holds nothing until they finish or a message comes. */
  | { type: "run.waiting_helpers"; seq: number; helpers: string[]; until: string | null }
  /** The lead was woken: with its agents' results, a person's message, or after waiting too long. */
  | { type: "run.woken"; seq: number; reason: "helpers" | "message" | "timeout"; helpers: HelperRow[] };

export type SwarmRunEventType = SwarmRunEvent["type"];

export const SWARM_EVENT_TYPES: readonly SwarmRunEventType[] = ["helper.started", "helper.updated", "helper.ended", "run.waiting_helpers", "run.woken"];

type Data = Record<string, unknown>;

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item !== "") : []);

function endResult(value: unknown): HelperEndResult | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Data;
  const status = data.status === "failed" || data.status === "stopped" ? data.status : data.status === "finished" ? "finished" : null;
  if (!status) return null;
  return { status, summary: typeof data.summary === "string" ? data.summary : null, changedFiles: strings(data.changedFiles) };
}

/** One of the events above, or null for any other name, or data that isn't what the contract says. */
export function parseSwarmEvent(type: string, seq: number, data: Data): SwarmRunEvent | null {
  switch (type) {
    case "helper.started":
    case "helper.updated": {
      const helper = parseHelperRow(data.helper, 0);
      return helper ? { type, seq, helper } : null;
    }
    case "helper.ended": {
      const helper = parseHelperRow(data.helper, 0);
      return helper ? { type, seq, helper, result: endResult(data.result) } : null;
    }
    case "run.waiting_helpers": {
      // `helpers` names the agents it waits for, by handle; older drafts sent them whole.
      const helpers = Array.isArray(data.helpers)
        ? data.helpers.flatMap((item) => (typeof item === "string" ? [item] : item && typeof item === "object" && typeof (item as Data).helper === "string" ? [(item as Data).helper as string] : []))
        : [];
      return { type, seq, helpers, until: typeof data.until === "string" ? data.until : null };
    }
    case "run.woken": {
      const reason = data.reason === "message" || data.reason === "timeout" ? data.reason : "helpers";
      return { type, seq, reason, helpers: parseHelperRows(data.helpers) };
    }
    default:
      return null;
  }
}

export function isSwarmEvent(event: { type: string }): event is SwarmRunEvent {
  return (SWARM_EVENT_TYPES as readonly string[]).includes(event.type);
}

/** What a lead's events said about its agents. */
export interface SwarmLive {
  /** Each agent as its newest event had it, by handle, with when that event came (ms; 0 when unknown). */
  rows: Readonly<Record<string, { row: HelperRow; at: number }>>;
  /** Handles in the order they started. */
  order: readonly string[];
  /** Set while the lead's turn has ended and it waits for its agents. */
  waiting: { helpers: readonly string[]; until: string | null } | null;
  /** The newest of these events: screens read the lead's list again when it moves. */
  lastSeq: number;
  /** When its first agent started (ms), from its first `helper.started`; null until one says. */
  startedAt?: number | null;
}

export const EMPTY_SWARM_LIVE: SwarmLive = { rows: {}, order: [], waiting: null, lastSeq: 0, startedAt: null };

function withRow(live: SwarmLive, row: HelperRow, at: number): SwarmLive {
  // A row hidden from this reader has no handle to follow it by; the lead's list brings it.
  if (isHiddenHelper(row)) return live;
  const key = helperKey(row);
  return {
    ...live,
    rows: { ...live.rows, [key]: { row, at } },
    order: live.order.includes(key) ? live.order : [...live.order, key],
  };
}

/** The live state after one event. `at`: when it happened (ms), as the stream dated it. */
export function applySwarmEvent(live: SwarmLive | undefined, event: SwarmRunEvent & { at?: number }): SwarmLive {
  const current = live ?? EMPTY_SWARM_LIVE;
  const at = event.at ?? 0;
  const next: SwarmLive = { ...current, lastSeq: Math.max(current.lastSeq, event.seq) };
  if (event.type === "helper.started" && at > 0 && !current.startedAt) next.startedAt = at;
  switch (event.type) {
    case "helper.started":
    case "helper.updated":
    case "helper.ended":
      return withRow(next, event.helper, at);
    case "run.waiting_helpers":
      return { ...next, waiting: { helpers: event.helpers, until: event.until } };
    case "run.woken":
      return event.helpers.reduce<SwarmLive>((state, row) => withRow(state, row, at), { ...next, waiting: null });
  }
}

/** The agents its events named, in start order. */
export function liveRows(live: SwarmLive | null | undefined): HelperRow[] {
  if (!live) return [];
  return live.order.flatMap((key) => (live.rows[key] ? [live.rows[key]!.row] : []));
}

/**
 * A lead's agents: its list as the API last answered (`listed`, read at `listedAt` ms), with any
 * agent an event changed since then as the event had it, and agents only events know so far at
 * the end. The list brings the rows hidden from the reader; events never do.
 */
export function mergeHelperRows(listed: readonly HelperRow[], listedAt: number, live: SwarmLive | null | undefined): HelperRow[] {
  if (!live || live.order.length === 0) return [...listed];
  const keys = new Set(listed.map(helperKey));
  const merged = listed.map((row) => {
    const event = isHiddenHelper(row) ? undefined : live.rows[helperKey(row)];
    return event && event.at > listedAt ? event.row : row;
  });
  for (const key of live.order) {
    if (!keys.has(key) && live.rows[key]) merged.push(live.rows[key]!.row);
  }
  return merged;
}

/** Each state's count, for the tree's dots and the In flight page. */
export function stateCounts(rows: readonly HelperRow[]): Partial<Record<HelperState, number>> {
  const counts: Partial<Record<HelperState, number>> = {};
  for (const row of rows) {
    if (!row.state) continue;
    counts[row.state] = (counts[row.state] ?? 0) + 1;
  }
  return counts;
}
