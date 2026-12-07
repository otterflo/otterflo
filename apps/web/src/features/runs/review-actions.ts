import { useSyncExternalStore } from "react";
import type { FileReviewRecord } from "@/features/files/file-reviews";
import { pendingAgentChanges } from "@/features/files/review";
import type { AgentRef, Version } from "@/lib/storage/types";
import type { ReviewFile } from "./to-review";

/*
 * Keep all and Rewind all (W05's Keep and Rewind, for many files): wherever several of an agent's
 * changes wait for one person, in the run sheet, an end-of-run toast, To review and a file's Keep
 * bar. Keep all writes this device's kept map once for every file, then records each on the server
 * so the Inbox follows. Rewind all puts each file back to its version from before the agent, one
 * after another, deleting files the agent made (after asking once), and offers one Undo that
 * brings the agent's versions back. Plain TypeScript with injected storage, so tests drive it.
 */

export interface ReviewDeps {
  /** This device's kept map, written once (FilesStore.keepMany). */
  keepMany(entries: ReadonlyArray<{ nodeId: string; version: number }>): void;
  /** The server's records (recordFileReviews), best effort. */
  record(records: readonly FileReviewRecord[]): Promise<unknown>;
  /** A file's versions, newest or oldest first. */
  versions(nodeId: string): Promise<Version[]>;
  /** The newest version the person reviewed, on this device or the server. */
  reviewed(nodeId: string): number | null;
  restore(nodeId: string, version: number): Promise<boolean>;
  remove(nodeId: string): Promise<boolean>;
  /** A file's newest content, so Undo can bring back a file Rewind deleted. */
  read(nodeId: string): Promise<{ blob: Blob; mediaType: string | null }>;
  /** Makes the file again, for Undo. */
  recreate(input: { parentId: string; name: string; blob: Blob; mediaType: string | null }): Promise<boolean>;
}

/** Keep all: one write of the kept map, then the server's records. Answers how many files it kept. */
export function keepAll(files: readonly ReviewFile[], deps: Pick<ReviewDeps, "keepMany" | "record">): number {
  if (files.length === 0) return 0;
  deps.keepMany(files.map((file) => ({ nodeId: file.nodeId, version: file.version })));
  void deps.record(files.map((file) => ({ nodeId: file.nodeId, version: file.version, decision: "kept" as const, agent: file.agent })));
  return files.length;
}

/** What Rewind does to one file: back to the version before the agent's, or delete a file it made. */
export type RewindStep =
  | { kind: "restore"; file: ReviewFile; version: number; latest: number; agent: AgentRef }
  | { kind: "delete"; file: ReviewFile; latest: number; agent: AgentRef };

export interface RewindPlan {
  steps: RewindStep[];
  /** The files the agent made: Rewind deletes them, so it asks first. */
  created: ReviewFile[];
}

/** Reads each file's versions and decides what Rewind does to it. Files nothing waits on any more are left out. */
export async function planRewind(files: readonly ReviewFile[], deps: Pick<ReviewDeps, "versions" | "reviewed">): Promise<RewindPlan> {
  const steps: RewindStep[] = [];
  for (const file of files) {
    const versions = await deps.versions(file.nodeId).catch(() => null);
    if (!versions) continue;
    const changes = pendingAgentChanges(versions, deps.reviewed(file.nodeId));
    if (!changes) continue;
    steps.push(
      changes.baseVersion === null
        ? { kind: "delete", file, latest: changes.latestVersion, agent: changes.agent }
        : { kind: "restore", file, version: changes.baseVersion, latest: changes.latestVersion, agent: changes.agent },
    );
  }
  return { steps, created: steps.filter((step) => step.kind === "delete").map((step) => step.file) };
}

/** How to undo one file's Rewind: bring back the agent's version, or make the deleted file again. */
export type UndoStep =
  | { kind: "restore"; nodeId: string; version: number }
  | { kind: "recreate"; parentId: string; name: string; blob: Blob; mediaType: string | null };

export interface RewindResult {
  rewound: number;
  deleted: number;
  failed: number;
  undo: UndoStep[];
}

/** Rewinds file by file. A failure is counted and the rest go on; each file says itself why it failed. */
export async function runRewind(plan: RewindPlan, deps: ReviewDeps): Promise<RewindResult> {
  const result: RewindResult = { rewound: 0, deleted: 0, failed: 0, undo: [] };
  const records: FileReviewRecord[] = [];
  const kept: Array<{ nodeId: string; version: number }> = [];
  for (const step of plan.steps) {
    if (step.kind === "restore") {
      if (!(await deps.restore(step.file.nodeId, step.version))) {
        result.failed += 1;
        continue;
      }
      result.rewound += 1;
      result.undo.push({ kind: "restore", nodeId: step.file.nodeId, version: step.latest });
      records.push({ nodeId: step.file.nodeId, version: step.latest, decision: "rewound", agent: step.agent, rewoundTo: step.version });
      kept.push({ nodeId: step.file.nodeId, version: step.latest });
      continue;
    }
    // Read before it goes, so Undo can make it again; recorded first, as a deleted file can't be.
    const content = await deps.read(step.file.nodeId).catch(() => null);
    await deps.record([{ nodeId: step.file.nodeId, version: step.latest, decision: "rewound", agent: step.agent }]);
    if (!(await deps.remove(step.file.nodeId))) {
      result.failed += 1;
      continue;
    }
    result.rewound += 1;
    result.deleted += 1;
    kept.push({ nodeId: step.file.nodeId, version: step.latest });
    const parentId = step.file.node.parentId;
    if (content && parentId) result.undo.push({ kind: "recreate", parentId, name: step.file.name, blob: content.blob, mediaType: content.mediaType });
  }
  if (kept.length) deps.keepMany(kept);
  if (records.length) void deps.record(records);
  return result;
}

