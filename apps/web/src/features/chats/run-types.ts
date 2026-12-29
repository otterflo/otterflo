/**
 * Agent runs, their events and approvals, as the product API serves them (contracts/agent-runs.md).
 * Times are ISO 8601 strings.
 */
import { readPluginApproval } from "@/features/plugins/approval";
import type { PluginApproval } from "@/features/plugins/types";
import { reroutedFromEvent, waitingFromEvent } from "@/features/run-locations/place-events";
import type { RunLocationFields } from "@/features/run-locations/types";
import { parseStepAnswer, type StepAnswer } from "@/features/sources/step-answer";
import { type PlanLimit, planLimitOf } from "@/features/machines/plan-limit";
import { parseSwarmEvent, type SwarmRunEvent } from "@/features/swarms/events";
import { parseFollowUp, type FollowUpEvent } from "@/features/swarms/follow-ups";
import { parseRunMessageEvent, type RunMessageEvent } from "./run-messages";
import { parseApprovalLead } from "@/features/swarms/parse";
import { parseDoneAction, type DoneAction } from "@/features/runs/done-actions";
import { parseRunNotice, type RunNotice } from "@/features/runs/run-notice";
import { readRouted, type Effort, type RoutedModel } from "@/lib/effort";
import type { ApprovalLead } from "@/features/swarms/types";
import { readApprovalPlan, readPlanAnswer, readRunMode, type ApprovalPlan, type PlanAnswer } from "./plan";
import { readGitChanges } from "@/features/github/changes/read";
import type { GitChangesEvent } from "@/features/github/changes/types";

/**
 * `waiting_helpers`: a lead whose turn ended while the agents it started work (contracts/agent-swarms.md).
 * Still going, but not at work: it holds no place and takes messages, which wake it.
 */
export type RunStatus = "queued" | "running" | "waiting_approval" | "waiting_helpers" | "finished" | "failed" | "stopped";
/** `fix`: the built-in agent repairing one file that reads as broken (contracts/agent-runs.md, "Fix with agent"). */
export type RunKind = "chat" | "task" | "fix";
export type RunMode = "ask_before_changes" | "accept_edits" | "auto" | "full_access";

export const ACTIVE_RUN_STATUSES: readonly RunStatus[] = ["queued", "running", "waiting_approval"];

/** Queued, running or waiting for an approval: the agent may still act. */
export function isActiveRunStatus(status: string | null | undefined): boolean {
  return (ACTIVE_RUN_STATUSES as readonly string[]).includes(status ?? "");
}

/** A person, as shown next to a run or an approval. */
export interface PersonRef {
  userId: string;
  name: string;
}

export interface RunAgent {
  id: string;
  name: string;
  /** `otterflo` for the built-in agent; coding agents name their own harness. */
  harness: string;
}

export interface ModelRef {
  provider: string;
  id: string;
}

export interface RunUsage {
  inputTokens: number;
  outputTokens: number;
  /** Null when the model has no price in the runner's price table. */
  costCents: number | null;
}

/** One file a run changed. */
export interface RunFileChange {
  nodeId: string;
  /** As `changedFiles` has it, or where the file is now when that differs. */
  path: string;
  /** The run's last version of it. */
  version: number;
  /** The version before the run's first save. 0: the run made the file. */
  baseVersion: number;
  /** Lines from the one to the other. Null: not text, or too large to compare. */
  added: number | null;
  removed: number | null;
}

export interface RunFileChanges {
  files: RunFileChange[];
  /** The listed files together. Null: none of them was counted. */
  added: number | null;
  removed: number | null;
  countedAt: string;
}

