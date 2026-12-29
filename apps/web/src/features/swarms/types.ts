/*
 * Runs that start runs (contracts/agent-swarms.md): a lead and the agents it started, as the API
 * serves them. Code and the API call them helpers; screens never do: people read "agents"
 * ("Claude Code started 3 agents"), never helper, swarm or sandbox (./words.ts). Times are ISO
 * 8601 strings, money whole cents.
 */

import type { MessageAboutRead } from "@/lib/api/types";

/** A helper's state ("The MCP tools", Helper). ./words.ts says each the way screens do. */
export type HelperState = "pending" | "queued" | "working" | "needs_person" | "finished" | "failed" | "stopped";

export const HELPER_STATES: readonly HelperState[] = ["pending", "queued", "working", "needs_person", "finished", "failed", "stopped"];

/** Still to start, starting, at work or waiting for its person: Stop applies. */
export const GOING_STATES: readonly HelperState[] = ["pending", "queued", "working", "needs_person"];

export interface MoneyAndMinutes {
  maxCostCents: number;
  maxMinutes: number;
}

/** Where a run goes and who pays (contracts/run-locations.md): keys or a plan, Otterflo's compute or its own. */
export interface PlaceBillingRef {
  model: string;
  compute: string;
}

export interface HelperWhere {
  where: string;
  name: string;
  billing: PlaceBillingRef | null;
}

export interface HelperScope {
  write: string[];
  shared: string[];
}

export type ChecksState = "passing" | "failing" | "pending";

export interface HelperPullRequest {
  number: number;
  /** `open`, `merged` or `closed`. */
  state: string;
  checks: ChecksState | null;
  url?: string | null;
}

/** What is left to review once its run finished: files not kept or rewound, its pull request and checks. */
export interface HelperReview {
  files: number;
  kept: number;
  rewound: number;
  lines: { added: number; removed: number } | null;
  pullRequest: HelperPullRequest | null;
}

/** What its run waits for: a card for its person (with the tool), its place, a sign-in, or a free place in the tree. */
export type HelperWaitingFor =
  | { kind: "approval"; tool: string }
  | { kind: "place"; name: string }
  | { kind: "sign_in"; agent: string }
  | { kind: "slot" };

export interface HelperRunRef {
  id: string;
  status: string;
  attempt: number;
  startedAt: string | null;
  finishedAt: string | null;
}

/** One agent a lead started: its task, its run and how it is doing. */
export interface Helper {
  /** Its task's ID, `DEV-13`: the handle everywhere. */
  helper: string;
  task: { id: string; title: string; path: string; team: string };
  state: HelperState;
  run: HelperRunRef | null;
  agent: { id: string; name: string };
  model: { provider: string; id: string } | null;
  mode: string | null;
  where: HelperWhere | null;
  scope: HelperScope;
  combine: "lead_branch" | "pull_requests" | null;
  slice: MoneyAndMinutes | null;
  spent: { costCents: number; minutes: number } | null;
  progress: { steps: number; lastStep: string | null; lastEventAt: string | null } | null;
  waitingFor: HelperWaitingFor | null;
  review: HelperReview | null;
}

/**
 * An agent the reader can't see: its task is in a team they can't reach (a shared chat's reader
 * outside that team, contracts/agent-swarms.md, "Who sees a helper"). Only its team, and its
 * place in the list.
 */
export interface HiddenHelper {
  hidden: true;
  team: string;
  /** Unique in its list, made by the parser: `hidden-<index>`, or its handle when the API sends one. */
  key: string;
  /** When the API says so; screens never show what it does. */
  state: HelperState | null;
}

export type HelperRow = Helper | HiddenHelper;

export function isHiddenHelper(row: HelperRow): row is HiddenHelper {
  return (row as HiddenHelper).hidden === true;
}

/** A row's key in its list: the handle, or the hidden row's own. */
export function helperKey(row: HelperRow): string {
  return isHiddenHelper(row) ? row.key : row.helper;
}

/** The swarm in a start's or a list's answer: what the pool has left and how many go. */
export interface SwarmSummary {
  id: string;
  left: { costCents: number; minutes: number } | null;
  going: number;
  pending: number;
  total: number;
  limits: { maxPerLead: number; maxAtOnce: number; maxDepth: number } | null;
}

/** `GET /v1/runs/:runId/helpers`: a lead's agents in start order. No agents: an empty list. */
export interface LeadHelpers {
  swarm: SwarmSummary | null;
  helpers: HelperRow[];
}

/** A lead run's `swarm` field (contracts/agent-swarms.md, "REST", Run). */
export interface RunSwarm {
  id: string;
  counts: Record<"pending" | "queued" | "working" | "needsPerson" | "finished" | "failed" | "stopped", number>;
  reservedCents: number;
  reservedMinutes: number;
  spentCents: number;
  spentMinutes: number;
}

/** A helper run's `helper` field: who started it. A chat lead's chat is never named. */
export interface RunHelperOf {
  swarmId: string;
  lead: { runId: string | null; connectionId: string | null; agent: { id: string; name: string }; kind: string | null; taskId: string | null };
  attempt: number;
}

/** A lead waiting for its agents (`helpersWait`): since when, until what (`all` or `any` of them ended), and for which. */
export interface HelpersWait {
  since: string | null;
  until: string | null;
  helpers: string[];
}

