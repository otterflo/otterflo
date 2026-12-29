import { firstName, usageLine } from "./format";
import type { RunStreamStatus } from "./run-stream";
import type { StepAnswer } from "@/features/sources/step-answer";
import {
  isActiveRunStatus,
  type Approval,
  type ApprovalDecision,
  type PersonRef,
  type Run,
  type RunEvent,
  type RunStatus,
  type RunUsage,
  type HiddenKind,
  type PlanEntry,
  type StepStatus,
} from "./run-types";
import { withPlaceKept } from "@/features/run-locations/place-events";
import type { PlanLimit } from "@/features/machines/plan-limit";
import { applySwarmEvent, type SwarmLive } from "@/features/swarms/events";
import { followUpBlock, type FollowUpBlock } from "@/features/swarms/follow-ups";
import { runMessageBlock, type DeliveryStates, type RunMessageBlock } from "./run-messages";
import type { DoneAction } from "@/features/runs/done-actions";
import type { RunNotice } from "@/features/runs/run-notice";
import { stepKind } from "@otterflo/agent-registry/step-names";
import type { RoutedModel } from "@/lib/effort";
import type { GitChangesEvent } from "@/features/github/changes/types";

/**
 * One run as the chat shows it, built from its events: what the agent wrote, its
 * tool steps grouped into lists, approval cards where it stopped to ask, and how it ended.
 * Plain data, rebuilt immutably on each event, so React can compare snapshots.
 */

export interface StepView {
  stepId: string;
  tool: { name: string; server: string };
  /** Short and plain: "Read Q4 roadmap.md". */
  title: string;
  /** `interrupted`: the run ended while the step ran (stopped or failed). */
  status: "running" | StepStatus | "interrupted";
  /** "Saved version 3", "12 cells", the error, or "Denied: …". */
  summary: string | null;
  /** In a shared chat: the folder (or data source) this step used, which the reader can't see. */
  hidden?: string;
  /** What `hidden` names: a folder, or a data source queried as a more open audience. */
  hiddenKind?: HiddenKind;
  /** A chat's `query_source` or `describe_source` step: what it returned, as the reader may see it. */
  answer?: StepAnswer;
  /** The workspace paths it acted on, when the runner said (only those the reader can open). */
  paths?: string[];
  /** The tool's input, when the server sent it: for the step's details. */
  input?: Record<string, unknown>;
  /** The step it runs inside (a script's call): it folds under that step (./work-lines.ts). */
  parentStepId?: string;
  /** What it saved, once its run said (generate_image's `action.done`): its name says that, never its input's saveTo. */
  saved?: { path: string; mediaType: string | null };
}

/** The agent's thinking between two other things it did (`thought.delta`), as one block. */
export interface ThoughtBlock {
  kind: "thought";
  key: string;
  text: string;
  /** When its first and last parts came (ms), when known: "Thought for 4s". */
  startedAt: number | null;
  endedAt: number | null;
  /** Something else came after it: the agent stopped thinking. */
  done: boolean;
  /** In a shared chat: the folders its thinking drew on, which the reader can't open (no text then). */
  hidden?: string[];
  hiddenDataSources?: string[];
  hiddenPlugins?: string[];
}

export type RunBlock =
  | {
      kind: "text";
      key: string;
      text: string;
      completed: boolean;
      messageId: string | null;
      /** In a shared chat: the folders this text drew on, which the reader can't open. */
      hidden?: string[];
      /** And the data sources it drew on, queried as an audience more open than the reader's. */
      hiddenDataSources?: string[];
      /** And the app accounts it drew on, which the reader couldn't use. */
      hiddenPlugins?: string[];
    }
  | { kind: "steps"; key: string; steps: StepView[] }
  | { kind: "approval"; key: string; approvalId: string }
  /** On a helper's session: a message from its lead (`run.follow_up`). */
  | FollowUpBlock
  /** A person's message sent while the run worked, where the agent got it (`message.delivered`). */
  | RunMessageBlock
  | ThoughtBlock
  /** Something the agent did on its own that can be undone (`action.done`): its own line, with Undo. */
  | { kind: "done"; key: string; action: DoneAction }
  /** An Auto run's calls went to another model or thinking level (`model.routed`): a quiet line. */
  | { kind: "routed"; key: string; routed: RoutedModel };

