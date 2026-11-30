// A person's cloud machine (contracts/agent-runs.md, "A person's cloud machine"): Claude Code on
// the person's own Claude plan, in an E2B sandbox of their own where they signed in to Claude
// themselves. The runner holds the sandbox; the API keeps what the person sees.

export const MACHINE_STATES = ['creating', 'ready', 'paused', 'resuming', 'gone'] as const;
export type MachineState = (typeof MACHINE_STATES)[number];

/** What the database keeps; `signing_in` is shown while a sign-in terminal is open. */
export const MACHINE_SIGN_INS = ['signed_out', 'signed_in'] as const;
export type MachineSignIn = (typeof MACHINE_SIGN_INS)[number] | 'signing_in';

export const MACHINE_END_REASONS = ['forgotten', 'expired', 'sandbox_lost', 'access_lost', 'turned_off'] as const;
export type MachineEndReason = (typeof MACHINE_END_REASONS)[number];

/**
 * Why a machine is off ("Turned off"): the server stopped offering machines (`MACHINES` off), the
 * workspace turned Claude Code off, or the server's admins suspended the workspace
 * (contracts/product-api.md, "Suspended workspaces"). An off machine pauses and takes no runs;
 * after OFF_GRACE_MS still off it is forgotten (`turned_off`), and turned back on before then it
 * is as it was.
 */
export const MACHINE_OFF_REASONS = ['server', 'workspace', 'suspended'] as const;
export type MachineOffReason = (typeof MACHINE_OFF_REASONS)[number];
export const OFF_GRACE_MS = 7 * 24 * 60 * 60_000;

/** API to runner: ids only, never a terminal's bytes (contracts/agent-runs.md, "Runner protocol for machines"). */
export const MACHINE_CONTROL_STREAM = 'otterflo:machine-control';
export type MachineControl = 'create' | 'terminal.open' | 'terminal.close' | 'sign-out' | 'forget';

/** In `otterflo:agents:available`, beside a runner's `claude-code|<runner>`: it runs machines. */
export const MACHINES_REPORT = 'sandbox:machines';

/** A sign-in terminal closes after this long. */
export const TERMINAL_MS = 10 * 60_000;
/** A terminal the runner hasn't opened in this long ends, saying so. */
export const TERMINAL_START_MS = 2 * 60_000;
/** After the terminal's command exits, how long the API waits for the runner's account probe. */
export const TERMINAL_PROBE_MS = 20_000;
/** Keystrokes in one request. */
export const MAX_INPUT_BYTES = 4096;
/** Output kept for a person's stream that hasn't connected yet: the prompt, not a session's worth. */
export const EARLY_OUTPUT_BYTES = 64 * 1024;
/** Sign in again is open from this long before the sign-in ends. */
export const RENEW_MS = 3 * 24 * 60 * 60_000;

export const ONLY_YOU = 'Only you can set up your cloud machine, from Otterflo itself.';
export const MACHINES_OFF = "This server doesn't offer cloud machines.";
export const CLAUDE_CODE_UNAVAILABLE = "Claude Code can't run in a cloud machine on this server right now.";
export const CLAUDE_CODE_TURNED_OFF = 'This workspace turned Claude Code off.';
export const SIGNED_IN = "You're signed in to Claude already. Sign out first to use another account.";
export const TERMINAL_OPEN = 'A sign-in is open already. Close it first, or finish it.';
export const RUNS_GOING = 'Runs are going on your cloud machine. Sign out once they end.';
export const MACHINE_GONE = 'Your cloud machine is gone. Set it up again and sign in to Claude.';
export const TERMINAL_ENDED = 'This sign-in ended. Start a new one.';
export const TERMINAL_DIDNT_START = "Your cloud machine didn't start its sign-in. Try again.";
/** The API instance holding a terminal stopped (a deploy, a restart) before the sign-in finished. */
export const TERMINAL_RESTARTED = 'Otterflo restarted during your sign-in, so it stopped. Start again.';
/** Why a run going on a machine that went ended, in its person's words. */
export const ENDED_RUN: Record<MachineEndReason, string> = {
  forgotten: 'Your cloud machine was forgotten, so this run ended.',
  expired: 'Your cloud machine was removed after going unused, so this run ended.',
  sandbox_lost: 'Your cloud machine was lost, so this run ended.',
  access_lost: 'You left the workspace, so this run ended.',
  turned_off: 'Your cloud machine was turned off, so this run ended.',
};
const OFF_BECAUSE: Record<MachineOffReason, string> = {
  server: 'this server stopped offering cloud machines',
  workspace: 'this workspace turned Claude Code off',
  suspended: 'this workspace is suspended',
};

