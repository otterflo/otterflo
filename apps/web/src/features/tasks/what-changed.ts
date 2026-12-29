import { changedThings, type ChangedThings } from "@/features/chats/change-rows";
import type { RunFileChange } from "@/features/chats/run-types";
import { isUndone } from "@/features/chats/turn-things";
import type { PageLine } from "@/features/files/home/previews";
import { startAgainInput } from "@/features/runners/run-wait";
import { isHiddenHelper, type Helper, type HelperRow } from "@/features/swarms/types";
import type { TreeState } from "@/lib/tree/tree-state";
import type { ActivityItem, Run, StartRunInput, TaskSummary } from "./types";

/*
 * What an agent's finished work on a task left behind: the things it changed, those of the subagents it
 * started, and the words that send it back to go on. Plain functions; ./changed-files.tsx and
 * ./change-words.tsx draw it.
 */

/** The newest run that finished, from a task's activity (oldest first). One that failed or was stopped after it doesn't put its work away. */
export function finishedRun(items: readonly ActivityItem[] | undefined): Run | null {
  return items?.findLast(({ type, run }) => type === "run" && run?.status === "finished")?.run ?? null;
}

/**
 * The things a run changed, for this reader: a design's files are the design, a task's file the task.
 * What is gone, or isn't theirs to open, is only named. `undone`: what they took back stays, and says so.
 */
export function runThings(paths: readonly string[], files: readonly RunFileChange[], tree: TreeState, undone: ReadonlySet<string>): ChangedThings {
  return changedThings(paths, files, tree, (row) => isUndone(row, [], undone));
}

/** The subagents whose work has files in it. One the reader can't see is left out, and nothing says that there is one. */
export const helpersWithFiles = (helpers: readonly HelperRow[]): Helper[] => helpers.filter((row): row is Helper => !isHiddenHelper(row) && row.run !== null && (row.review?.files ?? 0) > 0);

/**
 * How many files an agent's work changed, its subagents' with it. It counts what the run's own line in the
 * activity and the task's row in a list count.
 */
export const filesOf = (paths: readonly string[], helpers: readonly Helper[]): number => paths.length + helpers.reduce((sum, { review }) => sum + (review?.files ?? 0), 0);

/**
 * Whether this person can say what should change in finished work. Their words start the same agent
 * again, so its task has to read as one. While an agent works the line isn't there, but for words that
 * were being written when it began (`words`): those stay until they are sent.
 */
export function canSayMore({ task, run, canChange, words }: { task: Pick<TaskSummary, "id" | "status" | "running" | "error">; run: Run | null; canChange: boolean; words: string }): boolean {
  if (!run || !canChange || !task.id || task.error || task.status === "canceled") return false;
  return !task.running || words.trim() !== "";
}

/**
 * What starts the agent again with new words. The person's own run goes on as it was: the same model, place
 * and budget. Of someone else's only the agent is the same, since the rest was theirs: their computer,
 * their plan. A plan was agreed on before, so it goes to work.
 */
export function againInput(run: Run, me: string, note: string): StartRunInput {
  if (run.startedBy.userId !== me) return { agent: run.agent.id, note };
  const { planFirst: _planned, ...same } = startAgainInput(run);
  return { ...(same as Omit<StartRunInput, "note">), note };
}

/** How a new page starts: its title, and the first words under it. */
export interface PageStart {
  title: string | null;
  text: string[];
}

/** A page's title and what comes right after it, from its first lines (`pageLines`). Null for an empty one. */
export function pageStart(lines: readonly PageLine[]): PageStart | null {
  const titled = lines[0]?.kind === "heading";
  const text = lines.slice(titled ? 1 : 0).flatMap((line) => (line.kind === "text" ? [line.text] : []));
  return titled || text.length ? { title: titled ? lines[0]!.text : null, text: text.slice(0, 2) } : null;
}