export interface RunState {
  runId: string;
  /** From `run.started` or `GET /v1/runs/:runId`. */
  run: Run | null;
  /** Null until the run or one of its events says. */
  status: RunStatus | null;
  /** The last event applied: the stream reconnects with `?since=` this. */
  lastSeq: number;
  blocks: RunBlock[];
  approvals: Readonly<Record<string, Approval>>;
  /** Who answered each approval (null when it expired or was canceled). */
  decidedBy: Readonly<Record<string, PersonRef | null>>;
  /** The running step each approval holds, for its "Waiting for you" row. */
  stepApproval: Readonly<Record<string, string>>;
  /** The agent's plan as it last said (`plan.updated`); null before one, or when it is hidden from the reader. */
  plan: readonly PlanEntry[] | null;
  summary: string | null;
  error: string | null;
  /** A run on the person's own Claude plan that hit its limit (`run.failed`'s `planLimit`). */
  planLimit: PlanLimit | null;
  usage: RunUsage | null;
  changedFiles: string[];
  conflicts: string[];
  /** Who stopped the run (`run.stopped`). */
  stoppedBy: PersonRef | null;
  /**
   * In a shared chat: the run used these folders, which the reader can't open, so its summary and
   * error don't reach them (`run.finished` / `run.failed` with `hidden`). Null otherwise.
   */
  endHidden: string[] | null;
  /** The data sources that keep the summary and error from this reader, when `endHidden` is set. */
  endHiddenDataSources: string[] | null;
  /** The app accounts that do, when `endHidden` is set. */
  endHiddenPlugins: string[] | null;
  /** The run's last event (`run.finished` or `run.failed`) was applied. */
  ended: boolean;
  /** Set by the store: how its event stream is doing. */
  stream: RunStreamStatus;
  /** Set by the store: 403 on the events, someone else's chat run seen by an owner or admin. */
  hidden: boolean;
  /** Set by the store: Stop was pressed and the API hasn't confirmed it yet. */
  stopping: boolean;
  /** Set by the store: answers on their way to the API, by approval id. */
  deciding: Readonly<Record<string, ApprovalDecision>>;
  /** A lead: the agents it started, as its own events said (features/swarms/events.ts). */
  swarm?: SwarmLive;
  /** The messages people sent while it worked, by id, as its events said (`message.*`). */
  deliveries?: DeliveryStates;
  /** Why it got no repo checkouts, as its last `run.notice` said: shown before its work. */
  notice?: RunNotice | null;
  /**
   * What each turn changed in each repo, as its `git.changes` events said (contracts/git-changes.md):
   * G1's summary under the answer. A turn's repo said again (a retried report) replaces it.
   */
  gitChanges?: readonly GitChangesEvent[];
}

export function emptyRunState(runId: string): RunState {
  return {
    runId,
    run: null,
    status: null,
    lastSeq: 0,
    blocks: [],
    approvals: {},
    decidedBy: {},
    stepApproval: {},
    plan: null,
    summary: null,
    error: null,
    planLimit: null,
    usage: null,
    changedFiles: [],
    conflicts: [],
    stoppedBy: null,
    endHidden: null,
    endHiddenDataSources: null,
    endHiddenPlugins: null,
    ended: false,
    stream: "idle",
    hidden: false,
    stopping: false,
    deciding: {},
  };
}

/** Queued, then working (running or waiting), then ended. Status only moves forward. */
function rank(status: RunStatus | null): number {
  if (status === null) return -1;
  if (status === "queued") return 0;
  if (status === "running" || status === "waiting_approval" || status === "waiting_helpers") return 1;
  return 2;
}

export function isTerminalStatus(status: RunStatus | null): boolean {
  return rank(status) === 2;
}

/** Fills in what `GET /v1/runs/:runId` knows. Events win; the run fills the gaps. */
export function withRun(state: RunState, run: Run): RunState {
  // A list of runs doesn't carry what each changed: what an earlier answer said of it stays.
  const counted = run.fileChanges === undefined ? state.run?.fileChanges : undefined;
  const next: RunState = { ...state, run: counted ? { ...run, fileChanges: counted } : run, hidden: state.hidden || run.contentHidden };
  const runRank = rank(run.status);
  const stateRank = rank(state.status);
  if (runRank > stateRank || (runRank === stateRank && state.lastSeq === 0)) next.status = run.status;
  if (isTerminalStatus(run.status) && !state.ended) {
    next.summary = state.summary ?? run.summary;
    next.error = state.error ?? run.error;
    next.usage = state.usage ?? run.usage;
    if (state.changedFiles.length === 0) next.changedFiles = run.changedFiles;
    if (state.conflicts.length === 0) next.conflicts = run.conflicts;
    // With no events to come (hidden, or nothing stored), the run itself says it ended.
    if (state.hidden || run.contentHidden) next.ended = true;
  }
  if (state.ended && state.usage === null) next.usage = run.usage;
  return next;
}

