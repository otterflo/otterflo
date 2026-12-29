import { applyRunEvent, emptyRunState, isRunActive, isTerminalStatus, withApprovalAnswer, withRun, type RunState } from "./run-state";
import { RunStreamClient, type RunStreamOptions, type RunStreamStatus } from "./run-stream";
import { isActiveRunStatus, type Approval, type ApprovalDecision, type PersonRef, type Run, type RunAgent, type RunEvent, type RunKind, type RunStatus } from "./run-types";

/*
 * The runs this tab follows in one workspace: each run's state, built from its event stream,
 * and the runs at work right now, for the left menu and the files' "agent at work" marks.
 * Plain TypeScript with injected API and streams, so tests drive it without React or a server.
 */

export interface RunsStoreApi {
  getRun(runId: string): Promise<Run>;
  stopRun(runId: string): Promise<void>;
  decideApproval(
    approvalId: string,
    decision: ApprovalDecision,
    message?: string,
    inputs?: Array<Record<string, unknown> | null>,
    options?: { cancel?: boolean },
  ): Promise<Approval>;
}

/** The parts of `RunStreamClient` the store uses. */
export interface RunStreamLike {
  start(): void;
  stop(): void;
  reconnectNow(): void;
  readonly running: boolean;
}

/** A run at work, as the left menu and the files' marks need it. */
export interface ActiveRun {
  runId: string;
  agent: RunAgent;
  startedBy: PersonRef;
  status: RunStatus;
  kind: RunKind;
  chatId: string | null;
  taskId: string | null;
}

export type RunsStoreChange =
  /** An approval was asked for or answered: the Inbox count may have changed. */
  | { type: "approvals"; runId: string }
  /** The run's last event arrived: the chat's saved messages and the chat list moved on. */
  | { type: "ended"; runId: string; chatId: string | null };

export interface RunsStoreOptions {
  apiUrl: string;
  api: RunsStoreApi;
  createStream?: (options: RunStreamOptions) => RunStreamLike;
  onChange?: (change: RunsStoreChange) => void;
}

/**
 * What a run changed is counted a moment after it ended, and no event says when. So a run that
 * just ended is read again after 2, 6 and 15 seconds, until its answer has it.
 */
const COUNTED_AFTER_MS = [2_000, 6_000, 15_000] as const;
/** A run that ended longer ago isn't being counted any more. */
const JUST_ENDED_MS = 60_000;

interface Entry {
  state: RunState;
  stream: RunStreamLike | null;
  /** Screens showing the run. */
  watchers: number;
  /** Keep reading until the run ends, even with nobody watching: started or owned here. */
  follow: boolean;
  /** `GET /v1/runs/:runId`: 0 not yet, 1 in flight, 2 done. */
  fetch: 0 | 1 | 2;
  listeners: Set<() => void>;
  /** The reads for what it changed: how many were made, the next one, and whether an answer had it at work (this tab's clock may be wrong). */
  counting: { reads: number; next: ReturnType<typeof setTimeout> | null; sawItWork: boolean };
}

const EMPTY_ACTIVE: readonly ActiveRun[] = Object.freeze([]);

function activeFromRun(run: Run, status: RunStatus = run.status): ActiveRun {
  return {
    runId: run.id,
    agent: run.agent,
    startedBy: run.startedBy,
    status,
    kind: run.kind,
    chatId: run.chatId,
    taskId: run.taskId,
  };
}

const activeKey = (runs: readonly ActiveRun[]) =>
  runs.map((run) => `${run.runId}:${run.status}:${run.agent.id}:${run.startedBy.userId}:${run.startedBy.name}`).join("|");

export class RunsStore {
  readonly #options: RunsStoreOptions;
  readonly #entries = new Map<string, Entry>();
  /** Active runs from the workspace's run list (`GET /v1/workspaces/:id/runs?status=active`). */
  #listed = new Map<string, Run>();
  #active: readonly ActiveRun[] = EMPTY_ACTIVE;
  readonly #activeListeners = new Set<() => void>();
  readonly #changeListeners = new Set<(change: RunsStoreChange) => void>();
  #disposed = false;

  constructor(options: RunsStoreOptions) {
    this.#options = options;
  }

  // Runs ---------------------------------------------------------------------------------

  /** The run as it stands. A run nobody has asked about yet is empty. */
  getRun = (runId: string): RunState => this.#entry(runId).state;