/** The fields a run gains as a lead or a helper; older servers send none of them. */
export interface RunSwarmFields {
  parentRunId: string | null;
  rootRunId: string | null;
  depth: number;
  swarmId: string | null;
  helper: RunHelperOf | null;
  swarm: RunSwarm | null;
  helpersWait: HelpersWait | null;
}

/** A start's estimate, computed by the API from the slices and the places ("Where helpers run"). */
export interface SwarmEstimate {
  helpers: number;
  maxCostCents: number;
  maxMinutes: number;
  sandboxMinutes: number;
  places: Array<{ where: string; name: string; billing: PlaceBillingRef | null; helpers: number }>;
  plan: { name: string; sessionsAtOnce: number } | null;
  includedMinutesLeft: number | null;
}

/** One run on a start card, as it would start. */
export interface StartRow {
  title: string;
  agent: { id: string; name: string } | null;
  model: { provider: string; id: string } | null;
  team: string | null;
  scope: HelperScope | null;
  slice: Partial<MoneyAndMinutes> | null;
  where: HelperWhere | null;
  /** A retry of a helper that ended: its handle. */
  retry: string | null;
}

/** The `start_helpers` card: what it would start, with the whole picture ("Approvals"). */
export interface StartCard {
  rows: StartRow[];
  estimate: SwarmEstimate | null;
  /** The lead's own budget, which the agents draw on: "from this run's $5.00 and 60 minutes". */
  pool: MoneyAndMinutes | null;
  /** A private chat starting team tasks: what the team couldn't open, and the team that will see them. */
  privateContext: { used: string[]; team: string | null; text: string | null } | null;
  /** On the person's own plan: the plan's name and its sessions at once, this run's included. */
  plan: { name: string; sessionsAtOnce: number } | null;
  /** Where the runs can't check out a repo: "No repo checkout on Alex's MacBook Pro." */
  notes: string[];
  /** The API's own words for the estimate, when it sends them ("Up to $3.00 and 45 minutes of …"). */
  words: string | null;
}

/** The workspace's limits on runs that start runs (`helpers` in the agent settings, "Limits"). */
export interface HelpersSettings {
  enabled: boolean;
  maxPerLead: number;
  maxAtOnce: number;
  maxDepth: number;
  retries: number;
  routines: { maxPerLead: number; maxAtOnce: number };
  plans: "allowed" | "off";
}

/** Defaults and the most a workspace may set, as the contract's "Limits" table has them. */
export const HELPERS_DEFAULTS: HelpersSettings = {
  enabled: true,
  maxPerLead: 8,
  maxAtOnce: 4,
  maxDepth: 1,
  retries: 2,
  routines: { maxPerLead: 4, maxAtOnce: 2 },
  plans: "allowed",
};

export const HELPERS_MOST = { maxPerLead: 50, maxAtOnce: 16, maxDepth: 2, retries: 5 } as const;

/** The approval's `lead`: the run (or local agent) whose agent asks, for the Inbox's group. */
export interface ApprovalLead {
  runId: string | null;
  connectionId: string | null;
  agent: { id: string; name: string };
  kind: string | null;
  chatId: string | null;
  taskId: string | null;
  title: string | null;
}

// Decision cards ("Asking the person: decision cards") ---------------------------------------------

export interface AskPerson {
  /** The agent's own id for the card: asking again with it replaces the older card. */
  id: string;
  title: string;
  summary: string | null;
  options: Array<{ label: string; primary: boolean }>;
  /** An "Other" field for an answer of the person's own. */
  other: boolean;
  images: Array<{ path: string; alt: string | null }>;
  /** The place it is about, in the shape of what a message is about: a file, and the words in it. */
  about: MessageAboutRead | null;
}

export interface AskToMerge {
  repo: string | null;
  path: string | null;
  number: number;
  headSha: string | null;
  summary: string | null;
  /** What the API read of the pull request; null until it says. */
  pullRequest: {
    title: string;
    url: string | null;
    /** `open`, `merged` or `closed`. */
    state: string;
    checks: ChecksState | null;
    files: number | null;
    lines: { added: number; removed: number } | null;
    /** Why Merge can't go ahead (the head moved, a required check fails); null when it can. */
    blocked: string | null;
    /** Its branches (head into base) and who opened it; null on a card from before they were sent. */
    headBranch: string | null;
    baseBranch: string | null;
    author: string | null;
    /** Its head is in another repo: Otterflo never merges it. */
    fromFork: boolean;
  } | null;
}

// In flight ------------------------------------------------------------------------------------------

/** A lead with the agents it started, for In flight's "Agents at work". */
export interface InFlightLead {
  swarmId: string;
  run: {
    id: string | null;
    agent: { id: string; name: string };
    title: string;
    chatId: string | null;
    taskId: string | null;
    status: string;
    budget: MoneyAndMinutes | null;
  };
  /** A local agent's swarm: on which device. */
  device: string | null;
  spent: { costCents: number; minutes: number } | null;
  helpers: HelperRow[];
}

export interface InFlightPullRequest {
  repo: string;
  /** The repo as this person has it in Code. Null when they don't, and from servers that don't say. */
  mountId: string | null;
  number: number;
  title: string;
  url: string | null;
  checks: ChecksState | null;
  /** Otterflo watches its checks for the person (contracts/github.md, "Watching"). */
  watching: boolean;
  /** The conversation it came from: a chat or a task. */
  from: { kind: "chat" | "task"; id: string; title: string } | null;
}