function union(a: readonly string[], b: readonly string[]): string[] {
  return [...new Set([...a, ...b])];
}

/** `hiddenDataSources` on a hidden text block, when there are any. */
const withDataSources = (dataSources: string[]) => (dataSources.length ? { hiddenDataSources: dataSources } : {});
/** `hiddenPlugins` on a hidden text block, when there are any. */
const withPlugins = (plugins: string[]) => (plugins.length ? { hiddenPlugins: plugins } : {});

/**
 * A card that still holds the run: pending, and not a write to an app account that waits past its
 * call's hold (`plugin.waiting`), which the run goes on without (contracts/plugins.md, "Waiting actions").
 */
const holdsRun = (approval: Approval) => approval.status === "pending" && !approval.plugin?.waiting;

function textBlocksSinceLastCompleted(blocks: RunBlock[]): number[] {
  const indexes: number[] = [];
  for (let index = blocks.length - 1; index >= 0; index--) {
    const block = blocks[index]!;
    if (block.kind !== "text") continue;
    if (block.completed) break;
    indexes.unshift(index);
  }
  return indexes;
}

/** The newest step still running that no approval holds yet. */
function runningStep(state: RunState): StepView | null {
  const held = new Set(Object.keys(state.stepApproval));
  for (let block = state.blocks.length - 1; block >= 0; block--) {
    const candidate = state.blocks[block]!;
    if (candidate.kind !== "steps") continue;
    for (let step = candidate.steps.length - 1; step >= 0; step--) {
      const item = candidate.steps[step]!;
      if (item.status === "running" && !held.has(item.stepId)) return item;
    }
  }
  return null;
}

function findStep(blocks: RunBlock[], stepId: string): { block: number; step: number } | null {
  for (let block = blocks.length - 1; block >= 0; block--) {
    const candidate = blocks[block]!;
    if (candidate.kind !== "steps") continue;
    const step = candidate.steps.findIndex((item) => item.stepId === stepId);
    if (step !== -1) return { block, step };
  }
  return null;
}

/** "/Marketing/hero 2.jpg" → "/marketing/hero": a path without its extension or a free name's number, to match a saveTo. */
const stemOf = (path: string) =>
  `/${path.split("/").filter(Boolean).join("/")}`
    .replace(/( \d+)?\.[a-z0-9]+$/i, "")
    .toLowerCase();

/**
 * The generate_image step an image it saved came from (`action.done` names the file): of the steps no
 * image is paired with yet, the one whose saveTo it was saved by, else one still running, else the last.
 */
function imageStepOf(blocks: RunBlock[], path: string): { block: number; step: number } | null {
  const open: Array<{ block: number; step: number; item: StepView }> = [];
  blocks.forEach((candidate, block) => {
    if (candidate.kind !== "steps") return;
    candidate.steps.forEach((item, step) => {
      if (!item.saved && item.tool.name && stepKind(item.tool) === "image") open.push({ block, step, item });
    });
  });
  const stem = stemOf(path);
  const found =
    open.find(({ item }) => typeof item.input?.saveTo === "string" && stemOf(item.input.saveTo) === stem) ??
    open.find(({ item }) => item.status === "running") ??
    open.at(-1);
  return found ? { block: found.block, step: found.step } : null;
}

function updateStep(blocks: RunBlock[], at: { block: number; step: number }, change: Partial<StepView>): RunBlock[] {
  const block = blocks[at.block] as Extract<RunBlock, { kind: "steps" }>;
  const steps = block.steps.slice();
  steps[at.step] = { ...steps[at.step]!, ...change };
  const next = blocks.slice();
  next[at.block] = { ...block, steps };
  return next;
}

/** Steps still running when the run ended show as interrupted. */
function interruptSteps(blocks: RunBlock[]): RunBlock[] {
  let changed = false;
  const next = blocks.map((block) => {
    if (block.kind !== "steps" || !block.steps.some((step) => step.status === "running")) return block;
    changed = true;
    return { ...block, steps: block.steps.map((step) => (step.status === "running" ? { ...step, status: "interrupted" as const } : step)) };
  });
  return changed ? next : blocks;
}

/**
 * Approvals nobody answered before the run ended are canceled, except writes to app accounts:
 * those wait for their person until they expire, whether or not the run is still going.
 */
function cancelPending(approvals: Readonly<Record<string, Approval>>): Readonly<Record<string, Approval>> {
  const ends = (approval: Approval) => approval.status === "pending" && !approval.plugin;
  if (!Object.values(approvals).some(ends)) return approvals;
  const next: Record<string, Approval> = {};
  for (const [id, approval] of Object.entries(approvals)) {
    next[id] = ends(approval) ? { ...approval, status: "canceled" } : approval;
  }
  return next;
}