/** With where it is, why it isn't where it was sent, and what it waits for (contracts/run-locations.md). */
export interface Run extends RunLocationFields {
  id: string;
  workspaceId: string;
  kind: RunKind;
  chatId: string | null;
  taskId: string | null;
  agent: RunAgent;
  model: ModelRef;
  /** The person the run acts for. */
  startedBy: PersonRef;
  status: RunStatus;
  mode: RunMode;
  budget: { maxCostCents: number; maxMinutes: number };
  usage: RunUsage;
  /** Where it runs; `runnerId` with `kind: "runner"`, for a run sent to a remote runner (`where: "runner:<id>"`). */
  /**
   * `runnerId` for a remote runner or a Mac; `name` for a Mac: the name it had when the run started;
   * `plan` for a Mac: the words shown instead of a cost ("Your OpenAI API key"), fixed at its start.
   */
  sandbox: { kind: string; runnerId?: string; name?: string; plan?: string } | null;
  summary: string | null;
  error: string | null;
  changedFiles: string[];
  /**
   * What it changed in each file this reader can open, counted once the run ended. Null while it
   * goes, for the moment until it is counted, for a run from before counting, and when no file of
   * it can be opened from here: the answer never says which. Older servers leave it out.
   */
  fileChanges?: RunFileChanges | null;
  conflicts: string[];
  /** An owner or admin looking at someone else's chat run: no summary, files or events. */
  contentHidden: boolean;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** A fix run's file; null for other runs, and when the run's content is hidden. Older servers leave it out. */
  path?: string | null;
  /**
   * The routine and its firing that started the run (contracts/routines.md), or null. A routine's
   * run is an ordinary chat or task run acting for the routine's owner. Older servers leave them out.
   */
  routineId?: string | null;
  firingId?: string | null;
  /** How hard the agent thinks (contracts/model-routing.md, "Effort"). Older servers leave it out. */
  effort?: Effort;
  /** The run is on Auto: `model` is its first model, and `model.routed` events say where each call went. */
  auto?: boolean;
  /**
   * Plan first (./plan.ts): the run researches without changing anything until a person approves
   * its plan, then works in `mode`. `planStatus` is `planning` until then, `approved` after, null
   * when it isn't plan first. Older servers leave them out.
   */
  planFirst?: boolean;
  planStatus?: "planning" | "approved" | null;
  /** `ask`: every change asks first in this run (contracts/agent-runs.md, "Ask"). Null for Auto; older servers leave it out. */
  permissionMode?: "ask" | null;
}

export type ApprovalStatus = "pending" | "allowed" | "denied" | "canceled" | "expired";
export type ApprovalDecision = "allow_once" | "always_allow" | "deny";

export interface Approval {
  id: string;
  runId: string;
  /** The rule key, such as `write_file` or `shell`. */
  tool: string;
  /** Short and plain: "Save plan.md". */
  title: string;
  /** One plain sentence: "Otterflo wants to save /General/plan.md." */
  details: string;
  /** The tool input with secrets removed, up to 64 KiB of it. */
  input: Record<string, unknown>;
  /**
   * The input was too long and was cut: what the card shows isn't all the agent would send. The
   * API says so inside `input` (`input.inputTruncated`); `parseApproval` sets it here too.
   */
  inputTruncated?: boolean;
  /** The person the run acts for: only they can answer. */
  requestedFor: PersonRef;
  createdAt: string;
  status: ApprovalStatus;
  decision: ApprovalDecision | null;
  message: string | null;
  decidedAt: string | null;
  /** Set when the MCP server holds the call: after this the approval expires. */
  expiresAt: string | null;
  /**
   * Where the run came from, for the Inbox. `permissionMode`: `ask` for a run in Ask, where the API
   * sends it. `title`: its chat's or task's, as it is now; null when it has none, or the reader can't open it any more.
   */
  run?: { kind: RunKind; chatId: string | null; taskId: string | null; agent: { id: string; name: string }; permissionMode?: "ask" | null; title?: string | null };
  /**
   * A local session's card (an agent signed in on someone's machine, no run): which agent asks,
   * on which device, "Claude Code on Alex's Mac" (contracts/agents-anywhere.md, "Attribution").
   */
  agent?: { id: string | null; name: string; device: string | null } | null;
  /**
   * In a shared chat: a card the reader can't see, because its run used a folder they can't open
   * (contracts/chat-sharing.md). It comes without `tool`, `title`, `details` or `input` (empty
   * here); who it waits for, its status and its answer stay.
   */
  hidden?: boolean;
  /** The folders a hidden card's run used, by name. */
  sources?: string[];
  /** The data sources a hidden card's run queried as an audience more open than the reader's, by name. */
  dataSources?: string[];
  /** The app accounts a hidden card's run used that the reader couldn't use, by handle. */
  plugins?: string[];
  /**
   * A write to an app account (contracts/plugins.md, "Approval cards for writes"): what goes out,
   * shown with everything that goes out. Null on other cards.
   */
  plugin?: PluginApproval | null;
  /** A card an agent asks that a lead started: the lead, for the Inbox's group (contracts/agent-swarms.md, "Approvals"). */
  lead?: ApprovalLead | null;
  /** What a `start_helpers` card would start, as the API read the call, and its estimate (features/swarms/parse.ts). */
  start?: unknown;
  estimate?: unknown;
  /** What an `ask_to_merge` card's pull request is now: its title, checks, files and lines. */
  pullRequest?: unknown;
  /** A plan the agent proposes (`propose_plan`, ./plan.ts): its steps, the mode after, and its answer. Null on other cards. */
  plan?: ApprovalPlan | null;
  /**
   * What it would give a routine more of (contracts/routines.md, "A routine's own rules"): `title` and
   * `details` say it in words. It asks every time. `id` is null for a new routine with a name there is already.
   */
  routine?: { id: string | null; raises: string[] } | null;
  /** A write to an app account: what became of it. Null on other cards, and once nobody knows any more (90 days). */
  outcome?: ApprovalOutcome | null;
}

