// The worker protocol: contracts/agent-runs.md, "Worker protocol" and "Events".
import type { Rule } from './harness.js';

/** API → worker (consumer group `agents`): `runId`. */
export const RUNS_STREAM = 'otterflo:runs';
/** API → worker (consumer group `agents`): `runId`, `type`, and for `resume` `approvalId`, `decision`, `message`, `by`. */
export const RUN_CONTROL_STREAM = 'otterflo:run-control';
export const WORKER_GROUP = 'agents';
/** Worker → API: `runId`, `type`, `data` (JSON). */
export const RUN_EVENTS_STREAM = 'otterflo:run-events';
/** Redis pub/sub between worker instances: control messages for runs another instance is working on. */
export const WORKER_CONTROL_CHANNEL = 'otterflo:agents:control';
/**
 * `<prefix><worker>`: a Redis key each worker renews with its heartbeat, for 90 seconds. Another
 * worker takes a run whose heartbeat looks stale only when its worker's key is gone.
 */
export const WORKER_ALIVE_PREFIX = 'otterflo:agents:alive:';
/**
 * `<prefix><run id>`: a stop no worker could apply yet (the run's segment was between its claim
 * and its start: its context was being read). The segment that starts next sees it and stops.
 */
export const RUN_STOP_PREFIX = 'otterflo:agents:stop:';
/**
 * Redis hash of what the workers can run: `<harness id>|<worker>` → until when (ms since the
 * epoch). The API turns a coding agent on while one is current. Workers refresh it every 30 seconds.
 */
export const AGENTS_AVAILABLE_KEY = 'otterflo:agents:available';
/** In that hash, `sandbox:docker|<worker>` says the worker can start sandboxes now. */
export const SANDBOX_REPORT = 'sandbox:docker';

export type Decision = 'allow_once' | 'always_allow' | 'deny';

export interface PersonRef {
  userId: string;
  name: string;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  /** Null when the model has no price in the price table. */
  costCents: number | null;
}

export interface Budget {
  maxCostCents: number;
  maxMinutes: number;
}

/** The run, as the API describes it (contracts/agent-runs.md, "Run"). */
export interface RunInfo {
  id: string;
  workspaceId: string;
  kind: 'chat' | 'task';
  chatId: string | null;
  taskId: string | null;
  agent: { id: string; name: string; harness: string };
  model: { provider: string; id: string };
  startedBy: PersonRef;
  status: string;
  budget: Budget;
  usage: Usage;
  [field: string]: unknown;
}

/** `GET /internal/runs/:runId/context`. The model key stays in memory: never log it or send it to Redis. */
export interface RunContext {
  run: RunInfo;
  instruction: string;
  history: Array<{ role: 'user' | 'assistant'; content: string; name: string }>;
  /**
   * `providerId`: the workspace's model provider that serves the run's model, or null when it has
   * none (only then may the worker's development key serve it). `keyUnreadable`: that provider
   * has a key the API can't decrypt; `apiKey` is null and the run fails.
   */
  model: { provider: string; id: string; apiKey: string | null; baseUrl: string | null; providerId?: string | null; keyUnreadable?: boolean };
  mcp: { url: string; token: string; expiresAt: string };
  rules: Record<string, Rule>;
  budget: Budget;
  person: PersonRef;
  workspace: { id: string; name: string };
  /** The workspace folder a task run works in, such as "/Marketing/Spring launch". Null for chat runs. */
  folder?: string | null;
  /** The storage service as the API reaches it. Coding agents copy `folder` from it. */
  storageUrl?: string;
  /** Where an agent's small, quick calls go (Claude Code's small fast model). Default: the run's model. */
  fastModel?: { provider: string; id: string };
  /** How long a coding agent's approval card waits before it expires (MCP_APPROVAL_TIMEOUT_SECONDS). Default 300. */
  approvalTimeoutSeconds?: number;
}

/** An approval, as sent in `approval.requested` (contracts/agent-runs.md, "Approvals"). */
export interface ApprovalRequest {
  id: string;
  runId: string;
  tool: string;
  title: string;
  details: string;
  input: Record<string, unknown>;
  requestedFor: string;
  createdAt: string;
  status: 'pending';
  /** A coding agent's card expires then if nobody answers. The built-in agent's waits have none. */
  expiresAt?: string;
}

/**
 * `step.started`. `input` is the call's string arguments (otterflo/titles.ts, `stepInput`): the API
 * reads where the call works from it, for the share roots a chat's steps use, and never stores or
 * forwards it. A step without it counts as using every folder its person can open.
 */
export interface StepStartedData {
  stepId: string;
  tool: { name: string; server: string };
  title: string;
  input?: Record<string, string | string[]>;
}

export type RunEvent =
  | { type: 'run.started'; data: { run: RunInfo } }
  | { type: 'message.delta'; data: { text: string } }
  | { type: 'message.completed'; data: { text: string } }
  | { type: 'step.started'; data: StepStartedData }
  | { type: 'step.finished'; data: { stepId: string; status: 'ok' | 'error' | 'denied'; summary: string } }
  | { type: 'approval.requested'; data: { approval: ApprovalRequest } }
  | { type: 'run.finished'; data: { status: 'finished' | 'stopped'; summary: string; usage: Usage; changedFiles: string[]; conflicts?: string[] } }
  | { type: 'run.failed'; data: { error: string; usage?: Usage; changedFiles?: string[]; conflicts?: string[] } };

/**
 * `hold` and `release`: the MCP server holds one of the run's tool calls for an approval, or no
 * longer does. The run's clock stops while one is held.
 */
export type ControlMessage =
  | { runId: string; type: 'stop' }
  | { runId: string; type: 'resume'; approvalId: string; decision: Decision; message: string | null; by: PersonRef | null }
  | { runId: string; type: 'hold'; approvalId: string }
  | { runId: string; type: 'release'; approvalId: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

/** A stream entry as ioredis returns it: [id, [field, value, field, value, …]]. */
export type StreamEntry = [id: string, fields: string[]];

export function entryFields(fields: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i + 1 < fields.length; i += 2) out[fields[i]!] = fields[i + 1]!;
  return out;
}

export function parseRunEntry(fields: string[]): string | null {
  const { runId } = entryFields(fields);
  return isUuid(runId) ? runId : null;
}

export function parseControlEntry(fields: string[]): ControlMessage | null {
  const entry = entryFields(fields);
  if (!isUuid(entry.runId)) return null;
  if (entry.type === 'stop') return { runId: entry.runId, type: 'stop' };
  if (entry.type === 'hold' && isUuid(entry.approvalId)) return { runId: entry.runId, type: 'hold', approvalId: entry.approvalId };
  if (entry.type === 'release' && isUuid(entry.approvalId)) return { runId: entry.runId, type: 'release', approvalId: entry.approvalId };
  if (entry.type !== 'resume' || !isUuid(entry.approvalId)) return null;
  if (entry.decision !== 'allow_once' && entry.decision !== 'always_allow' && entry.decision !== 'deny') return null;
  let by: PersonRef | null = null;
  try {
    const parsed = entry.by ? (JSON.parse(entry.by) as Partial<PersonRef>) : null;
    if (parsed && typeof parsed.userId === 'string' && typeof parsed.name === 'string') by = { userId: parsed.userId, name: parsed.name };
  } catch {
    by = null;
  }
  return { runId: entry.runId, type: 'resume', approvalId: entry.approvalId, decision: entry.decision, message: entry.message?.trim() || null, by };
}
