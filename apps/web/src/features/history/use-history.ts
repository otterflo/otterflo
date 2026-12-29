import { focusManager, replaceEqualDeep, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useRunsStore } from "@/features/chats/use-runs";
import { changeEntries, visitLine, type ChangeDay, type ChangeEntry } from "@/features/changes/change-entries";
import type { HistoryAnswer } from "@/features/changes/history-answer";
import { isMyFilesRoot } from "@/features/files/my-files";
import { useTeamsByRoot } from "@/features/files/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState, useTreeSyncStatus, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { childrenOf } from "@/lib/tree/tree-state";
import { EVERYTHING, PRIVATE, type HistoryFilter } from "./address";
import { historyQuery, knownOf, readOlder } from "./api";
import { followChanges } from "./follow";
import { asSeenNow, narrowed } from "./known";

export interface Older {
  /**
   * `none`: that was everything. `failed`: the last page couldn't be read. `quiet`: many pages in a row
   * had nothing to show, so the person says whether to look further.
   */
  state: "none" | "more" | "reading" | "failed" | "quiet";
  read: () => void;
}

export interface HistoryList {
  /** The lines, by day. Null while there are none to show and may still be some. */
  days: ChangeDay[] | null;
  /** The line "You last looked on Friday" stands over, by its key, and when that was. */
  visit: { key: string; at: string } | null;
  failed: boolean;
  retry: () => void;
  older: Older;
}

/** So many pages in a row without a line, and it asks before it looks further. */
const QUIET_PAGES = 5;

const linesIn = (days: readonly ChangeDay[] | null) => (days ?? []).reduce((lines, { entries }) => lines + entries.length, 0);

/** The lines that say what they said before stay the same objects, so that only the others are drawn anew. */
export function steady(before: readonly ChangeDay[], days: readonly ChangeDay[]): ChangeDay[] {
  const known = new Map(before.flatMap(({ entries }) => entries.map((entry) => [entry.key, entry] as const)));
  return days.map((day) => ({ ...day, entries: day.entries.map((entry): ChangeEntry => replaceEqualDeep(known.get(entry.key), entry)) }));
}

/** What History shows, for one filter: use it in a component that is made anew for another one. */
export function useHistory(filter: HistoryFilter): HistoryList {
  const { workspace, me } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const session = useWorkspaceStorage();
  const sync = useTreeSyncStatus();
  const tree = useDeferredValue(useTreeState());
  const { byRoot } = useTeamsByRoot();
  const rootOfTeam = useMemo(() => new Map([...byRoot.values()].map((team) => [team.id, team.rootId])), [byRoot]);
  const rootId = filter.team === PRIVATE ? (childrenOf(tree, null).find(isMyFilesRoot)?.id ?? null) : (rootOfTeam.get(filter.team ?? "") ?? null);

  const query = historyQuery(queryClient, workspace.id, filter);
  const { data: answer, isPlaceholderData, isError, refetch } = useQuery({ ...query, placeholderData: () => knownElsewhere(queryClient, workspace.id, filter, rootId) });
  useFollow(workspace.id, filter);

  const drawn = useRef<ChangeDay[]>([]);
  const days = useMemo(() => {
    if (!answer || !tree.loaded) return null;
    return steady(drawn.current, changeEntries(asSeenNow(answer, tree, rootOfTeam), { tree, me: me.user.id }));
  }, [answer, tree, rootOfTeam, me.user.id]);
  useEffect(() => {
    if (days) drawn.current = days;
  }, [days]);

  const lines = linesIn(days);
  const older = useOlder(filter, days && !isPlaceholderData ? (answer?.nextCursor ?? null) : null, lines);
  const mayBeMore = isPlaceholderData || older.state === "more" || older.state === "reading";
  const visit = days && !isPlaceholderData ? visitLine(days, answer?.since ?? null) : null;
  const filesFailed = sync.status === "error" && !tree.loaded;
  return {
    days: lines === 0 && mayBeMore ? null : days,
    visit: visit === null ? null : { key: visit, at: answer!.since! },
    failed: filesFailed || (isError && !answer),
    retry: () => {
      if (filesFailed) session?.sync.reconnectNow();
      void refetch();
    },
    older: isPlaceholderData ? { ...older, state: "reading" } : older,
  };
}

/** What of this filter's answer another one has: everything there is, or everything by these people or in this folder. */
function knownElsewhere(queryClient: QueryClient, workspaceId: string, filter: HistoryFilter, rootId: string | null): HistoryAnswer | undefined {
  for (const other of [{ ...filter, team: null }, { ...filter, who: EVERYTHING.who }, EVERYTHING]) {
    const known = knownOf(queryClient, workspaceId, other);
    if (known) return narrowed(known, filter, rootId);
  }
  return undefined;
}

/** Reads what is new soon after something changed. */
function useFollow(workspaceId: string, filter: HistoryFilter): void {
  const queryClient = useQueryClient();
  const runs = useRunsStore();
  const tree = useWorkspaceStorage()?.tree ?? null;
  useEffect(
    () =>
      followChanges({ runs, tree }, () => {
        const { queryKey } = historyQuery(queryClient, workspaceId, filter);
        // A tab in the background reads it when the person is back.
        void queryClient.invalidateQueries({ queryKey, exact: true, refetchType: focusManager.isFocused() ? "active" : "none" });
      }),
    [queryClient, workspaceId, filter, runs, tree],
  );
}

/** The pages before what is known, one after the other. `cursor` says where they go on, and `lines` how many there are to show. */
function useOlder(filter: HistoryFilter, cursor: string | null, lines: number): Older {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const [reading, setReading] = useState<"no" | "yes" | "failed">("no");
  const isReading = useRef(false);

  // Counted while it is drawn, as each page changes the cursor once.
  const [quiet, setQuiet] = useState({ cursor, lines, pages: 0 });
  if (quiet.cursor !== cursor) setQuiet({ cursor, lines, pages: lines > quiet.lines ? 0 : quiet.pages + 1 });

  const read = useCallback(() => {
    if (isReading.current) return;
    isReading.current = true;
    setReading("yes");
    setQuiet((now) => (now.pages < QUIET_PAGES ? now : { ...now, pages: 0 }));
    readOlder(queryClient, workspace.id, filter)
      .then(
        () => setReading("no"),
        () => setReading("failed"),
      )
      .finally(() => (isReading.current = false));
  }, [queryClient, workspace.id, filter]);

  const state = cursor === null ? "none" : reading === "yes" ? "reading" : reading === "failed" ? "failed" : quiet.pages >= QUIET_PAGES ? "quiet" : "more";
  return { state, read };
}