/**
 * What became of a write (contracts/plugins.md, "What became of it"). A yes alone doesn't say that
 * it went out: `sending` is on its way, `partly` some of it was, and `reason` is one plain sentence why not.
 */
export interface ApprovalOutcome {
  state: "waiting" | "sending" | "sent" | "partly" | "failed" | "denied" | "expired" | "canceled";
  /** Since when it is so. */
  at: string;
  reason: string | null;
  /** Only the answer is missing (`failed`, `partly`): it may have gone out, so nobody should be told that it didn't. */
  unsure?: true;
}

export type StepStatus = "ok" | "error" | "denied";

/** One item of the agent's plan (`plan.updated`), with ACP's statuses. */
export interface PlanEntry {
  content: string;
  status: "pending" | "in_progress" | "completed";
}

/**
 * The server-sent events of a run, with their `seq`, and `at`, when it happened (ms): the event's
 * own time when the server sends one, else when this tab read it (run-stream.ts). In a shared
 * chat, parts that came from a
 * folder the reader can't open, or from a data source queried as an audience more open than
 * theirs, or from an app account they couldn't use, arrive redacted (contracts/chat-sharing.md,
 * "Hidden parts"): `hidden` lists the folders, `hiddenDataSources` the data sources and
 * `hiddenPlugins` the accounts, in place of the text, title or summary. A part hidden by data
 * sources or accounts alone has `hidden: []`.
 */
