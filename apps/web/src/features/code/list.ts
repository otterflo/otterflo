import { infiniteQueryOptions, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import type { RunningRow } from "@/features/runs/running";
import { codeApi, codeKeys } from "./api";
import type { MadeBy } from "./change-view";
import { asksReader, runToShow, workWords } from "./working-on";

/*
 * Every change in the repositories a person can open, in one list: what is open, and what was merged
 * (`GET /v1/workspaces/:id/code-changes`, contracts/git-changes.md). The side panel, the lists and a
 * repository's page all read it here, so they ask once and say the same.
 */

export type ListState = "open" | "merged";
export const LIST_NAMES: Readonly<Record<ListState, string>> = { open: "Open changes", merged: "Merged" };

/** A change: a pull request, or the branch of a chat or a task that has none yet. */
export interface CodeChange {
  /** `<repository>:<number>`, or the branch's own id while it has no pull request. */
  id: string;
  mountId: string;
  /** `acme/api`. */
  repo: string;
  /** `api`. */
  name: string;
  teamId: string;
  /** The repository's folder in the tree. */
  nodeId: string | null;
  number: number | null;
  url: string | null;
  title: string;
  state: ListState;
  draft: boolean;
  /** Null for the branch of a conversation the reader can't open. */
  branch: string | null;
  /** GitHub would merge its newest commit now. Null when nobody knows. */
  ready: boolean | null;
  by: { agent: { id: string; name: string } | null; person: MadeBy["person"] };
  /** Only when the reader can open it. */
  chatId: string | null;
  taskId: string | null;
  /** Null when it isn't known, which is not the same as none. */
  changes: { files: number; added: number; removed: number } | null;
  /** When it last moved, or when it was merged. */
  at: string;
}

/** Why GitHub couldn't be asked about a repository just now. */
export type UnreadReason = "disconnected" | "rate_limited" | "unreachable";

export interface CodeChanges {
  items: CodeChange[];
  counts: { open: number; openCapped: boolean; merged: number; byMount: Record<string, number | null> };
  nextCursor: string | null;
  unread: Array<{ mountId: string; reason: UnreadReason }>;
}

/** As many as the API gives at once: the panel and the first page of the lists are one read. */
const PAGE = 50;

/** One of the two lists, for every repository or for one of them. */
export const changesQuery = (workspaceId: string, state: ListState, mountId: string | null = null) =>
  infiniteQueryOptions({
    queryKey: codeKeys.list(workspaceId, state, mountId),
    queryFn: ({ pageParam }) => codeApi.changes(workspaceId, { state, mountId, limit: PAGE, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    retry: false,
    staleTime: 15_000,
  });

/** The rows of the pages that were read. One that moved up while somebody paged is there once. */
export function rowsOf(data: Pick<InfiniteData<CodeChanges>, "pages"> | undefined): CodeChange[] {
  const seen = new Set<string>();
  return (data?.pages ?? []).flatMap(({ items }) => items.filter(({ id }) => !seen.has(id) && seen.add(id)));
}

/** A change that is in a list on this device already, so its page can start with what the list knows. */
export function listedChange(queryClient: QueryClient, workspaceId: string, is: (change: CodeChange) => boolean): CodeChange | null {
  for (const [, data] of queryClient.getQueriesData<InfiniteData<CodeChanges>>({ queryKey: codeKeys.changes(workspaceId) })) {
    const found = rowsOf(data).find(is);
    if (found) return found;
  }
  return null;
}

// Counts --------------------------------------------------------------------------------------------------

/** At most this many open pull requests of a repository are in the list. */
const CAP = 100;
const words = (number: number, more: boolean) => `${number.toLocaleString("en-US")}${more ? "+" : ""}`;

/** "3", "100+": how many are open, all together. Nothing for none. */
export function openCount(counts: CodeChanges["counts"] | undefined): string | null {
  return counts && counts.open > 0 ? words(counts.open, counts.openCapped) : null;
}

/** How many are open in these repositories: a repository's own, or a team folder's. Null when that isn't known of one of them. */
export function openIn(counts: CodeChanges["counts"] | undefined, mountIds: readonly string[]): string | null {
  if (!counts) return null;
  let open = 0;
  let more = false;
  for (const id of mountIds) {
    const count = counts.byMount[id];
    if (count === null || count === undefined) return null;
    open += count;
    more ||= counts.openCapped && count >= CAP;
  }
  return open > 0 ? words(open, more) : null;
}

// What a row shows --------------------------------------------------------------------------------------------

/** `asks`: an agent on it waits for the reader. `working`: one is at work on it. `ready`: it can be merged. */
export type RowState = "asks" | "working" | "ready";

/** What a change's row says at its end, or null. While an agent is on it nobody calls it ready. */
export function rowState(change: Pick<CodeChange, "chatId" | "taskId" | "ready" | "state">, runs: readonly RunningRow[]): RowState | null {
  const run = runToShow(runs, change);
  if (run) return asksReader(run) ? "asks" : workWords(run, "").state === "working" ? "working" : null;
  return change.state === "open" && change.ready === true ? "ready" : null;
}

const NEED: Record<RowState, number> = { asks: 0, working: 1, ready: 2 };

/**
 * A repository's few rows in the side panel: what waits for the reader, what an agent is at work on,
 * what is ready, then the newest. The one that is open (`keep`) is always among them. What waits for the
 * reader stands first; the others keep the list's order, so a tag that comes and goes moves no row.
 */
export function panelRows<Change extends CodeChange>(changes: readonly Change[], state: (change: Change) => RowState | null, most: number, keep?: (change: Change) => boolean): Change[] {
  const need = new Map(changes.map((change) => [change.id, keep?.(change) ? -1 : (NEED[state(change)!] ?? 3)]));
  const asks = new Set(changes.filter((change) => state(change) === "asks"));
  const by = (one: Change, other: Change) => need.get(one.id)! - need.get(other.id)!;
  const chosen = new Set([...changes].sort(by).slice(0, most));
  const first = (change: Change) => (asks.has(change) ? 0 : 1);
  return changes.filter((change) => chosen.has(change)).sort((one, other) => first(one) - first(other));
}
