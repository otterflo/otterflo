// A design's events (contracts/design.md, "Agent activity"): agents' activity, comments and
// `design.changed`, on the Redis channel `design:<workspaceId>:<nodeId>`, served to the people who
// have the design open as server-sent events. Framework-free.

/** Replayed on connect: the last 2 minutes, at most 20 events. */
export const REPLAY_MS = 2 * 60 * 1000;
export const REPLAY_MAX = 20;
/** A heartbeat comment every 15 s keeps proxies from closing an idle stream. */
export const HEARTBEAT_MS = 15_000;

export interface Who {
  id: string;
  name: string;
}

export type ActivityStatus = 'started' | 'done' | 'failed';

/** A design tool call by an agent: `started` before its write, `done` after (with the new oids), or `failed`. */
export interface DesignActivityEvent {
  type: 'design.activity';
  designNodeId: string;
  artboard: string | null;
  oids: string[];
  tool: string;
  status: ActivityStatus;
  agent: Who;
  person: Who;
  runId: string | null;
  at: string;
  /** Set when `failed`: what went wrong, as the agent was told. */
  error?: string;
}

/** The design tools changed these files of the design. */
export interface DesignChangedEvent {
  type: 'design.changed';
  designNodeId: string;
  nodeIds: string[];
  at: string;
}

/** Any event on the channel: activity, changes, and comments (`design.comment`) published by the comments module. */
export type DesignEvent = DesignActivityEvent | DesignChangedEvent | { type: string; at?: string; [key: string]: unknown };

/** The Redis channel of a design's events. */
export function designChannel(workspaceId: string, nodeId: string): string {
  return `design:${workspaceId}:${nodeId}`;
}

/** The Redis list that keeps a design's recent events for the replay. */
export function recentKey(workspaceId: string, nodeId: string): string {
  return `otterflo:design-recent:${workspaceId}:${nodeId}`;
}

/** An event as a server-sent event: its type as the event name, and `id:` when it has one. */
export function sseFrame(event: DesignEvent): string {
  const eventId = (event as { id?: unknown }).id;
  const id = typeof eventId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(eventId) ? `id: ${eventId}\n` : '';
  const name = /^[a-z][a-z0-9._-]{0,63}$/.test(event.type) ? event.type : 'message';
  return `${id}event: ${name}\ndata: ${JSON.stringify(event)}\n\n`;
}

/** A message from the channel as an event, or null when it isn't one. */
export function parseEvent(message: string): DesignEvent | null {
  try {
    const event = JSON.parse(message) as unknown;
    if (!event || typeof event !== 'object' || Array.isArray(event) || typeof (event as { type?: unknown }).type !== 'string') return null;
    return event as DesignEvent;
  } catch {
    return null;
  }
}

/** The recent events still inside the replay window, oldest first (the list holds newest first). */
export function replayable(stored: string[], now = Date.now()): DesignEvent[] {
  const events: DesignEvent[] = [];
  for (const message of stored.slice(0, REPLAY_MAX)) {
    const event = parseEvent(message);
    const stamp = (event as { at?: unknown } | null)?.at;
    const at = typeof stamp === 'string' ? Date.parse(stamp) : NaN;
    if (event && Number.isFinite(at) && now - at <= REPLAY_MS) events.push(event);
  }
  return events.reverse();
}
