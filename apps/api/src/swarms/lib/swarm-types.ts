// Shapes from contracts/agent-swarms.md: a lead, the helpers it starts, and the swarm the API keeps
// for them. "Helper" is the working word in code, the API and the agents' tools; screens say
// "agents" ("Screen words"). Framework-free with relative imports only, so entity files can use it.
import type { PlaceBilling } from '../../run-locations/lib/places.js';
import type { RunBudget, RunMode, RunModel, RunStatus } from '../../runs/lib/run-types.js';

/** A helper's state (contracts/agent-swarms.md, "Helper"). Screens word them: Waiting for a place, Starting, Working, Needs you, Ready for review, Failed, Stopped. */
export const HELPER_STATES = ['pending', 'queued', 'working', 'needs_person', 'finished', 'failed', 'stopped'] as const;
export type HelperState = (typeof HELPER_STATES)[number];

/** A helper still going: waiting for a place, starting, working, or waiting for its person. */
export const GOING_HELPER_STATES: readonly HelperState[] = ['pending', 'queued', 'working', 'needs_person'];
/** A helper whose run ended. */
export const ENDED_HELPER_STATES: readonly HelperState[] = ['finished', 'failed', 'stopped'];

export const isGoingHelper = (state: string): boolean => (GOING_HELPER_STATES as readonly string[]).includes(state);
export const isEndedHelper = (state: string): boolean => (ENDED_HELPER_STATES as readonly string[]).includes(state);

/** `?state=going` in lists: every going state. */
export const GOING_FILTER = 'going';

/** How a helper's code comes together with its lead's (contracts/agent-swarms.md, "Repos"). */
export const COMBINES = ['lead_branch', 'pull_requests'] as const;
export type Combine = (typeof COMBINES)[number];