export type RunEvent = (
  | { type: "run.started"; seq: number; run: Run | null }
  | { type: "message.delta"; seq: number; text: string; hidden?: string[]; hiddenDataSources?: string[]; hiddenPlugins?: string[] }
  /** The agent's thinking as it streams. Hidden where its text would be (contracts/chat-sharing.md). */
  | { type: "thought.delta"; seq: number; text: string; hidden?: string[]; hiddenDataSources?: string[]; hiddenPlugins?: string[] }
  /** The agent's whole plan, each time it changes; `hidden` where its text would be, with no entries. */
  | { type: "plan.updated"; seq: number; entries: PlanEntry[]; hidden?: string[] }
  | {
      type: "message.completed";
      seq: number;
      messageId: string | null;
      text: string;
      hidden?: string[];
      hiddenDataSources?: string[];
      hiddenPlugins?: string[];
    }
  | {
      type: "step.started";
      seq: number;
      stepId: string;
      tool: { name: string; server: string };
      title: string;
      /** The workspace paths it acts on (`/Marketing/brand.md`), when the runner sent them: only those the reader can open. */
      paths?: string[];
      /** The tool's input, when a server sends it (shown in the step's details). */
      input?: Record<string, unknown>;
      /** The step it runs inside: a script's call (the built-in agent's code mode). The run view folds it under that step. */
      parentStepId?: string;
      /** The folder, data source or app account the step used, by name, when it is hidden from this reader. */
      hidden?: string;
      /** What `hidden` names: a folder (`source`), a data source (`dataSource`) or an app account (`plugin`). */
      hiddenKind?: HiddenKind;
    }
  | {
      type: "step.finished";
      seq: number;
      stepId: string;
      status: StepStatus;
      summary: string;
      /** A chat's `query_source` or `describe_source` step: what it returned, masked for the run's person. */
      answer?: StepAnswer;
      /** The workspace paths it acted on, as known when it ended. */
      paths?: string[];
      /** The step is hidden from this reader after all: the folder or data source, by name, as on `step.started`. */
      hidden?: string;
      hiddenKind?: HiddenKind;
    }
  | { type: "approval.requested"; seq: number; approval: Approval }
  | {
      type: "approval.resolved";
      seq: number;
      approvalId: string;
      /**
       * `waiting`: a write to an app account nobody answered while its call was held. The card stays
       * pending (`plugin.waiting`) and the run goes on (contracts/plugins.md, "Waiting actions").
       */
      status: "allowed" | "denied" | "expired" | "canceled" | "waiting";
      decision: ApprovalDecision | null;
      by: PersonRef | null;
      /** The newer card that took its place, with `canceled` (contracts/plugins.md, "Changing a card that waits"). */
      replacedBy?: string;
      /** What the person said with the answer: a denial's reason. */
      message: string | null;
      /** A plan card's answer (./plan.ts). */
      planAnswer?: PlanAnswer;
    }
  /** Its plan was approved: the run left planning, and works in `mode` from now on (./plan.ts). */
  | { type: "run.plan_approved"; seq: number; mode: RunMode | null; by: PersonRef | null }
  | {
      type: "run.finished";
      seq: number;
      status: "finished" | "stopped";
      summary: string | null;
      usage: RunUsage | null;
      changedFiles: string[];
      conflicts: string[];
      /** In a shared chat: the run used these folders, which the reader can't open; `summary` is null. */
      hidden?: string[];
      hiddenDataSources?: string[];
      hiddenPlugins?: string[];
    }
  | {
      type: "run.failed";
      seq: number;
      /** Null when it is hidden from the reader (`hidden`). */
      error: string | null;
      summary: string | null;
      usage: RunUsage | null;
      changedFiles: string[];
      conflicts: string[];
      /** A run on the person's own Claude plan that hit its limit: which window, and when it resets. */
      planLimit?: PlanLimit | null;
      hidden?: string[];
      hiddenDataSources?: string[];
      hiddenPlugins?: string[];
    }
  | { type: "run.stopped"; seq: number; by: PersonRef | null }
  /** It waits for an away place (contracts/run-locations.md, "Fields and events"). */
  | { type: "run.waiting"; seq: number; waiting: NonNullable<RunLocationFields["waiting"]> }
  /** It was placed again before it started: where it is now, and why. */
  | { type: "run.rerouted"; seq: number; location: NonNullable<RunLocationFields["location"]>; fallback: NonNullable<RunLocationFields["fallback"]> }
  /** A lead and the agents it started: `helper.*`, `run.waiting_helpers`, `run.woken` (features/swarms/events.ts). */
  | SwarmRunEvent
  /** On a helper's events: a message from its lead (features/swarms/follow-ups.ts). */
  | FollowUpEvent
  /** A person's message sent while the run worked: taken, delivered or taken back (./run-messages.ts). */
  | RunMessageEvent
  /** Something the agent did on its own that can be undone: a restore, a task, a Guide (features/runs/done-actions.ts). */
  | { type: "action.done"; seq: number; action: DoneAction }
  /** An Auto run's model call went to another model or thinking level (contracts/model-routing.md, "In the run view"). */
  | { type: "model.routed"; seq: number; routed: RoutedModel }
  /** The API's: why a run that would have had repo checkouts got none (features/runs/run-notice.ts). */
  | { type: "run.notice"; seq: number; notice: RunNotice }
  /** A turn's changes in one repo were saved (contracts/git-changes.md, "Events"): G1's summary under the answer. */
  | { type: "git.changes"; seq: number; changes: GitChangesEvent }
) & { at?: number };

