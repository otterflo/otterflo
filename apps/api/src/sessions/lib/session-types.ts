/**
 * Sessions (contracts/agent-runs.md, "Sessions"): a sandbox belongs to a chat or a task plus its
 * person, and its runs share it. Plain TypeScript: the states, the key, and when a run's session
 * starts over.
 */

export const SESSION_STATES = ['resuming', 'ready', 'paused', 'gone'] as const;
/**
 * - `resuming`: a run is starting it (making its sandbox, or waking a paused one);
 * - `ready`: its sandbox is running;
 * - `paused`: its sandbox is paused between runs;
 * - `gone`: it ended, and the next run starts a new session.
 */
export type SessionState = (typeof SESSION_STATES)[number];

export const SESSION_END_REASONS = ['start_fresh', 'expired', 'deleted', 'access_lost', 'folder_changed', 'sandbox_lost', 'machine_gone', 'suspended'] as const;
export type SessionEndReason = (typeof SESSION_END_REASONS)[number];

/** What the runner may report with `gone`: the rest are the API's own reasons. */
export const RUNNER_END_REASONS = ['expired', 'sandbox_lost'] as const satisfies readonly SessionEndReason[];

export const SESSION_KINDS = ['chat', 'task'] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];

/**
 * The Redis sorted set of sessions the API ended (member: the session id, score: when, in ms):
 * the runner holding one removes its sandbox and takes the entry out.
 */
export const SESSIONS_ENDED_KEY = 'otterflo:sessions:ended';

/**
 * What a run's session is found by. Null: the run has no session (no chat or task to hang on). A
 * run on a person's cloud machine has a session of its own there, apart from the chat's or task's
 * in Otterflo cloud: `machine:<machineId>:chat:<chatId>` or `machine:<machineId>:task:<taskId>`
 * (the machine is its person's, in one workspace). A run on a server that keeps sessions has one
 * there (contracts/run-locations.md, "The conversation"): `runner:<runnerId>:chat:<chatId>:<userId>`
 * or `runner:<runnerId>:task:<workspaceId>:<taskId>:<userId>`, since a team's server serves many people.
 */
export function sessionKey(run: {
  kind: SessionKind;
  workspaceId: string;
  chatId: string | null;
  taskId: string | null;
  startedBy: string;
  machineId?: string | null;
  runnerId?: string | null;
}): string | null {
  if (run.runnerId) {
    if (run.kind === 'chat') return run.chatId ? `runner:${run.runnerId}:chat:${run.chatId}:${run.startedBy}` : null;
    return run.taskId ? `runner:${run.runnerId}:task:${run.workspaceId}:${run.taskId}:${run.startedBy}` : null;
  }
  if (run.machineId) {
    if (run.kind === 'chat') return run.chatId ? `machine:${run.machineId}:chat:${run.chatId}` : null;
    return run.taskId ? `machine:${run.machineId}:task:${run.taskId}` : null;
  }
  if (run.kind === 'chat') return run.chatId ? `chat:${run.chatId}:${run.startedBy}` : null;
  return run.taskId ? `task:${run.workspaceId}:${run.taskId}:${run.startedBy}` : null;
}

/** The machine a session's key names, or null for a session in Otterflo cloud. */
export function machineOfKey(key: string): string | null {
  const match = /^machine:([0-9a-f-]{36}):(?:chat|task):/i.exec(key);
  return match ? match[1]!.toLowerCase() : null;
}

/** The remote runner a session's key names, or null for a session elsewhere. */
export function runnerOfKey(key: string): string | null {
  const match = /^runner:([0-9a-f-]{36}):(?:chat|task):/i.exec(key);
  return match ? match[1]!.toLowerCase() : null;
}

/** A runner row as far as sessions go. */
export interface SessionRunner {
  kind: string | null;
  personalUserId: string | null;
  serves: unknown;
  revokedAt: Date | null;
}

/**
 * Whether a remote runner keeps sessions (contracts/run-locations.md, "Sessions on a server"): a
 * person's server or a team's, not removed, whose last heartbeat said `sessions: true`. Never a
 * Mac, whose app keeps its own (`kind` null with a person is a Mac from before `runners.kind`).
 */
export function keepsSessions(runner: SessionRunner | null | undefined): boolean {
  if (!runner || runner.revokedAt) return false;
  const kind = runner.kind ?? (runner.personalUserId ? 'mac' : 'workspace');
  if (kind === 'mac') return false;
  const serves = runner.serves as { sessions?: unknown } | null | undefined;
  return serves?.sessions === true;
}

/** The folder a session's sandbox holds a copy of: a task run's folder and its share root. */
export interface SessionFolder {
  path: string;
  rootId: string;
}

/** A live session as far as choosing one for a run goes. */
export interface LiveSession {
  folder: string | null;
  rootId: string | null;
  lastUsedAt: Date;
}

/**
 * Whether a new run may use the live session for its key: `reuse`, or why it ends first. A run
 * whose folder (path or share root) differs never reuses a session (`folder_changed`), nor one
 * unused for longer than the TTL (`expired`). Without a live one: `new`.
 */
export function sessionFor(
  live: LiveSession | null,
  folder: SessionFolder | null,
  now: Date,
  ttlMs: number,
): 'new' | 'reuse' | 'folder_changed' | 'expired' {
  if (!live) return 'new';
  if (now.getTime() - live.lastUsedAt.getTime() > ttlMs) return 'expired';
  if ((live.folder ?? null) !== (folder?.path ?? null) || (live.rootId ?? null) !== (folder?.rootId ?? null)) return 'folder_changed';
  return 'reuse';
}

/** When a session expires if no run uses it: null once it is gone. */
export function expiresAt(session: { lastUsedAt: Date; endedAt: Date | null }, ttlMs: number): Date | null {
  return session.endedAt ? null : new Date(session.lastUsedAt.getTime() + ttlMs);
}

/**
 * Whether a runner's report changes a live session: another state, or another sandbox. A report
 * that changes nothing is not saved, so the session's `stateSince` (its last update) stays when
 * its state began.
 */
export function reportChanges(
  current: { state: SessionState; sandboxId: string | null },
  report: { state: SessionState; sandboxId?: string | null },
): boolean {
  if (report.state !== current.state) return true;
  return report.sandboxId !== undefined && (report.sandboxId ?? null) !== current.sandboxId;
}

/** A runner's report, checked: a known state, and for `gone` a reason the runner may give. */
export function runnerReport(
  state: string,
  reason: string | null | undefined,
): { state: SessionState; reason: SessionEndReason | null } | null {
  if (!(SESSION_STATES as readonly string[]).includes(state)) return null;
  if (state !== 'gone') return { state: state as SessionState, reason: null };
  const known = (RUNNER_END_REASONS as readonly string[]).includes(reason ?? '') ? (reason as SessionEndReason) : 'sandbox_lost';
  return { state: 'gone', reason: known };
}
