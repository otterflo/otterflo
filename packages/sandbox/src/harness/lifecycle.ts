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
import { copyIn, DEFAULT_EXCLUDE, SaveBackError, saveBack, type SaveResult, type WorkspaceLimits } from '../workspace/sync.js';

export type StopReason = 'signal' | 'time' | 'cost';

/** How long a sandbox whose changed files could not be saved is kept, so they can be recovered. */
export const KEEP_FAILED_SANDBOX_MS = 60 * 60_000;

export interface WorkspaceOptions {
  /** Names never saved back. Default: `.git`, `node_modules` and similar. */
  exclude?: string[];
  /** Delete files in storage that the agent deleted. Default false. */
  applyDeletes?: boolean;
  limits?: WorkspaceLimits;
  /** Names neither copied in nor saved back, anywhere in the folder: an agent's own settings, which the workspace's files must not set. */
  leaveOut?: string[];
  /** Tries for a storage call while the service is down, and the first wait. Default 5 from 1 second. */
  retry?: { attempts: number; delayMs: number };
}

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
  workspace?: WorkspaceOptions;
  /** How long to keep a sandbox whose changed files could not be saved. Default `KEEP_FAILED_SANDBOX_MS`. */
  keepFailedMs?: number;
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
  /** What the run's summary says after the agent's words (`HarnessResult.notes`). */
  notes?: string[];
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
        ...(options.workspace?.leaveOut ? { exclude: options.workspace.leaveOut } : {}),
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
    result = { status: outcome.status, summary: outcome.summary, usage: outcome.usage, changedFiles: [], ...(outcome.notes?.length ? { notes: outcome.notes } : {}) };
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

  // A sandbox whose changed files could not be saved is kept for a while, not removed with them.
  let keep = false;
  try {
    if (sandbox && snapshot && storage) {
      const workspace = options.workspace ?? {};
      try {
        const saved = await saveBack({
          storage,
          sandbox,
          snapshot,
          exclude: [...(workspace.exclude ?? DEFAULT_EXCLUDE), ...(workspace.leaveOut ?? [])],
          ...(workspace.applyDeletes ? { applyDeletes: true } : {}),
          ...(workspace.limits ? { limits: workspace.limits } : {}),
          ...(workspace.retry ? { retry: workspace.retry } : {}),
        });
        result = withSaved(result, saved, workspace.applyDeletes ?? false);
      } catch (error) {
        keep = true;
        if (error instanceof SaveBackError) result = withSaved(result, error.partial, workspace.applyDeletes ?? false);
        const keptFor = duration(options.keepFailedMs ?? KEEP_FAILED_SANDBOX_MS);
        options.log('Could not save the changed files; the sandbox is kept', { error: errorMessage(error), sandbox: sandbox.id, keptFor });
        result = {
          ...result,
          status: result.status === 'finished' ? 'failed' : result.status,
          saveError: `${errorMessage(error)} The run's sandbox is kept for ${keptFor}, so they can be recovered.`,
        };
      }
    }
  } finally {
    if (keep && sandbox) {
      const kept = sandbox;
      const keptMs = options.keepFailedMs ?? KEEP_FAILED_SANDBOX_MS;
      // Marked, so a worker that starts again meanwhile leaves it alone until then.
      await kept.keep?.(new Date(Date.now() + keptMs)).catch((error: unknown) =>
        options.log('Could not mark the sandbox as kept; a worker that starts again removes it', { error: errorMessage(error), sandbox: kept.id }),
      );
      const timer = setTimeout(() => {
        void kept.stop().catch((error: unknown) => options.log('Could not remove a kept sandbox', { error: errorMessage(error), sandbox: kept.id }));
      }, keptMs);
      timer.unref?.();
    } else {
      await sandbox?.stop().catch((error: unknown) => options.log('Could not remove the sandbox', { error: errorMessage(error) }));
    }
  }
  return result;
}

/** "an hour", "10 minutes", "5 seconds". */
function duration(ms: number): string {
  if (ms === 60 * 60_000) return 'an hour';
  if (ms >= 60_000) {
    const minutes = Math.round(ms / 60_000);
    return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  }
  const seconds = Math.max(1, Math.round(ms / 1000));
  return `${seconds} second${seconds === 1 ? '' : 's'}`;
}

/** The result with what save-back did: what it saved, and what it did not save and why. */
function withSaved(result: HarnessResult, saved: SaveResult, applyDeletes: boolean): HarnessResult {
  const changedFiles = [...saved.saved, ...saved.created, ...(applyDeletes ? saved.deleted : [])].sort();
  return {
    ...result,
    changedFiles,
    ...(saved.conflicts.length > 0 ? { conflicts: saved.conflicts.map((item) => item.path) } : {}),
    ...(saved.skipped.length > 0 ? { skipped: saved.skipped } : {}),
    ...(!applyDeletes && saved.deleted.length > 0 ? { deleted: saved.deleted } : {}),
  };
}