/**
 * Why a part of a shared chat is hidden: a folder the reader can't open, a data source, or an app
 * account they couldn't use (`plugin`). A step whose place Otterflo couldn't tell (`unplaced`)
 * counts as every folder (or account), fail closed, and names none.
 */
export type HiddenKind = "folder" | "dataSource" | "plugin" | "unplaced";

export type RunEventType = RunEvent["type"];

/** After these a run sends nothing more, and its stream ends. */
export const FINAL_EVENT_TYPES: readonly RunEventType[] = ["run.finished", "run.failed"];

type Data = Record<string, unknown>;

const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
/** The folders (or data sources) a hidden part came from. */
const sources = (value: unknown): string[] => strings(value).filter((name) => name.trim() !== "");

/** At most this many paths on a step, as the API keeps them. */
const MAX_STEP_PATHS = 64;

/** A step's `paths`: absolute workspace paths, each once; nothing when the event has no list. */
function stepPaths(value: unknown): { paths?: string[] } {
  if (!Array.isArray(value)) return {};
  return { paths: [...new Set(strings(value).filter((path) => path.startsWith("/") && !/[\0\r\n]/.test(path)))].slice(0, MAX_STEP_PATHS) };
}

/** A step's `input`, when it has one: an object, not a list. */
function stepInput(value: unknown): { input?: Record<string, unknown> } {
  return value && typeof value === "object" && !Array.isArray(value) ? { input: value as Record<string, unknown> } : {};
}

/** When an event happened, in ms: its `at` (ISO 8601 or ms), when the server sends one. */
function eventTime(value: unknown): number | null {
  const ms = typeof value === "number" ? value : typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(ms) && ms > 0 ? ms : null;
}

const PLAN_STATUSES: readonly PlanEntry["status"][] = ["pending", "in_progress", "completed"];

/** `plan.updated`'s entries: each `{ content, status }` with words in it; any other status reads as pending. */
export function parsePlanEntries(value: unknown): PlanEntry[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): PlanEntry[] => {
    if (!item || typeof item !== "object") return [];
    const data = item as Data;
    const content = str(data.content)?.trim();
    if (!content) return [];
    return [{ content, status: PLAN_STATUSES.find((each) => each === data.status) ?? "pending" }];
  });
}

/** A hidden part's places: its folders (`sources`), data sources (`dataSources`) and app accounts (`plugins`). */
function hiddenParts(data: Data): { hidden: string[]; hiddenDataSources?: string[]; hiddenPlugins?: string[] } {
  const dataSources = sources(data.dataSources);
  const plugins = sources(data.plugins);
  return {
    hidden: sources(data.sources),
    ...(dataSources.length ? { hiddenDataSources: dataSources } : {}),
    ...(plugins.length ? { hiddenPlugins: plugins } : {}),
  };
}

/** What hides a step: a folder (`source`), else a data source (`dataSource`), else an app account (`plugin`); an unnamed one is a folder. */
function hiddenStep(data: Data): { hidden: string; hiddenKind: HiddenKind } {
  if (data.unplaced === true) return { hidden: "", hiddenKind: "unplaced" };
  const folder = str(data.source);
  if (folder || (!str(data.dataSource) && !str(data.plugin))) return { hidden: folder ?? "", hiddenKind: "folder" };
  const dataSource = str(data.dataSource);
  return dataSource ? { hidden: dataSource, hiddenKind: "dataSource" } : { hidden: str(data.plugin) ?? "", hiddenKind: "plugin" };
}