/** Where a helper runs, as the call asked (contracts/agent-swarms.md, "Where helpers run"): `lead`, `auto`, `cloud` or `runner:<id>`. */
export type HelperWhere = 'lead' | 'auto' | 'cloud' | `runner:${string}`;
export const HELPER_WHERE_PATTERN = /^(lead|auto|cloud|runner:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
export const DEFAULT_HELPER_WHERE: HelperWhere = 'lead';

/** The paths a helper may change, fixed at its start (contracts/agent-swarms.md, "Scope"). */
export interface HelperScope {
  /** Folders or files inside the helper task's folder that only this helper changes while it works. */
  write: string[];
  /** Text files several helpers may change, only through write_file with baseVersion. */
  shared: string[];
}

/** The part of the lead's budget a helper may spend (contracts/agent-swarms.md, "Words"). */
export type HelperSlice = RunBudget;

/** What a helper's runs spent: money and working minutes. */
export interface HelperSpent {
  costCents: number;
  minutes: number;
}

export const NO_SPEND: HelperSpent = { costCents: 0, minutes: 0 };

/** Who stopped a helper (HelperResult's `stoppedBy`). */
export const STOPPED_BY_KINDS = ['person', 'lead', 'budget', 'lead_ended'] as const;
export type StoppedByKind = (typeof STOPPED_BY_KINDS)[number];
export interface HelperStoppedBy {
  kind: StoppedByKind;
  name: string;
}

/** What a going helper waits for (Helper's `waitingFor`). */
export type HelperWaitingFor =
  | { kind: 'approval'; tool: string }
  | { kind: 'place'; name: string }
  | { kind: 'sign_in'; agent: string }
  | { kind: 'slot' };

/** Where a helper runs (Helper's `where`). */
export interface HelperPlace {
  where: string;
  name: string;
  billing: PlaceBilling;
}

/** What is left to review of a finished helper (Helper's `review`). */
export interface HelperReview {
  files: number;
  kept: number;
  rewound: number;
  lines: { added: number; removed: number };
  pullRequest: { number: number; state: string; checks: 'passing' | 'failing' | 'pending' | null } | null;
}

/** A helper, as the tools and the REST routes show it (contracts/agent-swarms.md, "Helper"). */
export interface HelperView {
  /** Its task's ID: the helper's handle, unique in the workspace. */
  helper: string;
  task: { id: string; title: string; path: string; team: string };
  state: HelperState;
  run: { id: string; status: RunStatus; attempt: number; startedAt: string | null; finishedAt: string | null } | null;
  agent: { id: string; name: string };
  model: RunModel | null;
  mode: RunMode;
  where: HelperPlace;
  scope: HelperScope;
  combine: Combine;
  slice: HelperSlice;
  spent: HelperSpent;
  progress: { steps: number; lastStep: string | null; lastEventAt: string | null };
  waitingFor: HelperWaitingFor | null;
  review: HelperReview | null;
}

/** A helper row for a reader who can't see its task (a shared chat's reader outside that team). */
export interface HiddenHelper {
  hidden: true;
  team: string;
}

/** What a helper brought back (contracts/agent-swarms.md, "HelperResult"). */
export interface HelperResult {
  helper: string;
  status: 'finished' | 'failed' | 'stopped';
  summary: string | null;
  error: string | null;
  /** True when `summary` or `error` was cut to 8,000 characters. */
  truncated?: true;
  changedFiles: string[];
  conflicts: Array<{ path: string; reason: string }>;
  skipped: Array<{ path: string; reason: string }>;
  branches: Array<{ repo: string; path: string; branch: string; headSha: string | null; pushed: boolean }>;
  pullRequests: Array<{ repo: string; number: number; url: string; state: string; draft: boolean }>;
  usage: { costCents: number | null; minutes: number; inputTokens: number; outputTokens: number };
  stoppedBy: HelperStoppedBy | null;
  planLimit: { window: string; resetsAt: string | null } | null;
}

/** `summary` and `error` in a HelperResult are cut to this many characters. */
export const RESULT_TEXT_CHARS = 8_000;
/** Each helper's summary in a lead's wake text is cut to this many characters. */
export const WAKE_SUMMARY_CHARS = 2_000;

/** The limits a tree follows (contracts/agent-swarms.md, "Limits"). */
export interface SwarmLimits {
  maxPerLead: number;
  maxAtOnce: number;
  maxDepth: number;
  retries: number;
}

/** A swarm as the `start_helpers` answer and `list_helpers` show it. */
export interface SwarmSummary {
  id: string;
  left: { costCents: number; minutes: number };
  going: number;
  pending: number;
  total: number;
  limits: Pick<SwarmLimits, 'maxPerLead' | 'maxAtOnce' | 'maxDepth'>;
}

/** Helpers by state, for a lead's Run (`swarm.counts`). */
export interface SwarmCounts {
  pending: number;
  queued: number;
  working: number;
  needsPerson: number;
  finished: number;
  failed: number;
  stopped: number;
}

export const NO_COUNTS: SwarmCounts = { pending: 0, queued: 0, working: 0, needsPerson: 0, finished: 0, failed: 0, stopped: 0 };

/** What kind of lead started a helper: a chat run, a task run, or a local agent (an OAuth connection or an API key). */
export const LEAD_KINDS = ['chat', 'task', 'local'] as const;
export type LeadKind = (typeof LEAD_KINDS)[number];

/** A helper's lead, as its Run's `helper.lead` shows it. A chat lead's chat is never named. */
export interface LeadRef {
  runId: string | null;
  connectionId: string | null;
  agent: { id: string; name: string };
  kind: LeadKind;
  taskId: string | null;
}

/** On a helper's Run (`helper`): its swarm, its lead, and what it was given. */
export interface RunHelperField {
  swarmId: string;
  lead: LeadRef;
  scope: HelperScope;
  combine: Combine;
  slice: HelperSlice;
  attempt: number;
}

/** On a lead's Run (`swarm`): its helpers by state, and the pool they reserved and spent. */
export interface RunSwarmField {
  id: string;
  counts: SwarmCounts;
  reservedCents: number;
  reservedMinutes: number;
  spentCents: number;
  spentMinutes: number;
}

/** When a lead waits: `all` (every one ended, or one failed or was stopped) or `any` (one ended). */
export const WAIT_UNTIL = ['all', 'any'] as const;
export type WaitUntil = (typeof WAIT_UNTIL)[number];

/** On a lead's Run while it is `waiting_helpers` (`helpersWait`). */
export interface RunHelpersWait {
  since: string;
  until: WaitUntil;
  helpers: string[];
}

/** Why a lead was woken (`run.woken`). */
export const WAKE_REASONS = ['helpers', 'message', 'timeout'] as const;
export type WakeReason = (typeof WAKE_REASONS)[number];

/** A lead's last wake, for its context (`swarm.wake`). */
export interface SwarmWake {
  reason: WakeReason;
  text: string;
  turn: number;
}

/** The run context's `swarm` (contracts/agent-swarms.md, "Runner protocol"), or null. */
export interface SwarmContext {
  role: 'lead' | 'helper';
  depth: number;
  canStartHelpers: boolean;
  helper?: { leadAgent: string; scope: HelperScope; combine: Combine };
  wake?: SwarmWake;
}

/** Where helpers would run and what they may cost, before anything starts (contracts/agent-swarms.md, "Where helpers run"). */
export interface HelpersEstimate {
  helpers: number;
  maxCostCents: number;
  maxMinutes: number;
  /** Minutes of Otterflo's sandboxes the helpers may use: the slices' minutes of those placed there. */
  sandboxMinutes: number;
  places: Array<{ where: string; name: string; billing: PlaceBilling; helpers: number }>;
  plan: { name: string; sessionsAtOnce: number } | null;
  /** The workspace's included sandbox minutes left this month, or null where sandbox time isn't counted. */
  includedMinutesLeft: number | null;
}

/** The body of `turn-ended` (contracts/agent-swarms.md, "Runner protocol"). */
export interface TurnEndedInput {
  /** The turn that ended: 1 for a run's first prompt, then one more for each prompt after it. */
  turn: number;
  /** The agent's stop reason (ACP `stopReason`): `end_turn`, `cancelled`, `max_tokens`… */
  stopReason: string;
  /** The run's usage so far, all turns together, as the runner counts it. */
  usage: { inputTokens: number; outputTokens: number; costCents: number | null; workingSeconds?: number };
  /** What the run reported spent to the model proxy so far, in cents. */
  spentCents: number;
  /** The turn's last text, or null. */
  summary: string | null;
}

/** A new helper in a `start_helpers` call (contracts/agent-swarms.md, "`start_helpers`"). */
export interface NewHelperInput {
  title: string;
  instructions: string;
  agent?: string;
  model?: RunModel;
  mode?: RunMode;
  where?: HelperWhere;
  scope?: { write?: string[]; shared?: string[] };
  budget?: Partial<RunBudget>;
  /** A chat lead's or a local agent's: the team the task goes in (a name or key). A task lead's can't be named. */
  team?: string;
  project?: string;
  combine?: Combine;
}

/** A retry of a helper of this swarm that ended: a new run on its task, in its session, with its scope and agent. */
export interface RetryHelperInput {
  retry: string;
  instructions?: string;
  budget?: Partial<RunBudget>;
}

export type StartHelperInput = NewHelperInput | RetryHelperInput;

export const isRetry = (input: StartHelperInput): input is RetryHelperInput => typeof (input as RetryHelperInput).retry === 'string';

/** One `start_helpers` call starts 1 to 8 helpers. */
export const MAX_HELPERS_PER_CALL = 8;
/** At most this many paths in a scope's `write`, and in its `shared`. */
export const MAX_SCOPE_PATHS = 20;
export const MAX_TITLE_CHARS = 200;
export const MAX_INSTRUCTIONS_CHARS = 20_000;
export const MAX_MESSAGE_CHARS = 8_000;

export interface StartHelpersInput {
  helpers: StartHelperInput[];
  /** A local agent's only: the swarm to add to. Without it, a new swarm. */
  swarm?: string;
  /** A local agent's new swarm only: its pool. Default: the person's role cap for one run, and 4 × the default `maxMinutes`. */
  pool?: Partial<RunBudget>;
}

/** The `start_helpers` answer. */
export interface StartHelpersAnswer {
  swarm: SwarmSummary;
  started: HelperView[];
  estimate: HelpersEstimate;
  note: string;
}

/** A helper a `start_helpers` call would start, as its card shows it before anything starts. */
export interface PlannedHelper {
  /** The task's title, or for a retry the helper's ID. */
  title: string;
  retry: string | null;
  agent: { id: string; name: string };
  model: RunModel | null;
  mode: RunMode;
  team: string;
  scope: HelperScope;
  slice: HelperSlice;
  where: HelperPlace;
  combine: Combine;
}

/** What a `start_helpers` call would do: checked in full, nothing saved (the card's picture). */
export interface HelpersPlan {
  helpers: PlannedHelper[];
  estimate: HelpersEstimate;
  /** The estimate in words, for the card: "Start 3 agents? Up to $3.00 and 45 minutes of …". */
  words: string;
}

/** `list_helpers` and `GET /v1/runs/:runId/helpers`. */
export interface HelpersList {
  swarm: SwarmSummary | null;
  helpers: Array<HelperView | HiddenHelper>;
}

/** `wait_for_helpers` (contracts/agent-swarms.md, "`wait_for_helpers`"). */
export interface WaitForHelpersInput {
  helpers?: string[];
  until?: WaitUntil;
  /** A local agent's only. */
  swarm?: string;
}

/** A run never holds: done, or yield (end your turn). A local agent's answer is done, or still waiting. */
export type WaitForHelpersAnswer =
  | { status: 'done'; ended: HelperView[]; going: HelperView[] }
  | { status: 'yield'; going: HelperView[]; message: string }
  | { status: 'waiting'; going: HelperView[]; ended: HelperView[]; message: string };

export const MESSAGE_MODES = ['queue', 'interrupt'] as const;
export type MessageMode = (typeof MESSAGE_MODES)[number];

export interface MessageHelperInput {
  helper: string;
  text: string;
  mode?: MessageMode;
}

export interface MessageHelperAnswer {
  delivered: 'queued' | 'interrupting' | 'new_run';
  helper: string;
}

export interface StopHelperInput {
  helper: string;
  reason?: string;
}

/** Review all (`POST /v1/runs/:runId/review-all`, `POST /v1/swarms/:swarmId/review-all`). */
export interface ReviewAllAnswer {
  files: Array<{ path: string; nodeId: string; runId: string; decision: 'keep' | 'rewind'; result: 'kept' | 'rewound' | 'conflict' | 'not_found' }>;
  tasks: Array<{ id: string; status: string }>;
}
