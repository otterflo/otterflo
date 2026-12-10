// Events from a remote runner (contracts/remote-runners.md, "A run on a remote runner"): its own
// types only, and nothing a runner could use to hide less of a shared chat, stand in for the MCP
// server's cards, or claim files outside its run. The run-events consumer cleans them further, as
// every runner's (run-event-data.ts). Framework-free.
import { createHash } from 'node:crypto';
import { invalid } from '../../common/lib/errors.js';
import { cleanPushed, cleanUnpushed } from './run-event-data.js';
import { MAX_EVENT_DATA_BYTES, type RunEventType } from './run-events.js';

/** What a remote runner may send. `approval.resolved`, `run.stopped` and `post.created` are the API's. */
export const REMOTE_EVENT_TYPES = [
  'run.started',
  'message.delta',
  'message.completed',
  'thought.delta',
  'plan.updated',
  'step.started',
  'step.finished',
  'approval.requested',
  'run.finished',
  'run.failed',
  'run.parked',
  // The agent got a person's message sent while it worked (contracts/agent-runs.md, "Messages while a run works").
  'message.delivered',
] as const satisfies readonly RunEventType[];
export type RemoteEventType = (typeof REMOTE_EVENT_TYPES)[number];

export const MAX_REMOTE_EVENTS = 100;

export interface RemoteEvent {
  /** The event's number in the run, from the runner: 1, 2, 3… The same number is stored once. */
  seq: number;
  type: RemoteEventType;
  data: Record<string, unknown>;
}

/** What an event is, for telling a repeat (same number, same event) from a clash (another event). */
export function eventFingerprint(event: Pick<RemoteEvent, 'type' | 'data'>): string {
  return createHash('sha256').update(`${event.type}\n${JSON.stringify(event.data)}`, 'utf8').digest('hex');
}

/** The run the events are for: a task run's folder keeps its changed files. */
export interface RemoteRun {
  kind: 'chat' | 'task';
  /** The task run's folder, such as "/Marketing/Projects/Spring launch"; null for chat runs, or when unknown. */
  folder: string | null;
  /** A run on its person's own Mac: their Claude plan, so its usage costs the workspace nothing. */
  mac?: boolean;
}

/** A Mac's usage as stored: the tokens it reports, and no money (contracts/remote-runners.md, "A person's Mac"). */
function planUsage(value: unknown): { inputTokens: number; outputTokens: number; costCents: 0 } {
  const usage = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const tokens = (field: string) => (Number.isSafeInteger(usage[field]) && (usage[field] as number) >= 0 ? (usage[field] as number) : 0);
  return { inputTokens: tokens('inputTokens'), outputTokens: tokens('outputTokens'), costCents: 0 };
}

/**
 * Checks a batch whole: 400 for a type a runner can't send, data that isn't an object, too much,
 * or numbers (`seq`) that aren't whole numbers from 1 going up.
 */
export function parseRemoteEvents(value: unknown): RemoteEvent[] {
  if (!Array.isArray(value) || !value.length) throw invalid('events must be a list of { seq, type, data }.');
  if (value.length > MAX_REMOTE_EVENTS) throw invalid(`Send at most ${MAX_REMOTE_EVENTS} events at once.`);
  let previous = 0;
  return value.map((event, index) => {
    const item = (event && typeof event === 'object' ? event : {}) as { seq?: unknown; type?: unknown; data?: unknown };
    if (!Number.isSafeInteger(item.seq) || (item.seq as number) < 1 || (item.seq as number) <= previous) {
      throw invalid(`events[${index}].seq must be a whole number above ${previous}: the event's number in the run, going up.`);
    }
    previous = item.seq as number;
    if (typeof item.type !== 'string' || !(REMOTE_EVENT_TYPES as readonly string[]).includes(item.type)) {
      throw invalid(`events[${index}].type must be one of ${REMOTE_EVENT_TYPES.join(', ')}.`);
    }
    const data = item.data ?? {};
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw invalid(`events[${index}].data must be an object.`);
    if (JSON.stringify(data).length > MAX_EVENT_DATA_BYTES) throw invalid(`events[${index}].data is larger than ${MAX_EVENT_DATA_BYTES} bytes.`);
    return { seq: previous, type: item.type as RemoteEventType, data: data as Record<string, unknown> };
  });
}

/** Whether a workspace path is the folder or inside it. */
function inside(path: string, folder: string): boolean {
  const root = folder.replace(/\/+$/, '');
  return path === root || path.startsWith(`${root}/`);
}

function keepInside(value: unknown, run: RemoteRun): string[] {
  if (run.kind !== 'task' || !run.folder || !Array.isArray(value)) return [];
  return value.filter((path): path is string => typeof path === 'string' && inside(path, run.folder!));
}

/**
 * An event's data as a remote runner may have it:
 * - `step.started` loses `input`, so the step counts as every folder its person can open;
 * - `approval.requested` is the runner's own card (`source: "worker"`);
 * - `run.finished`, `run.failed` and `run.parked` keep only changed files inside a task run's folder;
 * - on a person's Mac, their `usage` costs nothing, whatever the Mac says.
 */
export function remoteEventData(type: RemoteEventType, data: Record<string, unknown>, run: RemoteRun): Record<string, unknown> {
  switch (type) {
    case 'step.started': {
      const rest = { ...data };
      delete rest.input;
      return rest;
    }
    case 'approval.requested': {
      const approval = data.approval && typeof data.approval === 'object' ? (data.approval as Record<string, unknown>) : null;
      return approval ? { ...data, approval: { ...approval, source: 'worker' } } : data;
    }
    case 'run.finished': {
      // A moved run's report of its branches (contracts/github.md, "Moving keeps the code"): kept
      // when well formed, on a stopped run only; anything else is dropped.
      const { pushed, unpushed, ...rest } = data;
      const stopped = data.status === 'stopped';
      const kept = stopped ? { pushed: cleanPushed(pushed), unpushed: cleanUnpushed(unpushed) } : { pushed: null, unpushed: null };
      return {
        ...rest,
        changedFiles: keepInside(data.changedFiles, run),
        conflicts: keepInside(data.conflicts, run),
        ...(run.mac ? { usage: planUsage(data.usage) } : {}),
        ...(kept.pushed ? { pushed: kept.pushed } : {}),
        ...(kept.unpushed ? { unpushed: kept.unpushed } : {}),
      };
    }
    case 'run.failed':
    case 'run.parked': {
      const out = { ...data };
      if ('changedFiles' in out) out.changedFiles = keepInside(out.changedFiles, run);
      if ('conflicts' in out) out.conflicts = keepInside(out.conflicts, run);
      if (run.mac && 'usage' in out) out.usage = planUsage(out.usage);
      return out;
    }
    default:
      return data;
  }
}
