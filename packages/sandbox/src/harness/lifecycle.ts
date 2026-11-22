// What every coding harness does around the agent: make the sandbox, copy the files in,
// stop on the signal or the budget, save the changed files back and remove the sandbox.
import { errorMessage } from '../errors.js';
import { StorageClient } from '../storage/client.js';
import type {
  HarnessCallbacks,
  HarnessResult,
  HarnessRun,
  HarnessUsage,
  Sandbox,
  SandboxLimits,
  SandboxNetwork,
  SandboxProvider,
} from '../types.js';
import { copyIn, saveBack, type SaveResult, type WorkspaceLimits } from '../workspace/sync.js';

export type StopReason = 'signal' | 'time' | 'cost';

export interface LifecycleOptions {
  sandboxes: SandboxProvider;
  image: string;
  /** Ports the worker needs to reach inside the sandbox. */
  ports?: number[];
  limits?: SandboxLimits;
  env?: Record<string, string>;
  /** The sandbox's network, unless the run names one. Default `egress`. */
  network?: SandboxNetwork;
  /** More labels for the sandbox, such as the worker that started it. */
  labels?: Record<string, string>;
  harness: string;
  workspace?: { exclude?: string[]; applyDeletes?: boolean; limits?: WorkspaceLimits };
  fetch?: typeof fetch;
  log: (message: string, details?: Record<string, unknown>) => void;
}

export interface RunContext {
  sandbox: Sandbox;
  /** The run's callbacks. Use these: time spent waiting for an approval doesn't count. */
  callbacks: HarnessCallbacks;
  /** Aborts when the run must stop: the caller's signal, the time limit or the spending limit. */
  stop: AbortSignal;
  stopReason(): StopReason | undefined;
  /** Report usage as it grows; stops the run at the spending limit. */
  usage(usage: HarnessUsage): void;
}

export interface AgentOutcome {
  status: HarnessResult['status'];
  summary: string;
  usage: HarnessUsage;
}

const EMPTY: HarnessUsage = { inputTokens: 0, outputTokens: 0, costCents: 0 };

export class StoppedError extends Error {
  constructor() {
    super('Stopped.');
  }
}

export function stoppedSummary(reason: StopReason, budget: HarnessRun['budget']): string {
  if (reason === 'time') return `Stopped after ${budget.maxMinutes} minutes, the run's time limit.`;
  if (reason === 'cost') return `Stopped at the run's spending limit of $${(budget.maxCostCents / 100).toFixed(2)}.`;
  return 'Stopped.';
}