/** Whether an event is the agent doing something else, which ends its thinking. */
function endsThinking(event: RunEvent): boolean {
  switch (event.type) {
    case "message.delta":
      return Boolean(event.text || event.hidden);
    case "message.completed":
    case "step.started":
    case "approval.requested":
    case "run.finished":
    case "run.failed":
    case "run.stopped":
      return true;
    default:
      return false;
  }
}

/** The thinking that was going on, done at `at`. */
function withThinkingDone(state: RunState, at: number | null): RunState {
  const last = state.blocks[state.blocks.length - 1];
  if (last?.kind !== "thought" || last.done) return state;
  const blocks = state.blocks.slice();
  blocks[blocks.length - 1] = { ...last, done: true, endedAt: at ?? last.endedAt };
  return { ...state, blocks };
}

/** Applies one event. Events at or below `lastSeq` were applied already and change nothing. */
export function applyRunEvent(state: RunState, event: RunEvent): RunState {
  if (event.seq <= state.lastSeq) return state;
  return applyNewEvent(endsThinking(event) ? withThinkingDone(state, event.at ?? null) : state, event);
}

function applyNewEvent(state: RunState, event: RunEvent): RunState {
  const next: RunState = { ...state, lastSeq: event.seq };

  switch (event.type) {
    case "thought.delta": {
      if (rank(state.status) < 1) next.status = "running";
      const last = state.blocks[state.blocks.length - 1];
      const open = last?.kind === "thought" ? last : null;
      const at = event.at ?? null;
      if (event.hidden) {
        // Hidden from this reader: that it thought, and where its thinking came from, never what.
        const hidden = { hidden: union(open?.hidden ?? [], event.hidden) };
        const places = {
          ...withDataSources(union(open?.hiddenDataSources ?? [], event.hiddenDataSources ?? [])),
          ...withPlugins(union(open?.hiddenPlugins ?? [], event.hiddenPlugins ?? [])),
        };
        const blocks = state.blocks.slice();
        if (open?.hidden) blocks[blocks.length - 1] = { ...open, ...hidden, ...places, done: false, endedAt: at ?? open.endedAt };
        else blocks.push({ kind: "thought", key: `thought-${event.seq}`, text: "", startedAt: at, endedAt: at, done: false, ...hidden, ...places });
        next.blocks = blocks;
        return next;
      }
      if (!event.text) return next;
      const blocks = state.blocks.slice();
      if (open && !open.hidden) blocks[blocks.length - 1] = { ...open, text: open.text + event.text, done: false, endedAt: at ?? open.endedAt };
      else blocks.push({ kind: "thought", key: `thought-${event.seq}`, text: event.text, startedAt: at, endedAt: at, done: false });
      next.blocks = blocks;
      return next;
    }

    case "plan.updated": {
      // The whole plan each time; a hidden one says nothing, so none shows.
      next.plan = event.hidden ? null : event.entries;
      return next;
    }

    case "run.started": {
      // Its Run leaves the place out: the note about where it went stays (contracts/run-locations.md).
      if (event.run) next.run = withPlaceKept(state.run, event.run);
      if (rank(state.status) < 1) next.status = "running";
      return next;
    }

    case "message.delta": {
      if (rank(state.status) < 1) next.status = "running";
      const last = state.blocks[state.blocks.length - 1];
      const open = last?.kind === "text" && !last.completed ? last : null;
      if (event.hidden) {
        const dataSources = event.hiddenDataSources ?? [];
        const plugins = event.hiddenPlugins ?? [];
        if (open?.hidden) {
          const blocks = state.blocks.slice();
          blocks[blocks.length - 1] = {
            ...open,
            hidden: union(open.hidden, event.hidden),
            ...withDataSources(union(open.hiddenDataSources ?? [], dataSources)),
            ...withPlugins(union(open.hiddenPlugins ?? [], plugins)),
          };
          next.blocks = blocks;
        } else {
          next.blocks = [
            ...state.blocks,
            {
              kind: "text",
              key: `text-${event.seq}`,
              text: "",
              completed: false,
              messageId: null,
              hidden: event.hidden,
              ...withDataSources(dataSources),
              ...withPlugins(plugins),
            },
          ];
        }
        return next;
      }
      if (!event.text) return next;
      if (open && !open.hidden) {
        const blocks = state.blocks.slice();
        blocks[blocks.length - 1] = { ...open, text: open.text + event.text };
        next.blocks = blocks;
      } else {
        next.blocks = [...state.blocks, { kind: "text", key: `text-${event.seq}`, text: event.text, completed: false, messageId: null }];
      }
      return next;
    }

    case "message.completed": {
      if (event.hidden) {
        const open = textBlocksSinceLastCompleted(state.blocks);
        const blocks = state.blocks.filter((_, index) => !open.includes(index));
        const sources = open.reduce<string[]>(
          (all, index) => union(all, (state.blocks[index] as Extract<RunBlock, { kind: "text" }>).hidden ?? []),
          event.hidden,
        );
        const dataSources = open.reduce<string[]>(
          (all, index) => union(all, (state.blocks[index] as Extract<RunBlock, { kind: "text" }>).hiddenDataSources ?? []),
          event.hiddenDataSources ?? [],
        );
        const plugins = open.reduce<string[]>(
          (all, index) => union(all, (state.blocks[index] as Extract<RunBlock, { kind: "text" }>).hiddenPlugins ?? []),
          event.hiddenPlugins ?? [],
        );
        blocks.push({
          kind: "text",
          key: `text-${event.seq}`,
          text: "",
          completed: true,
          messageId: event.messageId,
          hidden: sources,
          ...withDataSources(dataSources),
          ...withPlugins(plugins),
        });
        next.blocks = blocks;
        return next;
      }
      const open = textBlocksSinceLastCompleted(state.blocks);
      const written = open.map((index) => (state.blocks[index] as Extract<RunBlock, { kind: "text" }>).text).join("");
      if (open.length === 0 || (!written.trim() && event.text.trim())) {
        // No deltas came (or only blank ones): the message's text stands on its own.
        const blocks = state.blocks.filter((_, index) => !open.includes(index));
        if (event.text.trim()) {
          blocks.push({ kind: "text", key: `text-${event.seq}`, text: event.text, completed: true, messageId: event.messageId });
        }
        next.blocks = blocks;
        return next;
      }
      const blocks = state.blocks.slice();
      for (const index of open) {
        const block = blocks[index] as Extract<RunBlock, { kind: "text" }>;
        blocks[index] = { ...block, completed: true, messageId: index === open[open.length - 1] ? event.messageId : block.messageId };
      }
      next.blocks = blocks;
      return next;
    }

    case "step.started": {
      const at = findStep(state.blocks, event.stepId);
      const facts = { ...(event.paths ? { paths: event.paths } : {}), ...(event.input ? { input: event.input } : {}) };
      if (at) {
        next.blocks = updateStep(state.blocks, at, { title: event.title, tool: event.tool, ...facts });
        return next;
      }
      const step: StepView = {
        stepId: event.stepId,
        tool: event.tool,
        title: event.title,
        status: "running",
        summary: null,
        ...facts,
        ...(event.parentStepId ? { parentStepId: event.parentStepId } : {}),
        ...(event.hidden !== undefined ? { hidden: event.hidden, hiddenKind: event.hiddenKind ?? "folder" } : {}),
      };
      const last = state.blocks[state.blocks.length - 1];
      if (last?.kind === "steps") {
        const blocks = state.blocks.slice();
        blocks[blocks.length - 1] = { ...last, steps: [...last.steps, step] };
        next.blocks = blocks;
      } else {
        next.blocks = [...state.blocks, { kind: "steps", key: `steps-${event.seq}`, steps: [step] }];
      }
      if (rank(state.status) < 1) next.status = "running";
      return next;
    }

    case "step.finished": {
      const at = findStep(state.blocks, event.stepId);
      if (!at) return next;
      if (event.hidden !== undefined) {
        // Hidden from this reader (after all, when its start wasn't): no title, summary or answer.
        // A step hidden from its start keeps the place it named then, when this names none.
        const current = (state.blocks[at.block] as Extract<RunBlock, { kind: "steps" }>).steps[at.step]!;
        const keep = !event.hidden && current.hidden !== undefined;
        next.blocks = updateStep(state.blocks, at, {
          status: event.status,
          summary: null,
          title: "",
          tool: { name: "", server: "" },
          hidden: keep ? current.hidden : event.hidden,
          hiddenKind: keep ? (current.hiddenKind ?? "folder") : (event.hiddenKind ?? "folder"),
          answer: undefined,
          paths: undefined,
          input: undefined,
          saved: undefined,
        });
        return next;
      }
      next.blocks = updateStep(state.blocks, at, {
        status: event.status,
        summary: event.summary || null,
        ...(event.answer ? { answer: event.answer } : {}),
        ...(event.paths ? { paths: event.paths } : {}),
      });
      return next;
    }

    case "approval.requested": {
      const { approval } = event;
      next.approvals = { ...state.approvals, [approval.id]: approval };
      if (!state.blocks.some((block) => block.kind === "approval" && block.approvalId === approval.id)) {
        // The step the agent was about to take waits for this answer: the newest one still running.
        const held = runningStep(state);
        if (held && !Object.values(state.stepApproval).includes(approval.id)) {
          next.stepApproval = { ...state.stepApproval, [held.stepId]: approval.id };
        }
        next.blocks = [...state.blocks, { kind: "approval", key: `approval-${approval.id}`, approvalId: approval.id }];
      }
      if (holdsRun(approval) && isActiveRunStatus(state.status ?? "queued")) next.status = "waiting_approval";
      return next;
    }

    case "approval.resolved": {
      const approval = state.approvals[event.approvalId];
      if (event.status === "waiting") {
        // Nobody answered while the call was held: the card stays pending, waiting for its person
        // past the run, and the run goes on (contracts/plugins.md, "Waiting actions").
        if (approval?.plugin) next.approvals = { ...state.approvals, [event.approvalId]: { ...approval, plugin: { ...approval.plugin, waiting: true } } };
        const holding = Object.values(next.approvals).some(holdsRun);
        if (state.status === "waiting_approval" && !holding) next.status = "running";
        return next;
      }
      if (approval) {
        // The answer is never hidden, and carries the person's words: a denial's reason, also
        // when the events are read again after a reload.
        next.approvals = {
          ...state.approvals,
          [event.approvalId]: {
            ...approval,
            status: event.status,
            decision: event.decision ?? approval.decision,
            message: event.message ?? approval.message,
            // A plan card says how it was answered: approved, changes asked, or canceled (./plan.ts).
            ...(event.planAnswer && approval.plan ? { plan: { ...approval.plan, answer: event.planAnswer } } : {}),
            ...(event.replacedBy && approval.plugin ? { plugin: { ...approval.plugin, replacedBy: event.replacedBy } } : {}),
          },
        };
      }
      next.decidedBy = { ...state.decidedBy, [event.approvalId]: event.by };
      const stillPending = Object.values(next.approvals).some(holdsRun);
      if (state.status === "waiting_approval" && !stillPending) next.status = "running";
      return next;
    }

    case "run.plan_approved": {
      // Its plan card folds to "Plan approved"; the run works in its mode from now on (./plan.ts).
      if (state.run) next.run = { ...state.run, planStatus: "approved", ...(event.mode ? { mode: event.mode } : {}) };
      return next;
    }

    case "run.waiting": {
      if (state.run) next.run = { ...state.run, waiting: event.waiting };
      return next;
    }

    case "run.rerouted": {
      if (state.run) next.run = { ...state.run, location: event.location, fallback: event.fallback, waiting: null };
      return next;
    }

    // A lead and the agents it started: their rows, and its turn ending to wait for them until it is woken.
    case "helper.started":
    case "helper.updated":
    case "helper.ended":
    case "run.waiting_helpers":
    case "run.woken": {
      next.swarm = applySwarmEvent(state.swarm, event);
      if (event.type === "run.waiting_helpers" && rank(state.status) < 2) next.status = "waiting_helpers";
      if (event.type === "run.woken" && state.status === "waiting_helpers") next.status = "queued";
      return next;
    }

    case "run.follow_up":
      // Where it came in: a queued one at the turn it reached, a steer where it cut in.
      next.blocks = [...state.blocks, followUpBlock(event)];
      return next;

    // A person's message sent while it worked: the chat reads its messages again on each of these,
    // and a delivered one shows where the agent got it.
    case "message.queued":
    case "message.removed":
      next.deliveries = { ...state.deliveries, [event.messageId]: event.type === "message.queued" ? "queued" : "removed" };
      return next;
    case "message.delivered": {
      next.deliveries = { ...state.deliveries, [event.messageId]: "delivered" };
      const block = runMessageBlock(event);
      if (block && !state.blocks.some((known) => known.key === block.key)) next.blocks = [...state.blocks, block];
      return next;
    }

    case "run.notice":
      // One line per run: the last notice says it.
      next.notice = event.notice;
      return next;

    case "git.changes": {
      const same = (known: GitChangesEvent) => known.turn === event.changes.turn && known.mountId === event.changes.mountId;
      const known = state.gitChanges ?? [];
      next.gitChanges = known.some(same) ? known.map((each) => (same(each) ? event.changes : each)) : [...known, event.changes];
      return next;
    }

    case "model.routed": {
      const key = `routed-${event.seq}`;
      if (state.blocks.some((block) => block.key === key)) return next;
      next.blocks = [...state.blocks, { kind: "routed", key, routed: event.routed }];
      return next;
    }

    case "action.done": {
      // Read again after a reload, each event is one line.
      const key = `done-${event.seq}`;
      if (state.blocks.some((block) => block.key === key)) return next;
      next.blocks = [...state.blocks, { kind: "done", key, action: event.action }];
      // An image: its step is named for the file it saved.
      if (event.action.tool === "generate_image" && event.action.path) {
        const at = imageStepOf(next.blocks, event.action.path);
        if (at) next.blocks = updateStep(next.blocks, at, { saved: { path: event.action.path, mediaType: event.action.image?.mediaType ?? null } });
      }
      return next;
    }

    case "run.stopped": {
      next.stoppedBy = event.by;
      next.approvals = cancelPending(state.approvals);
      if (rank(state.status) < 2) next.status = "stopped";
      return next;
    }

    case "run.finished": {
      // After `run.stopped` the run stays stopped, as the API keeps it (contracts/agent-runs.md).
      next.status = state.status === "stopped" ? "stopped" : event.status;
      next.summary = event.summary;
      next.usage = event.usage ?? state.usage;
      next.changedFiles = event.changedFiles;
      next.conflicts = event.conflicts;
      next.endHidden = event.hidden ?? null;
      next.endHiddenDataSources = event.hidden ? (event.hiddenDataSources ?? []) : null;
      next.endHiddenPlugins = event.hidden ? (event.hiddenPlugins ?? []) : null;
      next.approvals = cancelPending(state.approvals);
      next.blocks = interruptSteps(state.blocks);
      next.ended = true;
      return next;
    }

    case "run.failed": {
      // Stopping a coding agent can end its run with run.failed (the harness's abort). A run that
      // was stopped, or whose stop is on its way, stays stopped, as the API keeps it; the error is
      // kept but it didn't fail.
      next.status = state.status === "stopped" || state.stopping ? "stopped" : "failed";
      // Hidden from this reader: no error or summary, not even one known from before.
      next.endHidden = event.hidden ?? null;
      next.endHiddenDataSources = event.hidden ? (event.hiddenDataSources ?? []) : null;
      next.endHiddenPlugins = event.hidden ? (event.hiddenPlugins ?? []) : null;
      next.error = event.hidden ? null : event.error;
      next.planLimit = event.hidden ? null : (event.planLimit ?? null);
      next.summary = event.hidden ? null : (event.summary ?? state.summary);
      next.usage = event.usage ?? state.usage;
      if (event.changedFiles.length || event.hidden) next.changedFiles = event.changedFiles;
      if (event.conflicts.length || event.hidden) next.conflicts = event.conflicts;
      next.approvals = cancelPending(state.approvals);
      next.blocks = interruptSteps(state.blocks);
      next.ended = true;
      return next;
    }
  }
}

