import type { AgentRef, ChangeKind } from "@/lib/storage/types";

/*
 * What `GET /v1/workspaces/:id/history` answers (contracts/product-api.md, "History"): what changed
 * in files, in repos and in routines, each list newest first. The API leaves out everything the
 * reader can't open, and says null for what they may not know or nobody does.
 */

export interface HistoryPerson {
  userId: string;
  name: string;
}

/** Saves of one file by one person or one run, at most 30 minutes apart. Anything else done to a file or a folder is a change of its own. */
export interface HistoryChange {
  /** Its newest event. A change that goes on gets a new one. */
  id: string;
  /** Its oldest event, which stays. */
  firstId: string;
  nodeId: string;
  rootId: string;
  /** Null when the reader can't open that folder now. */
  parentId: string | null;
  nodeKind: "file" | "folder";
  /** What it was called then, and where it was. */
  name: string;
  path: string;
  mediaType: string | null;
  /** `create` also for a file that was made and saved again since. `restore` is two things: the same version before and after is a deleted one that came back, anything else an older version put back. */
  kind: ChangeKind;
  /** Null: it was made here, or no version was saved. */
  fromVersion: number | null;
  version: number | null;
  /** Renamed or moved: where it was before, when the reader can open that place now. */
  before: { name: string; path: string; parentId: string } | null;
  /** It isn't there now. */
  gone: boolean;
  by: HistoryPerson & { agent: AgentRef | null; runId: string | null; device: string | null };
  startedAt: string;
  at: string;
}

export interface HistoryRun {
  id: string;
  kind: "chat" | "task" | "fix";
  status: string;
  agent: AgentRef;
  person: HistoryPerson;
  /** Only on the reader's own runs. */
  chatId: string | null;
  taskId: string | null;
  /** Only when the reader can read the routine's folder. */
  routine: { id: string; name: string } | null;
  finishedAt: string | null;
}

/** What an agent did in a repo in one turn. */
export interface HistoryRepoChange {
  /** The turn's; the branch's for work nobody reported a turn for. */
  id: string;
  /** What a route that asks for a branch takes. */
  branchId: string;
  /** Null when the reader can't read the conversation. */
  runId: string | null;
  turn: number | null;
  mountId: string;
  /** `owner/name`. */
  repo: string;
  /** The repo's own name, without its owner. */
  name: string;
  path: string;
  teamId: string;
  nodeId: string | null;
  branch: string | null;
  /** The pull request's, else the newest commit's subject, else "Changes in" the repo. */
  title: string;
  agent: AgentRef;
  person: HistoryPerson;
  routine: { id: string; name: string } | null;
  /** Only for the reader's own chats. */
  chatId: string | null;
  /** This turn alone. Null: nobody counted. */
  added: number | null;
  removed: number | null;
  files: number | null;
  commits: number | null;
  pushed: boolean;
  undo: "pending" | "done" | "conflict" | "failed" | null;
  pullRequest: { number: number; title: string; state: "open" | "closed" | "merged"; draft: boolean; url: string } | null;
  at: string;
}

export interface HistoryRoutineChange {
  id: string;
  routine: { id: string; name: string };
  teamId: string;
  version: number;
  kind: "created" | "changed" | "paused" | "resumed" | "taken_over";
  /** Why it was paused. */
  reason: string | null;
  fields: string[];
  /** Null: Otterflo itself. */
  by: HistoryPerson | null;
  agent: AgentRef | null;
  runId: string | null;
  chatId: string | null;
  /** Only the fields that changed, as `PATCH /v1/routines/:id` takes them. */
  before: object | null;
  after: object | null;
  at: string;
}

export interface HistoryAnswer {
  /** When the reader's last visit ended; null before their first one is over. */
  since: string | null;
  changes: HistoryChange[];
  /** The runs those name, each once. */
  runs: HistoryRun[];
  repoChanges: HistoryRepoChange[];
  routineChanges: HistoryRoutineChange[];
  /** Null: nothing older. A page can be short, or empty, and still have one. */
  nextCursor: string | null;
}

/** Each thing once: where two pages have it, as `better` says, else as the page read last has it. */
function once<T>(lists: readonly (readonly T[])[], keyOf: (item: T) => string, better: (item: T, other: T) => boolean = () => false): T[] {
  const found = new Map<string, T>();
  for (const item of lists.flat()) {
    const key = keyOf(item);
    const other = found.get(key);
    if (other === undefined || better(item, other)) found.set(key, item);
  }
  return [...found.values()];
}

const newestFirst = (a: { id: string }, b: { id: string }) => Number(b.id) - Number(a.id);
const byTime = (a: { at: string }, b: { at: string }) => Date.parse(b.at) - Date.parse(a.at);

/**
 * Pages of History as one answer. Give the pages with the one read last first: page 1 again after
 * something changed, then the pages from before. A change that went on since is in there once, grown.
 */
export function joinPages(pages: readonly HistoryAnswer[]): HistoryAnswer {
  return {
    since: pages[0]?.since ?? null,
    changes: once(pages.map(({ changes }) => changes), ({ firstId }) => firstId, (change, other) => Number(change.id) > Number(other.id)).sort(newestFirst),
    runs: once(pages.map(({ runs }) => runs), ({ id }) => id),
    repoChanges: once(pages.map(({ repoChanges }) => repoChanges), ({ id }) => id).sort(byTime),
    routineChanges: once(pages.map(({ routineChanges }) => routineChanges), ({ id }) => id).sort(byTime),
    nextCursor: pages[pages.length - 1]?.nextCursor ?? null,
  };
}
