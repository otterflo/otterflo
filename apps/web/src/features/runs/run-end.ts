import type { RunState } from "@/features/chats/run-state";
import type { ActiveRunKind } from "./api";
import { displayNameOfPath } from "@/features/files/display-name";
import { fileTitle, openOf, outcomeOf, type RunningOpen, type RunOutcome } from "./running";

/*
 * When a run the person started ends, wherever they are (the end-of-run notices): a toast with
 * "See it", which leads to its chat, its task or the file it fixed; a system notification when the
 * page is in the background and the browser already allows them. A run is told once, and only one this
 * tab saw at work: opening an old chat replays its events, and that is no news. A run that ended
 * on its own page (its chat or task open) already shows how it ended there, so it gets no toast.
 * Plain TypeScript: the watcher and the words are tested without a browser.
 */

/** A run at work, as the watcher keeps it. */
export interface WatchedRun {
  runId: string;
  kind: ActiveRunKind;
  /** The Running list's title: the chat's, the task's, "Fixing …", the routine's name. */
  title: string;
  agentId?: string;
  agentName: string;
  startedBy: string;
  chatId?: string | null;
  taskId?: string | null;
  /** A fix run's file. */
  path?: string | null;
}

export interface RunEndNotice {
  runId: string;
  kind: ActiveRunKind;
  outcome: Exclude<RunOutcome, "working">;
  /** "Otterflo fixed Instagram feed ad 4:5", "Otterflo changed 3 files", "Claude Code finished Draft launch emails". */
  title: string;
  /** The chat's or the task's name, when the title says only what changed. */
  where: string | null;
  /** The run's own words when it couldn't do it. */
  reason: string | null;
  agentId?: string;
  agentName: string;
  changedFiles: string[];
  chatId: string | null;
  taskId: string | null;
  path: string | null;
  /** The name the Running list used, for the run sheet. */
  runTitle: string;
}

type EndedState = Pick<RunState, "status" | "ended" | "changedFiles" | "summary" | "error" | "stoppedBy" | "run">;

/** What the run is about, in a sentence's object: the file, the task, the chat's title. */
function objectOf(run: Pick<WatchedRun, "kind" | "title" | "path" | "taskId">): string {
  if (run.kind === "fix") return run.path ? fileTitle(run.path) : "the file";
  if (run.kind === "task" && run.taskId) return run.title ? `${run.taskId} ${run.title}` : run.taskId;
  return run.title || "the chat";
}

/** The toast's line: what happened, in the agent's name. `changed`: the files it changed. */
export function endTitle(run: Pick<WatchedRun, "kind" | "title" | "path" | "taskId" | "agentName">, outcome: Exclude<RunOutcome, "working">, changed: readonly string[] = []): string {
  const agent = run.agentName || "The agent";
  if (outcome === "finished" && changed.length > 0) return `${agent} changed ${changed.length === 1 ? displayNameOfPath(changed[0]!) : `${changed.length.toLocaleString("en-US")} files`}`;
  const what = objectOf(run);
  switch (outcome) {
    case "fixed":
      return `${agent} fixed ${what}`;
    case "unfixed":
      return `${agent} couldn't fix ${what}`;
    case "finished":
      return `${agent} finished ${what}`;
    case "failed":
      return `${agent} couldn't finish ${what}`;
    case "stopped":
      return `${agent} stopped: ${what}`;
  }
}

/** Where "See it" leads: the run's own chat or task, else the file it fixed, else the run by itself. */
export function seeItAt(notice: RunEndNotice): RunningOpen | { to: "file"; path: string } {
  const target = openOf({ id: notice.runId, kind: notice.kind, title: notice.runTitle, target: { chatId: notice.chatId ?? undefined, taskId: notice.taskId ?? undefined, path: notice.path ?? undefined } });
  return target.to === "sheet" && notice.outcome === "fixed" && notice.path ? { to: "file", path: notice.path } : target;
}

export class RunEndWatcher {
  readonly #viewerId: string;
  readonly #watched = new Map<string, WatchedRun>();
  readonly #told = new Set<string>();

  constructor(viewerId: string) {
    this.#viewerId = viewerId;
  }

  /** Runs at work: the person's own are watched until they end. */
  watch(runs: Iterable<WatchedRun>): void {
    for (const run of runs) {
      if (run.startedBy !== this.#viewerId || this.#told.has(run.runId)) continue;
      this.#watched.set(run.runId, { ...this.#watched.get(run.runId), ...run });
    }
  }

  isWatching(runId: string): boolean {
    return this.#watched.has(runId);
  }

  /**
   * The run ended (its last event arrived, or its run says so): the notice, once. Null for a run
   * this tab didn't see at work, and for one the person stopped themselves.
   */
  ended(runId: string, state: EndedState): RunEndNotice | null {
    const run = this.#watched.get(runId);
    if (!run) return null;
    const outcome = outcomeOf(run.kind, state);
    if (outcome === "working") return null;
    this.#watched.delete(runId);
    this.#told.add(runId);
    if (outcome === "stopped" && (!state.stoppedBy || state.stoppedBy.userId === this.#viewerId)) return null;
    const words = (state.summary ?? state.error ?? state.run?.summary ?? state.run?.error ?? "").trim();
    return {
      runId,
      kind: run.kind,
      outcome,
      title: endTitle(run, outcome, state.changedFiles),
      where: outcome === "finished" && state.changedFiles.length > 0 ? objectOf(run) : null,
      reason: outcome === "unfixed" || outcome === "failed" ? words || null : null,
      agentId: run.agentId,
      agentName: run.agentName,
      changedFiles: [...state.changedFiles],
      chatId: run.chatId ?? state.run?.chatId ?? null,
      taskId: run.taskId ?? state.run?.taskId ?? null,
      path: run.path ?? state.run?.path ?? null,
      runTitle: run.title,
    };
  }

  /** Watched runs the list doesn't have any more: they ended without their events reaching this tab. */
  missing(listed: ReadonlySet<string>): string[] {
    return [...this.#watched.keys()].filter((runId) => !listed.has(runId));
  }
}

/** Whether a toast tells it: not when the run's own chat or task is open, which shows the end in place. */
export function toastsHere(notice: Pick<RunEndNotice, "chatId" | "taskId" | "kind">, open: { chatId: string | null; taskId: string | null }): boolean {
  if (notice.kind === "fix") return true;
  if (notice.taskId && open.taskId && notice.taskId.toLowerCase() === open.taskId.toLowerCase()) return false;
  if (notice.chatId && open.chatId && notice.chatId === open.chatId) return false;
  return true;
}

/** Whether a system notification may go out: the page is in the background and the browser already allows them. */
export function notifiesSystem(env: { hidden: boolean; permission: string | null }): boolean {
  return env.hidden && env.permission === "granted";
}