export function applyRunEvents(state: RunState, events: readonly RunEvent[]): RunState {
  return events.reduce(applyRunEvent, state);
}

/**
 * The API's answer to `POST /v1/approvals/:id`, applied before `approval.resolved` arrives on
 * the stream, so the card settles at once. The event changes nothing it doesn't confirm.
 */
export function withApprovalAnswer(state: RunState, answer: Approval, by: PersonRef | null): RunState {
  const current = state.approvals[answer.id];
  const approvals = { ...state.approvals, [answer.id]: current ? { ...current, ...answer } : answer };
  const stillPending = Object.values(approvals).some(holdsRun);
  return {
    ...state,
    approvals,
    decidedBy: { ...state.decidedBy, [answer.id]: state.decidedBy[answer.id] ?? by },
    status: state.status === "waiting_approval" && !stillPending ? "running" : state.status,
  };
}

/** Queued, running or waiting: Stop applies. */
export function isRunActive(state: Pick<RunState, "status" | "ended">): boolean {
  return !state.ended && isActiveRunStatus(state.status);
}

/**
 * Who may stop a chat's run (contracts/agent-runs.md, "Who can see runs"): the person it acts
 * for, the chat's creator, and the workspace's owners and admins. Members the chat is shared with
 * see the run, but stopping someone else's answers `403`, so they get no Stop. While the chat or
 * the run hasn't loaded, Stop shows; the API has the last word.
 */
