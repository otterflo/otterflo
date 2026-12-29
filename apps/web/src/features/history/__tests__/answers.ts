import { changeEntries, type ChangeEntry } from "@/features/changes/change-entries";
import type { HistoryAnswer, HistoryChange, HistoryRepoChange, HistoryRoutineChange, HistoryRun } from "@/features/changes/history-answer";
import { loadTree, emptyTree, type TreeState } from "@/lib/tree/tree-state";
import { node } from "@/test/fixtures";

/*
 * Answers of `GET …/history` for tests. A change's id is also its place in time: number 9 was made nine
 * minutes after eight o'clock.
 */

/** Alex Morgan reads it. */
export const ME = "u_alex";
export const OTTERFLO = { id: "otterflo", name: "Otterflo" };

export const at = (minute: number) => new Date(Date.UTC(2026, 11, 28, 8, minute)).toISOString();

export function change(id: number, more: Partial<HistoryChange> = {}): HistoryChange {
  const nodeId = more.nodeId ?? "brief";
  return {
    id: String(id),
    firstId: String(id),
    nodeId,
    rootId: "m",
    parentId: "m",
    nodeKind: "file",
    name: `${nodeId}.md`,
    path: `/Marketing/${nodeId}.md`,
    mediaType: "text/markdown",
    kind: "update",
    fromVersion: 1,
    version: 2,
    before: null,
    gone: false,
    by: { userId: "u_riley", name: "Riley Moore", agent: null, runId: null, device: null },
    startedAt: at(id),
    at: at(id),
    ...more,
  };
}

export function repoChange(minute: number, more: Partial<HistoryRepoChange> = {}): HistoryRepoChange {
  return {
    id: `turn-${minute}`,
    branchId: "branch-1",
    runId: "run-1",
    turn: 1,
    mountId: "mount-1",
    repo: "acme/acme-app",
    name: "acme-app",
    path: "/Marketing/acme-app",
    teamId: "team-m",
    nodeId: null,
    branch: "otterflo/faster-list",
    title: "The customer list opens faster",
    agent: { id: "otterflo", name: "Otterflo" },
    person: { userId: "u_alex", name: "Alex Morgan" },
    routine: null,
    chatId: "chat-1",
    added: 64,
    removed: 21,
    files: 3,
    commits: 1,
    pushed: true,
    undo: null,
    pullRequest: null,
    at: at(minute),
    ...more,
  };
}

export function routineChange(minute: number, more: Partial<HistoryRoutineChange> = {}): HistoryRoutineChange {
  return {
    id: `routine-${minute}`,
    routine: { id: "digest", name: "Weekly bug digest" },
    teamId: "team-m",
    version: 2,
    kind: "changed",
    reason: null,
    fields: ["instruction"],
    by: { userId: "u_alex", name: "Alex Morgan" },
    agent: null,
    runId: null,
    chatId: null,
    before: { instruction: "Start with the bug" },
    after: { instruction: "Start with the customer" },
    at: at(minute),
    ...more,
  };
}

export const answer = (more: Partial<HistoryAnswer> = {}): HistoryAnswer => ({ since: null, changes: [], runs: [], repoChanges: [], routineChanges: [], nextCursor: null, ...more });

/** One of the reader's own runs, over by half past. */
export const run = (id: string, more: Partial<HistoryRun> = {}): HistoryRun => ({
  id,
  kind: "chat",
  status: "finished",
  agent: OTTERFLO,
  person: { userId: ME, name: "Alex Morgan" },
  chatId: "chat-1",
  taskId: null,
  routine: null,
  finishedAt: at(30),
  ...more,
});

/** `by` of a change that Otterflo made in a run. */
export const byAgent = (runId: string, person = { userId: ME, name: "Alex Morgan" }) => ({ ...person, agent: OTTERFLO, runId, device: null });

/** The lines Alex reads of an answer, the newest first. */
export const linesOf = (from: HistoryAnswer, tree: TreeState): ChangeEntry[] =>
  changeEntries(from, { tree, me: ME, timeZone: "America/Chicago" }).flatMap(({ entries }) => entries);

/** A page with these changes, the newest first, and where the next one goes on. */
export const page = (changes: Array<number | HistoryChange>, nextCursor: string | null = null, more: Partial<HistoryAnswer> = {}): HistoryAnswer =>
  answer({ changes: changes.map((each) => (typeof each === "number" ? change(each) : each)), nextCursor, ...more });

/** Marketing with its files, by name without the ending. */
export function treeWith(names: readonly string[], more: Parameters<typeof node>[0][] = []): TreeState {
  return loadTree(emptyTree, {
    cursor: "10",
    full: true,
    removed: [],
    nodes: [node({ id: "m", name: "Marketing", kind: "folder" }), ...names.map((name) => node({ id: name, name: `${name}.md`, parentId: "m", rootId: "m", path: `/Marketing/${name}.md` })), ...more.map(node)],
  });
}
