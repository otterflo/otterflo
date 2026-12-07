// Otterflo's sandbox time (contracts/run-locations.md, "Otterflo's sandboxes"): what counts, the
// standard unit, the usage records and what the limits say. Framework-free.
import { type CloudPlanMode, resetsOn } from '../../cloud/lib/plan-limits.js';

/** The service every record is for. */
export const SANDBOX_SERVICE = 'sandboxes';

export const SANDBOX_METERS = ['sandbox_seconds', 'vcpu_seconds', 'memory_gib_seconds', 'paused_gib_hours'] as const;
export type SandboxMeter = (typeof SANDBOX_METERS)[number];

/** What a counted sandbox was doing: a run's session sandbox, a cloud machine, or a machine's sign-in terminal. */
export const COUNTED_KINDS = ['run', 'machine', 'sign_in'] as const;
export type CountedKind = (typeof COUNTED_KINDS)[number];

/** A standard sandbox: 2 vCPUs and 2 GiB. */
export const STANDARD_VCPUS = 2;
export const STANDARD_MEMORY_MB = 2_048;

/** The limits are checked for this many seconds at the door, and cached this long. */
export const CHECK_SECONDS = 60;
export const CHECK_CACHE_MS = 60_000;

export interface SandboxSize {
  vcpus: number;
  memoryMb: number;
}

export interface SandboxRecordDimensions {
  kind?: CountedKind;
  size?: SandboxSize;
  provider?: string;
  region?: string | null;
  sessionId?: string | null;
  machineId?: string | null;
  runId?: string | null;
  /** The person a machine's time is for (no run). */
  userId?: string | null;
}

/** One minute (or less) of one sandbox, as a runner reports it. */
export interface SandboxMinute {
  ref: string;
  workspaceId: string;
  kind: CountedKind;
  size: SandboxSize;
  provider: string;
  region: string | null;
  sessionId: string | null;
  machineId: string | null;
  runId: string | null;
  userId: string | null;
  /** Seconds it ran in that minute: 1 to 60. */
  seconds: number;
  at: Date;
}

/** A record row to store. */
export interface RecordRow {
  workspaceId: string;
  meter: SandboxMeter;
  quantity: number;
  unit: 'seconds' | 'hours';
  dimensions: SandboxRecordDimensions;
  runId: string | null;
  at: Date;
  ref: string;
}

/**
 * How many standard sandboxes a sandbox counts as: a bigger one in proportion, by the larger of
 * `vcpus / 2` and `memoryGiB / 2`. A smaller one still counts as one: the standard unit is the
 * least that is counted (the founder's "one standard unit", 2026-11-28).
 */
export function standardUnits(size: SandboxSize): number {
  return Math.max(1, size.vcpus / STANDARD_VCPUS, size.memoryMb / STANDARD_MEMORY_MB);
}

/** A minute's three records: standard seconds, and raw vCPU and GiB seconds beside them. */
export function minuteRecords(minute: SandboxMinute): RecordRow[] {
  const dimensions: SandboxRecordDimensions = {
    kind: minute.kind,
    size: { vcpus: minute.size.vcpus, memoryMb: minute.size.memoryMb },
    provider: minute.provider,
    region: minute.region,
    ...(minute.sessionId ? { sessionId: minute.sessionId } : {}),
    ...(minute.machineId ? { machineId: minute.machineId } : {}),
    ...(minute.runId ? { runId: minute.runId } : {}),
    ...(minute.userId ? { userId: minute.userId } : {}),
  };
  const base = { workspaceId: minute.workspaceId, unit: 'seconds' as const, dimensions, runId: minute.runId, at: minute.at, ref: minute.ref };
  return [
    { ...base, meter: 'sandbox_seconds', quantity: round(minute.seconds * standardUnits(minute.size)) },
    { ...base, meter: 'vcpu_seconds', quantity: round(minute.seconds * minute.size.vcpus) },
    { ...base, meter: 'memory_gib_seconds', quantity: round((minute.seconds * minute.size.memoryMb) / 1024) },
  ];
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/** The minute a record counts in, as `ref` names it: `<sandboxId>:<minute>`. */
export const REF_PATTERN = /^[A-Za-z0-9_.-]{1,120}:\d{1,12}$/;

/** `SANDBOX_TIME`: `on` for hosted Otterflo, `off` (the default) elsewhere. */
export function sandboxTimeOn(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.SANDBOX_TIME ?? 'off').trim().toLowerCase() === 'on';
}

/**
 * What a payer's sandbox time is now: `off` (this server doesn't use Otterflo's time), `included`
 * (time left in the plan), `overage` (used up, extra time on: it costs), or `spent` (used up with
 * extra time off, or the overage cap reached: `403 sandbox_time_spent`).
 */
export type SandboxTimeState = 'off' | 'included' | 'overage' | 'spent';

export interface LimitRow {
  state: 'warning' | 'reached';
  overage: boolean;
  capReached: boolean;
  resetsAt: Date;
}

/** The state a stored limit gives now: one past its period says nothing any more. */
export function stateOf(row: LimitRow | null, now = Date.now()): Exclude<SandboxTimeState, 'off'> {
  if (!row || row.resetsAt.getTime() <= now || row.state !== 'reached') return 'included';
  return row.overage && !row.capReached ? 'overage' : 'spent';
}

/** Past the allowance without credit (contracts/plans-and-billing.md, "At each limit"). Billing only: sandboxTimeMessage. */
export const SANDBOX_TIME_SPENT = "This workspace's Otterflo cloud time for this period is used up. Add credit, or run on your own runner.";
/** On Free, which can't buy credit: upgrading is the way on. Billing only, as above. */
export const SANDBOX_TIME_SPENT_FREE = "This workspace's Otterflo cloud time for this period is used up. Upgrade to Pro for more, or run on your own runner.";

/** The scope a person's own time is kept under (`usage.limit` with `scope: "person"`): `person:<userId>`. */
export const personScope = (userId: string): string => `person:${userId.toLowerCase()}`;

/** Whose time is spent: the workspace's (or the server's account's), or the person's own across their workspaces. */
export interface SpentTime {
  scope: 'workspace' | 'person';
  resetsAt: Date;
  /** The plan the cloud said it is on, when it said: only `billing` sells credit. */
  mode: CloudPlanMode | null;
}

/**
 * What a start refused for sandbox time reads (contracts/plans-and-billing.md, "The alpha's spend
 * guard", "Words"): before billing, nothing to buy, so what happened and when it resets; with billing
 * on, the paid plans' words (Free's say to upgrade).
 */
export function sandboxTimeMessage(spent: SpentTime, free = false): string {
  if (spent.mode === 'billing' && spent.scope === 'workspace') return free ? SANDBOX_TIME_SPENT_FREE : SANDBOX_TIME_SPENT;
  const on = resetsOn(spent.resetsAt);
  return spent.scope === 'person'
    ? `You've used this month's Otterflo cloud time across your workspaces. It resets on ${on}, or run on your own runner.`
    : `This workspace has used this month's Otterflo cloud time. It resets on ${on}, or run on your own runner.`;
}

/** The first day of a month, UTC, as `YYYY-MM-01`, and the next one. */
export function monthBounds(month: string): { start: Date; end: Date } {
  const [year, mon] = month.split('-').map(Number) as [number, number];
  return { start: new Date(Date.UTC(year, mon - 1, 1)), end: new Date(Date.UTC(year, mon, 1)) };
}