export function canStopRun(
  state: Pick<RunState, "run">,
  viewer: { viewerId: string; chatAccess?: "owner" | "reply" | "view"; role: "owner" | "admin" | "member" },
): boolean {
  if (viewer.role === "owner" || viewer.role === "admin") return true;
  if (viewer.chatAccess === undefined || viewer.chatAccess === "owner") return true;
  const startedBy = state.run?.startedBy.userId;
  return !startedBy || startedBy === viewer.viewerId;
}

/**
 * Why a member's Stop is off: who can stop the run instead (the person it works for, the chat's
 * creator, owners and admins). "Only Alex, Sam or an admin can stop it".
 */
export function whoCanStop(personName: string | null | undefined, creatorName: string | null | undefined): string {
  const person = personName?.trim() ? firstName(personName) : "the person it works for";
  const creator = creatorName?.trim() ? firstName(creatorName) : "the chat's creator";
  const names = person === creator ? [person] : [person, creator];
  return `Only ${names.join(", ")} or an admin can stop it`;
}

/**
 * Who can stop a run a member can't: the person it works for and the chat's
 * creator, as one row when they are the same person. Owners and admins always can, on a row of
 * their own.
 */
export interface StopBlock {
  /** Whose run it is: "Alex". */
  owner: string;
  people: Array<{ name: string; does: string }>;
}

