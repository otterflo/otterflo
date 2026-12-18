// The runner protocol (contracts/agent-runs.md, "Runner protocol" and "Events"). Framework-free.
import { isUuid } from '../../common/lib/ids.js';

/** API → runner (consumer group `runner`): `runId`. */
export const RUNS_STREAM = 'otterflo:runs';
/**
 * API → runner: `runId`, `type` (`resume`, `stop`, `hold`, `release`, `yield`, `steer`, `message`
 * or `drop_message`), and for `resume` `approvalId`, `decision`, `message`, `by`; for `message`
 * `messageId`, `text`, `name`, `delivery`; for `drop_message` `messageId`.
 */
export const RUN_CONTROL_STREAM = 'otterflo:run-control';
/** Runner → API (consumer group `api`): `runId`, `type`, `data` (JSON). The API appends its own events here too. */
export const RUN_EVENTS_STREAM = 'otterflo:run-events';
export const RUN_EVENTS_GROUP = 'api';
/** Redis pub/sub: every stored event, for the API instances serving server-sent events. */
export const RUN_EVENTS_LIVE_CHANNEL = 'otterflo:run-events:live';
/**
 * Redis hash the runners keep: `<harness id>|<runner>` → until when (ms since the epoch)
 * that runner can run it. A coding agent is enabled while one of its entries is current.
 */
export const AGENTS_AVAILABLE_KEY = 'otterflo:agents:available';
/** In that hash, `sandbox:<provider>|<runner>` says the runner can start sandboxes (`sandbox:docker`). */
export const SANDBOX_REPORT_PREFIX = 'sandbox:';
/** Redis pub/sub: decisions on approvals the MCP server holds a tool call for. */
export const MCP_APPROVALS_CHANNEL = 'otterflo:mcp-approvals';

export const RUN_EVENT_TYPES = [
  'run.started',
  'message.delta',
  'message.completed',
  // The agent's thinking as it streams (`{ text }`), and its whole plan each time it changes
  // (`{ entries: [{ content, status }] }`): contracts/agent-runs.md, "Events".
  'thought.delta',
  'plan.updated',
  'step.started',
  'step.finished',
  // The runner's, for a run on Auto: the model (and thinking level) its next model calls go to,
  // each time it changes (`{ model: { provider, id }, thinking }`, contracts/model-routing.md, "In the run view").
  'model.routed',
  'approval.requested',
  'approval.resolved',
  // The MCP server's: an agent's post (contracts/agent-runs.md, "Posts and the session").
  'post.created',
  // The MCP server's: a change a run made without a card, with what takes it back ("Done · Undo",
  // contracts/agent-runs.md, "Events"; src/runs/lib/action-notices.ts).
  'action.done',
  // The runner's: the share roots a run's workspace view touched. Recorded, never sent to clients.
  'view.roots',
  // The MCP server's: the app account a chat run's plugin call picked. Recorded, never sent to clients.
  'plugin.used',
  // The MCP server's: what a run's `recall` returned, its share roots and chats (contracts/memory.md, "Hidden parts"). Recorded, never sent to clients.
  'recall.used',
  'run.finished',
  'run.failed',
  'run.stopped',
  // The API's own, from placing (contracts/run-locations.md, "Fields and events").
  'run.rerouted',
  'run.waiting',
  // The API's own: something the person should know about the run, once (`{ kind, reason, text, link }`):
  // repos it would have had but didn't get, and why (contracts/github.md, "When a run gets no repos").
  'run.notice',
  // The API's own, for runs that start runs (contracts/agent-swarms.md, "Events"): a lead's helpers
  // on its events, its park and wake, and a lead's message on a helper's events.
  'helper.started',
  'helper.updated',
  'helper.ended',
  'run.waiting_helpers',
  'run.woken',
  'run.follow_up',
  // The API's own: a plan-first run's plan was approved, and its rules are its mode's from here on
  // (`{ mode, by }`, contracts/agent-runs.md, "Plan first").
  'run.plan_approved',
  // The runner's, when it parked a lead whose helpers still work: what the run used and saved so
  // far, all its turns together (contracts/agent-swarms.md, "Waiting and waking").
  'run.parked',
  // A person's message sent while the run works (contracts/agent-runs.md, "Messages while a run
  // works"): the API's when it takes one for the run and when its sender removes it, and the
  // runner's when the agent gets it (the API adds its text and sender).
  'message.queued',
  'message.delivered',
  'message.removed',
  // The API's own, when a turn's changes in one repo were saved (contracts/git-changes.md, "Events"):
  // `{ turn, mountId, repo, path, branch, baseBranch, stats, files, moreFiles }`, for the run view's summary.
  'git.changes',
] as const;
export type RunEventType = (typeof RUN_EVENT_TYPES)[number];

/** Events the API keeps for itself: stored, in order, but never sent to clients. */
export const INTERNAL_EVENT_TYPES: readonly string[] = ['view.roots', 'plugin.used', 'recall.used'];

/** The events after which a run sends nothing more. */
export const FINAL_EVENT_TYPES: readonly RunEventType[] = ['run.finished', 'run.failed'];

export function isRunEventType(value: unknown): value is RunEventType {
  return typeof value === 'string' && (RUN_EVENT_TYPES as readonly string[]).includes(value);
}

/** A stream entry as ioredis returns it: [id, [field, value, field, value, …]]. */
export type StreamEntry = [id: string, fields: string[]];

export interface RunEventEntry {
  runId: string;
  type: RunEventType;
  data: Record<string, unknown>;
}

/** Larger `data` is not stored: the runner keeps events small (approval inputs are trimmed). */
export const MAX_EVENT_DATA_BYTES = 512 * 1024;

export function entryFields(fields: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i + 1 < fields.length; i += 2) out[fields[i]!] = fields[i + 1]!;
  return out;
}

/** The event in a `otterflo:run-events` entry, or null with the reason it was skipped. */
export function parseRunEventEntry(fields: string[]): { event: RunEventEntry } | { skip: string } {
  const { runId, type, data } = entryFields(fields);
  if (!isUuid(runId)) return { skip: 'no runId' };
  if (!isRunEventType(type)) return { skip: `unknown type ${String(type).slice(0, 40)}` };
  if ((data?.length ?? 0) > MAX_EVENT_DATA_BYTES) return { skip: `data is larger than ${MAX_EVENT_DATA_BYTES} bytes` };
  let parsed: unknown = {};
  if (data) {
    try {
      parsed = JSON.parse(data);
    } catch {
      return { skip: 'data is not JSON' };
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { skip: 'data is not an object' };
  return { event: { runId, type, data: parsed as Record<string, unknown> } };
}

/** A stored event, as sent to clients and over the live channel. */
export interface StoredRunEvent {
  runId: string;
  seq: number;
  type: string;
  data: Record<string, unknown>;
  /**
   * On the live channel only: part of the event was left out (a source tool's answer), so a
   * stream reads it from the table. Never sent to clients.
   */
  reload?: boolean;
}

/** One server-sent event: `id` and `event`, and the data with its `seq`. */
export function sseFrame(event: StoredRunEvent): string {
  return `id: ${event.seq}\nevent: ${event.type}\ndata: ${JSON.stringify({ seq: event.seq, ...event.data })}\n\n`;
}

/** `?since=` or `Last-Event-ID` as a sequence number (0 replays everything). */
export function parseSince(value: unknown): number {
  const text = Array.isArray(value) ? value[0] : value;
  if (typeof text !== 'string' || !/^\d{1,9}$/.test(text.trim())) return 0;
  return Number(text.trim());
}