/** Budgets of zero or less mean no limit. */
export function isPositive(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * Runs `agent` in a fresh sandbox with the run's files, and always cleans up. `prepare` runs
 * before anything is created, so a run that can't work fails without making a sandbox.
 */
export async function runInSandbox(
  options: LifecycleOptions,
  run: HarnessRun,
  callbacks: HarnessCallbacks,
  agent: (context: RunContext) => Promise<AgentOutcome>,
  prepare?: () => void,
): Promise<HarnessResult> {
  if (callbacks.signal.aborted) return { status: 'stopped', summary: 'Stopped before it started.', usage: EMPTY, changedFiles: [] };

  const stop = new AbortController();
  let reason: StopReason | undefined;
  const stopFor = (why: StopReason) => {
    if (stop.signal.aborted) return;
    reason = why;
    stop.abort();
  };
  const onSignal = () => stopFor('signal');
  callbacks.signal.addEventListener('abort', onSignal, { once: true });
  const maxCents = run.budget?.maxCostCents;

  // The time limit counts working time only: the clock stops while an approval is pending.
  const minutes = run.budget?.maxMinutes;
  let timer: NodeJS.Timeout | undefined;
  let spentMs = 0;
  let since = Date.now();
  let waiting = 0;
  const schedule = () => {
    if (isPositive(minutes)) timer = setTimeout(() => stopFor('time'), Math.max(0, minutes * 60_000 - spentMs));
  };
  const pause = () => {
    if (waiting++ > 0) return;
    spentMs += Date.now() - since;
    if (timer) clearTimeout(timer);
  };
  const resume = () => {
    if (--waiting > 0) return;
    since = Date.now();
    schedule();
  };
  schedule();
  const timed: HarnessCallbacks = {
    onEvent: (event) => callbacks.onEvent(event),
    requestApproval: (request) => {
      pause();
      return callbacks.requestApproval(request).finally(resume);
    },
    signal: callbacks.signal,
  };

  let sandbox: Sandbox | undefined;
  let storage: StorageClient | undefined;
  let snapshot: Awaited<ReturnType<typeof copyIn>> | undefined;
  let result: HarnessResult = { status: 'failed', summary: 'The run did not start.', usage: EMPTY, changedFiles: [] };
  try {
    prepare?.();
    sandbox = await options.sandboxes.create({
      image: options.image,
      network: run.network ?? options.network ?? 'egress',
      workdir: run.workdir,
      ...(options.ports ? { ports: options.ports } : {}),
      ...(options.limits ? { limits: options.limits } : {}),
      ...(options.env ? { env: options.env } : {}),
      labels: { ...options.labels, 'dev.otterflo.run': run.runId, 'dev.otterflo.harness': options.harness },
    });
    const files = run.files;
    if (files) {
      storage = new StorageClient({ baseUrl: files.storageUrl, token: () => files.token(), ...(options.fetch ? { fetch: options.fetch } : {}) });
      snapshot = await copyIn({
        storage,
        sandbox,
        folder: files.folder,
        workdir: run.workdir,
        ...(options.workspace?.limits ? { limits: options.workspace.limits } : {}),
      });
    }
    if (stop.signal.aborted) throw new StoppedError();
    const outcome = await agent({
      sandbox,
      callbacks: timed,
      stop: stop.signal,
      stopReason: () => reason,
      usage: (usage) => {
        if (isPositive(maxCents) && usage.costCents >= maxCents) stopFor('cost');
      },
    });
    result = { status: outcome.status, summary: outcome.summary, usage: outcome.usage, changedFiles: [] };
  } catch (error) {
    if (error instanceof StoppedError || reason) {
      result = { status: 'stopped', summary: stoppedSummary(reason ?? 'signal', run.budget), usage: EMPTY, changedFiles: [] };
    } else {
      options.log('The run failed', { error: errorMessage(error) });
      result = { status: 'failed', summary: `The run failed: ${errorMessage(error)}`, usage: EMPTY, changedFiles: [] };
    }
  } finally {
    callbacks.signal.removeEventListener('abort', onSignal);
    if (timer) clearTimeout(timer);
  }

  try {
    if (sandbox && snapshot && storage) {
      const saved = await saveBack({
        storage,
        sandbox,
        snapshot,
        ...(options.workspace?.exclude ? { exclude: options.workspace.exclude } : {}),
        ...(options.workspace?.applyDeletes ? { applyDeletes: true } : {}),
        ...(options.workspace?.limits ? { limits: options.workspace.limits } : {}),
      });
      result = withSaved(result, saved, options.workspace?.applyDeletes ?? false);
    }
  } catch (error) {
    options.log('Could not save the changed files', { error: errorMessage(error) });
    result = {
      ...result,
      status: result.status === 'finished' ? 'failed' : result.status,
      summary: `${result.summary}\n\nThe changed files could not be saved: ${errorMessage(error)}`,
    };
  } finally {
    await sandbox?.stop().catch((error: unknown) => options.log('Could not remove the sandbox', { error: errorMessage(error) }));
  }
  return result;
}

function withSaved(result: HarnessResult, saved: SaveResult, applyDeletes: boolean): HarnessResult {
  const changedFiles = [...saved.saved, ...saved.created, ...(applyDeletes ? saved.deleted : [])].sort();
  const notes: string[] = [];
  if (saved.conflicts.length > 0) {
    notes.push(`Not saved, because someone else changed them during the run: ${saved.conflicts.map((item) => item.path).join(', ')}.`);
  }
  if (saved.skipped.length > 0) {
    notes.push(`Not saved: ${saved.skipped.map((item) => `${item.path} (${item.reason})`).join(', ')}.`);
  }
  if (!applyDeletes && saved.deleted.length > 0) {
    notes.push(`Deleted in the sandbox but kept in the workspace: ${saved.deleted.join(', ')}.`);
  }
  return {
    ...result,
    summary: notes.length > 0 ? `${result.summary}\n\n${notes.join('\n')}` : result.summary,
    changedFiles,
    ...(saved.conflicts.length > 0 ? { conflicts: saved.conflicts.map((item) => item.path) } : {}),
  };
}