function person(value: unknown): PersonRef | null {
  if (!value || typeof value !== "object") return null;
  const { userId, name } = value as Data;
  return typeof userId === "string" ? { userId, name: typeof name === "string" ? name : "" } : null;
}

function usage(value: unknown): RunUsage | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Data;
  const count = (item: unknown) => (typeof item === "number" && Number.isFinite(item) && item > 0 ? item : 0);
  const cost = data.costCents;
  return {
    inputTokens: count(data.inputTokens),
    outputTokens: count(data.outputTokens),
    costCents: typeof cost === "number" && Number.isFinite(cost) ? cost : null,
  };
}

/**
 * An approval as the API sends it, in a run's events or from the approvals list. When the API had
 * to cut the input it marks `input.inputTruncated` (contracts/agent-runs.md, "Approvals"); the
 * approval then carries `inputTruncated: true` itself, which `canAllow` and the cards read.
 * A card hidden from the reader (`hidden: true`, no tool, title, details or input) is kept as
 * hidden, never dropped. Null when it has no id, or no tool while it isn't hidden.
 */
export function parseApproval(value: unknown): Approval | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Data;
  const id = str(data.id);
  const hidden = data.hidden === true;
  const tool = hidden ? "" : str(data.tool);
  if (!id || tool === null || (!hidden && !tool)) return null;
  const status = str(data.status);
  const input = !hidden && data.input && typeof data.input === "object" && !Array.isArray(data.input) ? (data.input as Data) : {};
  const truncated = input.inputTruncated === true || data.inputTruncated === true;
  return {
    id,
    runId: str(data.runId) ?? "",
    tool,
    title: hidden ? "" : str(data.title) || tool,
    details: hidden ? "" : (str(data.details) ?? ""),
    input,
    ...(truncated ? { inputTruncated: true } : {}),
    ...(hidden
      ? {
          hidden: true,
          sources: sources(data.sources),
          ...(sources(data.dataSources).length ? { dataSources: sources(data.dataSources) } : {}),
          ...(sources(data.plugins).length ? { plugins: sources(data.plugins) } : {}),
        }
      : {}),
    requestedFor: person(data.requestedFor) ?? { userId: "", name: "" },
    createdAt: str(data.createdAt) ?? "",
    status: (["pending", "allowed", "denied", "canceled", "expired"].includes(status ?? "") ? status : "pending") as ApprovalStatus,
    decision: (["allow_once", "always_allow", "deny"].includes(str(data.decision) ?? "") ? data.decision : null) as ApprovalDecision | null,
    message: str(data.message),
    decidedAt: str(data.decidedAt),
    expiresAt: str(data.expiresAt),
    run: data.run && typeof data.run === "object" ? (data.run as Approval["run"]) : undefined,
    ...(data.agent && typeof data.agent === "object" && str((data.agent as Data).name)
      ? { agent: { id: str((data.agent as Data).id), name: str((data.agent as Data).name)!, device: str((data.agent as Data).device) } }
      : {}),
    ...(hidden ? {} : withPlugin(data.plugin)),
    ...withSwarmFields(data, hidden),
    ...(hidden ? {} : withPlan(data.plan)),
    ...(hidden ? {} : withRoutine(data.routine)),
    ...(hidden ? {} : withOutcome(data.outcome)),
  };
}

const OUTCOMES: ReadonlySet<string> = new Set(["waiting", "sending", "sent", "partly", "failed", "denied", "expired", "canceled"]);

function withOutcome(value: unknown): Pick<Approval, "outcome"> {
  if (!value || typeof value !== "object") return {};
  const { state, at, reason, unsure } = value as Data;
  if (typeof state !== "string" || !OUTCOMES.has(state)) return {};
  return { outcome: { state: state as ApprovalOutcome["state"], at: str(at) ?? "", reason: str(reason), ...(unsure === true ? { unsure } : {}) } };
}