export function stopBlock(
  person: { userId: string; name: string } | null | undefined,
  creator: { userId: string; name: string } | null | undefined,
): StopBlock {
  const personName = person?.name.trim() ? firstName(person.name) : null;
  const creatorName = creator?.name.trim() ? firstName(creator.name) : null;
  if (person && creator && person.userId === creator.userId) {
    return { owner: personName ?? "its person", people: [{ name: personName ?? "Its person", does: "runs it, made this chat" }] };
  }
  const people: StopBlock["people"] = [];
  if (personName) people.push({ name: personName, does: "runs it" });
  if (creatorName) people.push({ name: creatorName, does: "made this chat" });
  return { owner: personName ?? "this", people };
}

/** The approvals still waiting for an answer, in the order they were asked. */
export function pendingApprovals(state: RunState): Approval[] {
  const pending: Approval[] = [];
  for (const block of state.blocks) {
    if (block.kind !== "approval") continue;
    const approval = state.approvals[block.approvalId];
    if (approval?.status === "pending") pending.push(approval);
  }
  return pending;
}

/** The newest approval waiting for this person's answer, if any. */
export function pendingApprovalFor(state: RunState, userId: string): Approval | null {
  const pending = pendingApprovals(state).filter((approval) => approval.requestedFor.userId === userId);
  return pending[pending.length - 1] ?? null;
}