  subscribeRun = (runId: string, listener: () => void): (() => void) => {
    const entry = this.#entry(runId);
    entry.listeners.add(listener);
    return () => entry.listeners.delete(listener);
  };

  /**
   * Shows a run: loads it, and reads its events while anyone watches. `follow` keeps reading
   * until the run ends, for runs started here, so the left menu sees them through.
   */
  watch(runId: string, options: { follow?: boolean } = {}): () => void {
    const entry = this.#entry(runId);
    entry.watchers++;
    if (options.follow) entry.follow = true;
    this.#load(runId, entry);
    this.#ensureStream(runId, entry);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      entry.watchers--;
      this.#maybeStopStream(entry);
    };
  }

  /** Reads a run's events until it ends, with nobody watching. */
  follow(runId: string): void {
    const entry = this.#entry(runId);
    entry.follow = true;
    this.#load(runId, entry);
    this.#ensureStream(runId, entry);
  }

  /**
   * A run this tab just started, before its first event: who it is for and which agent, so the
   * chat and the left menu show it right away.
   */
  seed(runId: string, seed: Pick<Run, "agent" | "startedBy" | "kind" | "chatId" | "taskId" | "workspaceId">): void {
    const entry = this.#entry(runId);
    if (entry.state.run) return;
    const now = new Date().toISOString();
    const run: Run = {
      id: runId,
      ...seed,
      model: { provider: "", id: "" },
      status: "queued",
      mode: "auto",
      budget: { maxCostCents: 0, maxMinutes: 0 },
      usage: { inputTokens: 0, outputTokens: 0, costCents: null },
      sandbox: null,
      summary: null,
      error: null,
      changedFiles: [],
      conflicts: [],
      contentHidden: false,
      createdAt: now,
      startedAt: null,
      finishedAt: null,
    };
    this.#set(entry, { ...entry.state, run, status: entry.state.status ?? "queued" });
  }

  /** Stop: the API records who stopped it at once (`run.stopped`); the stream brings it. */
  async stop(runId: string): Promise<void> {
    const entry = this.#entry(runId);
    this.#set(entry, { ...entry.state, stopping: true });
    try {
      await this.#options.api.stopRun(runId);
    } catch (error) {
      this.#set(entry, { ...entry.state, stopping: false });
      throw error;
    }
    if (!entry.stream?.running) {
      // No events to bring the news (a hidden run, or one nobody reads): ask the run itself.
      await this.#refetch(runId, entry);
      this.#set(entry, { ...entry.state, stopping: false });
    }
  }

  /** Answers an approval. The card settles as soon as the API agrees. `cancel`: a plan card's Cancel, which ends the run. */
  async decide(
    runId: string,
    approvalId: string,
    decision: ApprovalDecision,
    options: { message?: string; by?: PersonRef; inputs?: Array<Record<string, unknown> | null>; cancel?: boolean } = {},
  ): Promise<void> {
    const entry = this.#entry(runId);
    this.#set(entry, { ...entry.state, deciding: { ...entry.state.deciding, [approvalId]: decision } });
    try {
      const answer = options.cancel
        ? await this.#options.api.decideApproval(approvalId, decision, options.message, options.inputs, { cancel: true })
        : options.inputs
          ? await this.#options.api.decideApproval(approvalId, decision, options.message, options.inputs)
          : await this.#options.api.decideApproval(approvalId, decision, options.message);
      this.#set(entry, withApprovalAnswer(this.#withoutDeciding(entry.state, approvalId), answer, options.by ?? null));
    } catch (error) {
      this.#set(entry, this.#withoutDeciding(entry.state, approvalId));
      throw error;
    } finally {
      this.#emit({ type: "approvals", runId });
    }
  }

  /** An answer given on another page (the Inbox, the card's own page): its card settles in the chat too, also when its run is over and takes no events. */
  answered(answer: Approval, by: PersonRef | null): void {
    const entry = answer.runId ? this.#entries.get(answer.runId) : undefined;
    if (entry?.state.approvals[answer.id]) this.#set(entry, withApprovalAnswer(entry.state, answer, by));
  }

  /** Reconnects every stream that is waiting to, for example when the browser comes back online. */
  reconnectAll(): void {
    for (const entry of this.#entries.values()) entry.stream?.reconnectNow();
  }

  /**
   * Hears what `onChange` hears (approvals asked or answered, runs ended), for screens that live
   * outside the store's owner: the Running list and the end-of-run notices.
   */
  subscribeChanges = (listener: (change: RunsStoreChange) => void): (() => void) => {
    this.#changeListeners.add(listener);
    return () => this.#changeListeners.delete(listener);
  };

  // Runs at work -----------------------------------------------------------------------------

  getActiveRuns = (): readonly ActiveRun[] => this.#active;

  subscribeActive = (listener: () => void): (() => void) => {
    this.#activeListeners.add(listener);
    return () => this.#activeListeners.delete(listener);
  };

  /**
   * The workspace's active runs, from the run list: everyone's for owners and admins, the
   * person's own for members. Runs of `followFor` (the person) are followed live.
   */
  setListedRuns(runs: readonly Run[], options: { followFor?: string } = {}): void {
    this.#listed = new Map(runs.filter((run) => isActiveRunStatus(run.status)).map((run) => [run.id, run]));
    for (const run of this.#listed.values()) {
      const entry = this.#entries.get(run.id);
      if (entry) this.#set(entry, withRun(entry.state, run));
      if (options.followFor && run.startedBy.userId === options.followFor && !run.contentHidden) this.follow(run.id);
    }
    this.#rebuildActive();
  }

  /** Stops every stream, for a workspace switch or sign-out. */
  dispose(): void {
    this.#disposed = true;
    for (const entry of this.#entries.values()) {
      entry.stream?.stop();
      entry.stream = null;
      entry.listeners.clear();
      if (entry.counting.next) clearTimeout(entry.counting.next);
      entry.counting.next = null;
    }
    this.#activeListeners.clear();
    this.#changeListeners.clear();
  }

  // Internals ----------------------------------------------------------------------------

  #emit(change: RunsStoreChange): void {
    this.#options.onChange?.(change);
    for (const listener of this.#changeListeners) listener(change);
  }

  #entry(runId: string): Entry {
    let entry = this.#entries.get(runId);
    if (!entry) {
      entry = { state: emptyRunState(runId), stream: null, watchers: 0, follow: false, fetch: 0, listeners: new Set(), counting: { reads: 0, next: null, sawItWork: false } };
      this.#entries.set(runId, entry);
    }
    return entry;
  }

  #withoutDeciding(state: RunState, approvalId: string): RunState {
    if (!(approvalId in state.deciding)) return state;
    const deciding = { ...state.deciding };
    delete deciding[approvalId];
    return { ...state, deciding };
  }

  #set(entry: Entry, state: RunState): void {
    if (state === entry.state) return;
    const before = entry.state;
    entry.state = state;
    for (const listener of entry.listeners) listener();
    if (
      before.status !== state.status ||
      before.ended !== state.ended ||
      before.run?.agent.id !== state.run?.agent.id ||
      before.run?.startedBy.userId !== state.run?.startedBy.userId
    ) {
      this.#rebuildActive();
    }
  }

  #load(runId: string, entry: Entry): void {
    if (entry.fetch !== 0 || this.#disposed) return;
    void this.#refetch(runId, entry);
  }

  async #refetch(runId: string, entry: Entry): Promise<void> {
    entry.fetch = 1;
    try {
      const run = await this.#options.api.getRun(runId);
      entry.fetch = 2;
      if (isActiveRunStatus(run.status)) entry.counting.sawItWork = true;
      this.#set(entry, withRun(entry.state, run));
      this.#readCounted(runId, entry);
    } catch (error) {
      entry.fetch = 2;
      const status = (error as { status?: unknown } | null)?.status;
      if (status === 404) this.#set(entry, { ...entry.state, stream: "not_found" });
      else {
        entry.fetch = 0;
        this.#readCounted(runId, entry);
      }
    }
  }

  /** Reads a run that just ended again, while what it changed isn't counted. */
  #readCounted(runId: string, entry: Entry): void {
    const { counting } = entry;
    const { run } = entry.state;
    if (this.#disposed || counting.next || counting.reads >= COUNTED_AFTER_MS.length) return;
    // An older server has no such field.
    if (!run || run.fileChanges !== null || !run.changedFiles.length || run.contentHidden) return;
    const endedAt = run.finishedAt ? Date.parse(run.finishedAt) : Number.NaN;
    if (!isTerminalStatus(run.status) || !(counting.sawItWork || Date.now() - endedAt < JUST_ENDED_MS)) return;
    const after = COUNTED_AFTER_MS[counting.reads]! - (COUNTED_AFTER_MS[counting.reads - 1] ?? 0);
    counting.next = setTimeout(() => {
      counting.next = null;
      counting.reads++;
      if (!this.#disposed && entry.fetch !== 1) void this.#refetch(runId, entry);
    }, after);
  }

  #ensureStream(runId: string, entry: Entry): void {
    if (this.#disposed || entry.stream?.running) return;
    const { state } = entry;
    if (state.ended || state.hidden || state.stream === "not_found" || state.stream === "unauthorized") return;
    const options: RunStreamOptions = {
      apiUrl: this.#options.apiUrl,
      runId,
      getSince: () => entry.state.lastSeq,
      onEvent: (event) => this.#onEvent(runId, entry, event),
      onStatusChange: (status) => this.#onStreamStatus(runId, entry, status),
    };
    entry.stream = this.#options.createStream?.(options) ?? new RunStreamClient(options);
    entry.stream.start();
  }

  #maybeStopStream(entry: Entry): void {
    if (entry.watchers > 0) return;
    if (entry.follow && isRunActive(entry.state)) return;
    entry.stream?.stop();
    entry.stream = null;
  }

  #onEvent(runId: string, entry: Entry, event: RunEvent): void {
    let next = applyRunEvent(entry.state, event);
    if (event.type === "run.stopped" || event.type === "run.finished" || event.type === "run.failed") {
      next = { ...next, stopping: false };
    }
    this.#set(entry, next);
    if (event.type === "approval.requested" && event.approval.plugin?.replaces) this.#replaced(event.approval.plugin.replaces, event.approval.id);
    if (event.type === "approval.requested" || event.type === "approval.resolved") {
      this.#emit({ type: "approvals", runId });
    }
    // Placed again before it started: its sandbox, model and budget are the new place's.
    if (event.type === "run.rerouted" && entry.fetch !== 1) void this.#refetch(runId, entry);
    if (event.type === "run.finished" || event.type === "run.failed") {
      entry.follow = false;
      this.#emit({ type: "ended", runId, chatId: next.run?.chatId ?? null });
      // A fix run's too: its sheet says how long it ran (contracts/agent-runs.md, "Fix with agent").
      if (next.run?.chatId || next.run?.taskId || next.run?.kind === "fix") void this.#refetch(runId, entry);
    }
  }

  /** A newer card took an older one's place. An older run that is over takes no events, so the newer card says it for both. */
  #replaced(olderId: string, newerId: string): void {
    for (const entry of this.#entries.values()) {
      const older = entry.state.approvals[olderId];
      if (older?.status !== "pending") continue;
      const closed: Approval = { ...older, status: "canceled", ...(older.plugin ? { plugin: { ...older.plugin, replacedBy: newerId } } : {}) };
      this.#set(entry, { ...entry.state, approvals: { ...entry.state.approvals, [olderId]: closed } });
    }
  }

  #onStreamStatus(runId: string, entry: Entry, status: RunStreamStatus): void {
    const hidden = status === "hidden";
    this.#set(entry, { ...entry.state, stream: status, hidden: entry.state.hidden || hidden });
    if (hidden && entry.fetch !== 1) void this.#refetch(runId, entry);
    if (status === "ended" || hidden || status === "not_found" || status === "unauthorized" || status === "stopped") {
      if (entry.stream && !entry.stream.running) entry.stream = null;
    }
  }

  #rebuildActive(): void {
    const runs = new Map<string, ActiveRun>();
    for (const [runId, run] of this.#listed) runs.set(runId, activeFromRun(run));
    for (const [runId, entry] of this.#entries) {
      const { state } = entry;
      if (state.run && isRunActive(state)) runs.set(runId, activeFromRun(state.run, state.status ?? state.run.status));
      // Ended here, even if the list hasn't caught up yet.
      else if (state.ended || (state.status !== null && !isActiveRunStatus(state.status))) runs.delete(runId);
    }
    const next = [...runs.values()];
    if (activeKey(next) === activeKey(this.#active)) return;
    this.#active = next.length ? Object.freeze(next) : EMPTY_ACTIVE;
    for (const listener of this.#activeListeners) listener();
  }
}