/** A plan card's plan (./plan.ts); never on a card hidden from the reader. */
function withPlan(value: unknown): { plan?: ApprovalPlan } {
  const plan = readApprovalPlan(value);
  return plan ? { plan } : {};
}

/** What a card would give a routine more of; never on a card hidden from the reader. */
function withRoutine(value: unknown): { routine?: NonNullable<Approval["routine"]> } {
  if (!value || typeof value !== "object") return {};
  const { id, raises } = value as Data;
  return { routine: { id: str(id), raises: Array.isArray(raises) ? raises.filter((raise): raise is string => typeof raise === "string") : [] } };
}

/** A lead's agent's card: its lead; a start card's and a merge card's own reading (features/swarms). */
function withSwarmFields(data: Data, hidden: boolean): Pick<Approval, "lead" | "start" | "estimate" | "pullRequest"> {
  const lead = parseApprovalLead(data.lead);
  if (hidden) return lead ? { lead } : {};
  return {
    ...(lead ? { lead } : {}),
    ...(data.start && typeof data.start === "object" ? { start: data.start } : {}),
    ...(data.estimate && typeof data.estimate === "object" ? { estimate: data.estimate } : {}),
    ...(data.pullRequest && typeof data.pullRequest === "object" ? { pullRequest: data.pullRequest } : {}),
  };
}

function withPlugin(value: unknown): { plugin?: PluginApproval } {
  const plugin = readPluginApproval(value);
  return plugin ? { plugin } : {};
}

/** The approvals list as `parseApproval` reads each one, leaving out any it can't read. */
export function parseApprovals(value: unknown): Approval[] {
  if (!Array.isArray(value)) return [];
  return value.map(parseApproval).filter((item): item is Approval => item !== null);
}

/**
 * A server-sent event as a typed run event, or null when its name is unknown or its data is not
 * what the contract says. Fields the client doesn't need are dropped.
 */
export function parseRunEvent(type: string, raw: unknown): RunEvent | null {
  const event = parseEvent(type, raw);
  if (!event) return null;
  const at = eventTime((raw as Data).at);
  return at === null ? event : { ...event, at };
}