/** What the account probe keeps (contracts/agent-runs.md, "The account"). Never a token. */
export interface MachineAccount {
  method: string | null;
  email: string | null;
  plan: string | null;
  loginExpiresAt: string | null;
}

const METHOD = /^[A-Za-z0-9 ._-]{1,40}$/;
const PLAN = /^[A-Za-z0-9 ._-]{1,40}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,189}$/;
const VERSION = /^[\w.+-]{1,40}$/;

const text = (value: unknown, pattern: RegExp): string | null => (typeof value === 'string' && pattern.test(value) ? value : null);

/** The four kept things of a reported account, each dropped when it isn't what it should be. */
export function cleanAccount(raw: unknown): MachineAccount | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const account = raw as Record<string, unknown>;
  const expires = typeof account.loginExpiresAt === 'string' ? new Date(account.loginExpiresAt) : null;
  return {
    method: text(account.method, METHOD),
    email: text(account.email, EMAIL),
    plan: text(account.plan, PLAN),
    loginExpiresAt: expires && !Number.isNaN(expires.getTime()) ? expires.toISOString() : null,
  };
}

export function cleanVersion(raw: unknown): string | null {
  return text(raw, VERSION);
}

export function isMachineState(value: unknown): value is MachineState {
  return typeof value === 'string' && (MACHINE_STATES as readonly string[]).includes(value);
}

export function isEndReason(value: unknown): value is MachineEndReason {
  return typeof value === 'string' && (MACHINE_END_REASONS as readonly string[]).includes(value);
}

/** When Otterflo forgets the machine: its last use plus the retention, or null once it is gone. */
export function expiresAt(machine: { state: MachineState; lastUsedAt: Date }, retentionDays: number): Date | null {
  if (machine.state === 'gone') return null;
  return new Date(machine.lastUsedAt.getTime() + retentionDays * 24 * 60 * 60_000);
}

/** Whether Sign in to Claude may start now: signed out, or signed in within 3 days of the sign-in's end. */
export function maySignIn(machine: { signIn: MachineSignIn; account: MachineAccount | null }, now = Date.now()): boolean {
  if (machine.signIn !== 'signed_in') return true;
  const ends = machine.account?.loginExpiresAt ? new Date(machine.account.loginExpiresAt).getTime() : null;
  return ends !== null && ends - now <= RENEW_MS;
}

/** What the runner said became of the machine (`POST /internal/machines/:machineId/state`). */
export interface MachineReport {
  state?: string;
  signIn?: string;
  account?: unknown;
  claudeCodeVersion?: unknown;
  reason?: string;
  /** A sign-in terminal that didn't open, and why, in the person's words. */
  terminal?: string;
  error?: string;
}

export interface MachineChanges {
  state?: MachineState;
  signIn?: 'signed_out' | 'signed_in';
  account?: MachineAccount | null;
  claudeCodeVersion?: string | null;
  lastUsedAt?: Date;
  endedAt?: Date;
  endReason?: MachineEndReason;
}

/**
 * The changes a report makes. A gone machine stays gone; `gone` comes with its reason (a lost
 * sandbox when the runner names none). A probe (`ready` with a sign-in) counts as a use.
 */
export function changesOf(machine: { state: MachineState }, report: MachineReport, now = new Date()): MachineChanges | null {
  if (machine.state === 'gone') return null;
  const changes: MachineChanges = {};
  if (isMachineState(report.state)) {
    changes.state = report.state;
    if (report.state === 'gone') {
      changes.endedAt = now;
      changes.endReason = isEndReason(report.reason) ? report.reason : 'sandbox_lost';
    }
  }
  if (report.signIn === 'signed_in' || report.signIn === 'signed_out') {
    changes.signIn = report.signIn;
    changes.account = report.signIn === 'signed_in' ? cleanAccount(report.account) : null;
  }
  if (report.claudeCodeVersion !== undefined) changes.claudeCodeVersion = cleanVersion(report.claudeCodeVersion);
  if (report.state === 'ready' && report.signIn) changes.lastUsedAt = now;
  return changes;
}

