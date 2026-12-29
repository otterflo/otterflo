import { useEffect, useMemo, useRef } from "react";
import { useInfiniteQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useRunsStore } from "@/features/chats/use-runs";
import type { PullUpdatedEvent } from "@/features/github/pull/types";
import { useMeEvent, useMeEventsConnected } from "@/lib/live/me-events";
import { codeKeys } from "./api";
import { changesQuery, rowsOf, type ListState } from "./list";

/** A look at the list has GitHub asked about it, and what comes of that is told change by change: all of it makes one read. */
const SETTLE_MS = 1_000;
/** While they keep coming, it is read this often. */
const LONGEST_MS = 5_000;
/** GitHub took too long for a repository. Its answer is kept by then, so ask again: a few times, and later each time. */
const SLOW_MS = [5_000, 15_000, 45_000];

/** The reads that wait, by workspace: the side panel and the page beside it both ask for the same one. */
const waiting = new Map<string, { since: number; timer: ReturnType<typeof setTimeout> }>();

/** Reads every list on screen again once it is quiet, however many ask for it. */
export function readChangesSoon(queryClient: QueryClient, workspaceId: string): void {
  const before = waiting.get(workspaceId);
  const since = before?.since ?? Date.now();
  clearTimeout(before?.timer);
  const ms = Math.min(SETTLE_MS, Math.max(0, since + LONGEST_MS - Date.now()));
  waiting.set(workspaceId, { since, timer: setTimeout(() => readChangesNow(queryClient, workspaceId), ms) });
}

/** Reads them again now: this person has just merged one, or closed it. */
export function readChangesNow(queryClient: QueryClient, workspaceId: string): void {
  clearTimeout(waiting.get(workspaceId)?.timer);
  waiting.delete(workspaceId);
  void queryClient.invalidateQueries({ queryKey: codeKeys.changes(workspaceId) });
}

/** Keeps the lists on screen up to date with what happens to a change, on GitHub and here. Nothing is read on a timer. */
export function useLiveChanges(workspaceId: string): void {
  const queryClient = useQueryClient();
  const store = useRunsStore();
  const live = useMeEventsConnected();
  const soon = (event: { workspaceId?: string }) => {
    if (event.workspaceId === workspaceId) readChangesSoon(queryClient, workspaceId);
  };
  useMeEvent<PullUpdatedEvent>("github.pull.updated", (event) => {
    if (event.parts.some((part) => part === "header" || part === "merge")) soon(event);
  });
  useMeEvent<{ workspaceId?: string }>("github.branch.updated", soon);
  useMeEvent<{ workspaceId?: string }>("github.changes.updated", soon);
  useEffect(() => store.subscribeChanges((change) => (change.type === "ended" ? readChangesSoon(queryClient, workspaceId) : undefined)), [store, queryClient, workspaceId]);
  // Back after the stream was gone: what it missed is read again.
  const was = useRef(live);
  useEffect(() => {
    if (live && !was.current) readChangesSoon(queryClient, workspaceId);
    was.current = live;
  }, [live, queryClient, workspaceId]);
}

/** One of the lists, as far as it was read. */
export function useChanges(workspaceId: string, state: ListState, { mountId = null, enabled = true }: { mountId?: string | null; enabled?: boolean } = {}) {
  const query = useInfiniteQuery({ ...changesQuery(workspaceId, state, mountId), enabled });
  const { data, dataUpdatedAt, refetch } = query;
  const first = data?.pages[0];
  const slow = first?.unread.some(({ reason }) => reason === "unreachable") ?? false;
  const tries = useRef(0);
  useEffect(() => {
    if (!slow) tries.current = 0;
    const ms = slow ? SLOW_MS[tries.current] : undefined;
    if (ms === undefined) return;
    const timer = setTimeout(() => {
      tries.current++;
      // Together with whoever else shows this list.
      void refetch({ cancelRefetch: false });
    }, ms);
    return () => clearTimeout(timer);
  }, [slow, dataUpdatedAt, refetch]);
  const rows = useMemo(() => rowsOf(data), [data]);
  return { query, rows, counts: first?.counts, unread: first?.unread ?? [] };
}
