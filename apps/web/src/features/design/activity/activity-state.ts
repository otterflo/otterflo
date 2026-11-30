/*
 * What agents are doing in a design, from its activity stream (contracts/design.md, "Agent
 * activity"; W106): which run is designing, the artboard and layers it is setting, and when it
 * last did something. The banner shows while the run is running and its last event is under 30 s
 * old.
 */

export interface ActivityAgent {
  id: string;
  name: string;
}

export interface DesignActivityEvent {
  type: "design.activity";
  designNodeId: string;
  artboard: string | null;
  oids: string[];
  tool: string;
  status: "started" | "done" | "failed";
  agent: ActivityAgent;
  person: { id: string; name: string };
  /** Null when the agent works through MCP outside a run (with a workspace API key). */
  runId: string | null;
  at: string;
}

export interface DesignChangedEvent {
  type: "design.changed";
  nodeIds: string[];
}

export interface DesignCommentEvent {
  type: "design.comment";
  commentId: string;
  threadId: string;
  action: string;
}

export type DesignEvent = DesignActivityEvent | DesignChangedEvent | DesignCommentEvent;

/** One run's work in the design (or one agent's, for calls made outside a run). */
export interface RunActivity {
  /** What the state is keyed by: the run, else the agent and person. */
  key: string;
  runId: string | null;
  agent: ActivityAgent;
  person: { id: string; name: string };
  /** When its last event happened (ms). */
  lastAt: number;
  /** What it is setting now: from a `started` until its `done` or `failed`. */
  current: { artboard: string | null; oids: string[]; tool: string } | null;
  /** What it set last, kept after `done` so the canvas can point at it until the next call. */
  last: { artboard: string | null; oids: string[]; tool: string } | null;
  /** Artboards it touched, in order. */
  artboards: string[];
}

export type ActivityState = ReadonlyMap<string, RunActivity>;

export const ACTIVE_FOR_MS = 30_000;

/** Reads one line of the stream; null for anything that isn't a design event. */
export function parseDesignEvent(data: string): DesignEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const event = value as Record<string, unknown>;
  if (event.type === "design.activity") {
    const agent = event.agent as ActivityAgent | undefined;
    if (!agent || typeof agent.name !== "string") return null;
    if (event.status !== "started" && event.status !== "done" && event.status !== "failed") return null;
    return {
      type: "design.activity",
      designNodeId: String(event.designNodeId ?? ""),
      artboard: typeof event.artboard === "string" ? event.artboard : null,
      oids: Array.isArray(event.oids) ? event.oids.filter((oid): oid is string => typeof oid === "string") : [],
      tool: typeof event.tool === "string" ? event.tool : "",
      status: event.status,
      agent: { id: String(agent.id ?? ""), name: agent.name },
      person: (event.person as { id: string; name: string } | undefined) ?? { id: "", name: "" },
      runId: typeof event.runId === "string" ? event.runId : null,
      at: typeof event.at === "string" ? event.at : new Date().toISOString(),
    };
  }
  if (event.type === "design.changed") {
    return { type: "design.changed", nodeIds: Array.isArray(event.nodeIds) ? event.nodeIds.filter((id): id is string => typeof id === "string") : [] };
  }
  if (event.type === "design.comment") {
    return {
      type: "design.comment",
      commentId: String(event.commentId ?? ""),
      threadId: String(event.threadId ?? ""),
      action: String(event.action ?? ""),
    };
  }
  return null;
}

/** Calls outside a run are told apart by agent and person. */
export function activityKey(event: Pick<DesignActivityEvent, "runId" | "agent" | "person">): string {
  return event.runId ?? `agent:${event.agent.id}:${event.person.id}`;
}

export function reduceActivity(state: ActivityState, event: DesignActivityEvent): ActivityState {
  const at = Date.parse(event.at);
  const key = activityKey(event);
  const previous = state.get(key);
  // The replay on connect can repeat what this tab saw; older events don't move it back.
  if (previous && Number.isFinite(at) && at < previous.lastAt) return state;
  const work = { artboard: event.artboard, oids: event.oids, tool: event.tool };
  const artboards = previous?.artboards ?? [];
  const next: RunActivity = {
    key,
    runId: event.runId,
    agent: event.agent,
    person: event.person,
    lastAt: Number.isFinite(at) ? at : Date.now(),
    current: event.status === "started" ? work : null,
    last: event.status === "started" ? (previous?.last ?? null) : work,
    artboards: event.artboard && !artboards.includes(event.artboard) ? [...artboards, event.artboard] : artboards,
  };
  const map = new Map(state);
  map.set(key, next);
  return map;
}

/** The runs that did something in the last 30 s, newest first. */
export function recentRuns(state: ActivityState, now: number): RunActivity[] {
  return [...state.values()].filter((run) => now - run.lastAt < ACTIVE_FOR_MS).sort((a, b) => b.lastAt - a.lastAt);
}

/** The layers an agent is setting now (or just set), by artboard, for the Layers chip and the canvas outline. */
export function agentTargets(runs: readonly RunActivity[]): Array<{ run: RunActivity; artboard: string | null; oids: string[] }> {
  return runs.flatMap((run) => {
    const work = run.current ?? run.last;
    return work ? [{ run, artboard: work.artboard, oids: work.oids }] : [];
  });
}

/** The banner's words: "Claude Code is designing". */
export function bannerText(runs: readonly RunActivity[]): string | null {
  const names = [...new Set(runs.map((run) => run.agent.name))];
  if (names.length === 0) return null;
  if (names.length === 1) return `${names[0]} is designing`;
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} are designing`;
}