/** The terminal's keystrokes and size as the runner reads them: one line each (`GET …/input`). */
export function inputLines(input: { data?: string; cols?: number; rows?: number }): string[] {
  const lines: string[] = [];
  if (typeof input.data === 'string' && input.data.length) lines.push(JSON.stringify({ data: Buffer.from(input.data, 'utf8').toString('base64') }));
  if (typeof input.cols === 'number' && typeof input.rows === 'number') lines.push(JSON.stringify({ cols: input.cols, rows: input.rows }));
  return lines;
}

/** What the machine's card says while it is off, and when it goes. */
export interface MachineOff {
  reason: MachineOffReason;
  since: Date;
  deletesAt: Date;
  message: string;
}

/** "December 5, 2026", in UTC: the day an off machine is deleted. */
export function dayOf(date: Date): string {
  return date.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });
}

/** The notice of an off machine, or null while it is on. */
export function offNotice(machine: { offReason: MachineOffReason | null; offSince: Date | null }): MachineOff | null {
  if (!machine.offReason || !machine.offSince) return null;
  const deletesAt = new Date(machine.offSince.getTime() + OFF_GRACE_MS);
  return {
    reason: machine.offReason,
    since: machine.offSince,
    deletesAt,
    message: `Your cloud machine is off because ${OFF_BECAUSE[machine.offReason]}. It's deleted on ${dayOf(deletesAt)} unless it's turned back on.`,
  };
}

/** What the sweep does to a live machine, given why it should be off now (null: it should be on). */
export type OffStep = { kind: 'none' } | { kind: 'off'; reason: MachineOffReason } | { kind: 'on' } | { kind: 'forget' };

export function offStep(machine: { offReason: MachineOffReason | null; offSince: Date | null }, offNow: MachineOffReason | null, now = Date.now()): OffStep {
  if (!offNow) return machine.offSince ? { kind: 'on' } : { kind: 'none' };
  if (!machine.offSince) return { kind: 'off', reason: offNow };
  if (now - machine.offSince.getTime() >= OFF_GRACE_MS) return { kind: 'forget' };
  // Still off, maybe for the other reason now: the notice says the current one, the clock runs on.
  return machine.offReason === offNow ? { kind: 'none' } : { kind: 'off', reason: offNow };
}

// --- Runs on a machine (contracts/agent-runs.md, "Which runs") --------------------------------

export const ROUTINES_NEVER_ON_A_PLAN =
  "Routines never run on someone's Claude plan. They run in Otterflo cloud on the workspace's keys, or on one of the workspace's runners.";
export const MACHINES_ARE_STARTED_BY_PEOPLE = 'Only you can send work to your cloud machine, from Otterflo itself: not with an API key, and not from an agent.';
export const NO_MACHINE = 'Set up your cloud machine and sign in to Claude first.';
export const MACHINE_SIGNED_OUT = 'Sign in to Claude in your cloud machine first.';
export const onlyClaudeCode = (agentName: string) =>
  `Only Claude Code runs on your cloud machine, with your own Claude plan. Pick Claude Code, or run ${agentName} in Otterflo cloud.`;

/** A run's model on a machine: the one the person's own Claude Code picks. */
export const MACHINE_MODEL = { provider: 'anthropic', id: 'default' } as const;

/** Secrets a machine run never gets: they would take Claude Code off the person's plan. */
export const NEVER_ON_A_MACHINE = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN'] as const;

/** A machine run's secrets: all of the run's but those that would take Claude Code off the person's plan. */
export function machineSecrets<T extends { name: string }>(secrets: readonly T[]): T[] {
  return secrets.filter((secret) => !(NEVER_ON_A_MACHINE as readonly string[]).includes(secret.name.toUpperCase()));
}

const PLAN_WINDOWS = /^[a-z0-9_]{1,40}$/;

/** `run.failed`'s `planLimit` `{ window, resetsAt }`, as the runner sends it; null when it isn't one. */
export function cleanPlanLimit(raw: unknown): { window: string; resetsAt: string | null } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const limit = raw as { window?: unknown; resetsAt?: unknown };
  if (typeof limit.window !== 'string' || !PLAN_WINDOWS.test(limit.window)) return null;
  const resets = typeof limit.resetsAt === 'string' ? new Date(limit.resetsAt) : null;
  return { window: limit.window, resetsAt: resets && !Number.isNaN(resets.getTime()) ? resets.toISOString() : null };
}