/** Undo: the agent's versions back, and the files Rewind deleted made again. Answers how many came back. */
export async function undoRewind(undo: readonly UndoStep[], deps: Pick<ReviewDeps, "restore" | "recreate">): Promise<number> {
  let back = 0;
  for (const step of undo) {
    const ok = step.kind === "restore" ? await deps.restore(step.nodeId, step.version) : await deps.recreate(step);
    if (ok) back += 1;
  }
  return back;
}

/** The toast after Rewind all: "Rewound 3 files", "Rewound 2 files and deleted 1 the agent made". */
export function rewindSummary(result: Pick<RewindResult, "rewound" | "deleted" | "failed">): string {
  if (result.rewound === 0) return result.failed === 1 ? "Couldn't rewind the file" : "Couldn't rewind the files";
  const restored = result.rewound - result.deleted;
  if (result.deleted === 0) return restored === 1 ? "Rewound 1 file" : `Rewound ${restored} files`;
  if (restored === 0) return result.deleted === 1 ? "Deleted the file the agent made" : `Deleted the ${result.deleted} files the agent made`;
  return `Rewound ${restored === 1 ? "1 file" : `${restored} files`} and deleted ${result.deleted} the agent made`;
}

// Keep all and Rewind all, with what they tell the person -------------------------------------------

/** What Keep all and Rewind all tell the person: sonner's `toast`, or a fake in tests. */
export interface ReviewNotify {
  (message: string, options?: { action?: { label: string; onClick: () => void } }): unknown;
  success: (message: string) => unknown;
}

/** Keep all, then a toast: "Kept 3 files". */
export function keepAllFiles(files: readonly ReviewFile[], deps: Pick<ReviewDeps, "keepMany" | "record">, notify: ReviewNotify): number {
  const count = keepAll(files, deps);
  if (count > 0) notify.success(count === 1 ? `Kept ${files[0]!.name}` : `Kept ${count} files`);
  return count;
}

/**
 * Rewind all: decides each file's step, asks once (`ask`) when it would delete files the agent
 * made, then rewinds them one by one and tells the person in one toast, with Undo.
 */
export async function rewindAllFiles(
  files: readonly ReviewFile[],
  deps: ReviewDeps,
  notify: ReviewNotify,
  ask: (question: RewindAsk) => void = askToRewind,
): Promise<RewindResult | null> {
  const plan = await planRewind(files, deps);
  if (plan.steps.length === 0) return null;
  const go = async () => {
    const result = await runRewind(plan, deps);
    if (result.rewound === 0) return result;
    const undo = result.undo;
    notify(rewindSummary(result), {
      ...(undo.length > 0
        ? {
            action: {
              label: "Undo",
              onClick: () =>
                void undoRewind(undo, deps).then((back) => {
                  if (back > 0) notify(back === 1 ? "Brought back the agent's version" : `Brought back the agent's versions of ${back} files`);
                }),
            },
          }
        : {}),
    });
    return result;
  };
  if (plan.created.length === 0) return go();
  return new Promise((resolve) => {
    ask({ files: plan.steps.length, created: plan.created, confirm: () => void go().then(resolve), cancel: () => resolve(null) });
  });
}

// Asking once before Rewind all deletes files ----------------------------------------------------

export interface RewindAsk {
  files: number;
  created: ReviewFile[];
  confirm: () => void;
  cancel?: () => void;
}

let asking: RewindAsk | null = null;
const askListeners = new Set<() => void>();

function setAsk(next: RewindAsk | null): void {
  asking = next;
  for (const listener of askListeners) listener();
}

/** Asks the person once (the overlay's dialog shows it); `confirm` goes on. */
export function askToRewind(ask: RewindAsk): void {
  setAsk(ask);
}

export function answerRewindAsk(confirmed: boolean): void {
  const ask = asking;
  setAsk(null);
  if (confirmed) ask?.confirm();
  else ask?.cancel?.();
}

export function currentRewindAsk(): RewindAsk | null {
  return asking;
}

export function useRewindAsk(): RewindAsk | null {
  return useSyncExternalStore(
    (listener) => {
      askListeners.add(listener);
      return () => askListeners.delete(listener);
    },
    currentRewindAsk,
    () => null,
  );
}
