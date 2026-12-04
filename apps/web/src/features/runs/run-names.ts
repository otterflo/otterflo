import type { ActiveRunKind } from "./api";

/*
 * What this tab has seen each run called, by id: To review names a group of files by the run
 * that made them ("Fixing Instagram feed ad 4:5"), and the Running list, the run sheet and the
 * end-of-run notices learn those names. For the page's life; a run nobody named here goes by its
 * agent ("Claude Code's changes").
 */

export interface RunName {
  title: string;
  kind: ActiveRunKind;
}

const names = new Map<string, RunName>();

export function rememberRunName(runId: string, name: RunName): void {
  if (!runId || !name.title) return;
  names.set(runId, name);
}

export function runNameOf(runId: string | null | undefined): RunName | null {
  return runId ? (names.get(runId) ?? null) : null;
}

/** A group's label in To review: the run's name, else "<agent>'s changes". */
export function reviewGroupLabel(group: { runId: string | null; agent: { name: string } }): string {
  return runNameOf(group.runId)?.title ?? `${group.agent.name || "The agent"}'s changes`;
}