/** Whether the agent wrote anything a person can read. */
export function hasText(state: RunState): boolean {
  return state.blocks.some((block) => block.kind === "text" && block.text.trim() !== "");
}

/**
 * What the end of a run shows. A run that failed shows the same parts as one that finished (the
 * summary when the agent wrote no text, files it couldn't save, the files it changed, what it
 * used), with its error first.
 */
export interface RunEndParts {
  error: string | null;
  /** A run on the person's own Claude plan that hit its limit: which window, and when it resets. */
  planLimit: PlanLimit | null;
  stopped: boolean;
  summary: string | null;
  conflicts: readonly string[];
  changedFiles: readonly string[];
  usage: string;
  /** In a shared chat: the folders that keep the summary and error from this reader. */
  hidden: readonly string[] | null;
  /** And the data sources (null unless `hidden` is set). */
  hiddenDataSources: readonly string[] | null;
  /** And the app accounts (null unless `hidden` is set). */
  hiddenPlugins: readonly string[] | null;
  /** How long the run took, when both ends are known. */
  durationMs: number | null;
}

export function runEndParts(state: RunState): RunEndParts | null {
  if (!state.ended && state.status !== "stopped" && state.status !== "failed") return null;
  const failed = state.status === "failed";
  const startedAt = state.run?.startedAt ? Date.parse(state.run.startedAt) : Number.NaN;
  const finishedAt = state.run?.finishedAt ? Date.parse(state.run.finishedAt) : Number.NaN;
  const duration = Number.isFinite(startedAt) && Number.isFinite(finishedAt) ? finishedAt - startedAt : null;
  const hidden = state.endHidden;
  const summary =
    !hidden && (state.status === "finished" || failed) && !hasText(state) && state.summary && state.summary !== state.error
      ? state.summary
      : null;
  return {
    // A hidden error still ended the run: it failed, without saying why to this reader.
    error: failed ? ((hidden ? null : state.error) ?? "The run failed.") : null,
    planLimit: failed && !hidden ? state.planLimit : null,
    stopped: state.status === "stopped",
    summary,
    conflicts: state.conflicts,
    changedFiles: state.changedFiles,
    usage: state.ended ? usageLine(state.usage, duration) : "",
    hidden,
    hiddenDataSources: hidden ? (state.endHiddenDataSources ?? []) : null,
    hiddenPlugins: hidden ? (state.endHiddenPlugins ?? []) : null,
    durationMs: duration,
  };
}