function parseEvent(type: string, raw: unknown): RunEvent | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const data = raw as Data;
  const seq = typeof data.seq === "number" && Number.isInteger(data.seq) ? data.seq : null;
  if (seq === null) return null;
  switch (type) {
    case "run.started":
      return { type, seq, run: data.run && typeof data.run === "object" ? (data.run as Run) : null };
    case "message.delta": {
      if (data.hidden === true) return { type, seq, text: "", ...hiddenParts(data) };
      const text = str(data.text);
      return text === null ? null : { type, seq, text };
    }
    case "thought.delta": {
      if (data.hidden === true) return { type, seq, text: "", ...hiddenParts(data) };
      const text = str(data.text);
      return text === null ? null : { type, seq, text };
    }
    case "plan.updated":
      // A hidden plan says nothing of what is on it.
      if (data.hidden === true) return { type, seq, entries: [], hidden: hiddenParts(data).hidden };
      return Array.isArray(data.entries) ? { type, seq, entries: parsePlanEntries(data.entries) } : null;
    case "message.completed": {
      if (data.hidden === true) return { type, seq, messageId: str(data.messageId), text: "", ...hiddenParts(data) };
      const text = str(data.text);
      return text === null ? null : { type, seq, messageId: str(data.messageId), text };
    }
    case "step.started": {
      const stepId = str(data.stepId);
      if (stepId && data.hidden === true) return { type, seq, stepId, tool: { name: "", server: "" }, title: "", ...hiddenStep(data) };
      const tool = data.tool && typeof data.tool === "object" ? (data.tool as Data) : {};
      const name = str(tool.name);
      if (!stepId || !name) return null;
      const parentStepId = str(data.parentStepId);
      return {
        type,
        seq,
        stepId,
        tool: { name, server: str(tool.server) ?? "otterflo" },
        title: str(data.title) || name,
        ...stepPaths(data.paths),
        ...stepInput(data.input),
        ...(parentStepId ? { parentStepId } : {}),
      };
    }
    case "step.finished": {
      const stepId = str(data.stepId);
      const status = str(data.status);
      if (!stepId) return null;
      if (data.hidden === true) {
        // A redacted step may finish without saying how; it simply stops running. It never has an answer.
        return { type, seq, stepId, status: status === "error" || status === "denied" ? status : "ok", summary: "", ...hiddenStep(data) };
      }
      if (status !== "ok" && status !== "error" && status !== "denied") return null;
      const answer = parseStepAnswer(data.answer);
      return { type, seq, stepId, status, summary: str(data.summary) ?? "", ...(answer ? { answer } : {}), ...stepPaths(data.paths) };
    }
    case "approval.requested": {
      const parsed = parseApproval(data.approval);
      return parsed ? { type, seq, approval: parsed } : null;
    }
    case "approval.resolved": {
      const approvalId = str(data.approvalId);
      if (!approvalId) return null;
      const decision = str(data.decision);
      const status = str(data.status);
      // `waiting` comes with no decision: the card stays pending, past its call's hold.
      const resolved: "allowed" | "denied" | "expired" | "canceled" | "waiting" =
        status === "expired" || status === "denied" || status === "allowed" || status === "canceled" || status === "waiting"
          ? status
          : decision === "deny"
            ? "denied"
            : "allowed";
      const planAnswer = readPlanAnswer(data.planAnswer);
      const replacedBy = resolved === "canceled" ? str(data.replacedBy) : null;
      return {
        type,
        seq,
        approvalId,
        status: resolved,
        decision: decision === "allow_once" || decision === "always_allow" || decision === "deny" ? decision : null,
        by: person(data.by),
        message: str(data.message)?.trim() || null,
        ...(planAnswer ? { planAnswer } : {}),
        ...(replacedBy ? { replacedBy } : {}),
      };
    }
    case "run.plan_approved":
      return { type, seq, mode: readRunMode(data.mode), by: person(data.by) };
    case "run.finished":
      return {
        type,
        seq,
        status: data.status === "stopped" ? "stopped" : "finished",
        summary: data.hidden === true ? null : str(data.summary),
        usage: usage(data.usage),
        changedFiles: strings(data.changedFiles),
        conflicts: strings(data.conflicts),
        ...(data.hidden === true ? hiddenParts(data) : {}),
      };
    case "run.failed":
      return {
        type,
        seq,
        // A hidden end has no error to show; one that isn't hidden always says something.
        error: data.hidden === true ? null : str(data.error) || "The run failed.",
        summary: data.hidden === true ? null : str(data.summary),
        usage: usage(data.usage),
        changedFiles: strings(data.changedFiles),
        conflicts: strings(data.conflicts),
        planLimit: data.hidden === true ? null : planLimitOf(data),
        ...(data.hidden === true ? hiddenParts(data) : {}),
      };
    case "run.stopped":
      return { type, seq, by: person(data.by) };
    case "run.waiting": {
      const waiting = waitingFromEvent(data);
      return waiting ? { type, seq, waiting } : null;
    }
    case "run.rerouted": {
      const rerouted = reroutedFromEvent(data);
      return rerouted ? { type, seq, ...rerouted } : null;
    }
    case "run.follow_up":
      return parseFollowUp(seq, data);
    case "message.queued":
    case "message.delivered":
    case "message.removed":
      return parseRunMessageEvent(type, seq, data);
    case "action.done": {
      const action = parseDoneAction(seq, data);
      return action ? { type, seq, action } : null;
    }
    case "model.routed": {
      const routed = readRouted(data);
      return routed ? { type, seq, routed } : null;
    }
    case "run.notice": {
      const notice = parseRunNotice(data);
      return notice ? { type, seq, notice } : null;
    }
    case "git.changes": {
      const changes = readGitChanges(data);
      return changes ? { type, seq, changes } : null;
    }
    default:
      return parseSwarmEvent(type, seq, data);
  }
}
