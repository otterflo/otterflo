import { focusManager, queryOptions, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { WorkPullRequest } from "@/features/chats/chat-work";
import type { RunsStore } from "@/features/chats/runs-store";
import { useRunsStore } from "@/features/chats/use-runs";
import { api } from "@/lib/api";
import type { AgentRef } from "@/lib/storage/types";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import type { TreeStore } from "@/lib/tree/tree-store";
import { filesHomeKeys, type FilesHome, type HomeRun } from "./api";

/*
 * Files Home with what `include` adds (contracts/product-api.md, "Files Home"): the person's own
 * changes, the lines each run changed, the routine that started it and the repos with new work. The
 * API leaves out everything the person can't open.
 */

/** Under Files Home's: a review and Mark all done refresh it, and `useHomeUpdates` does the rest. */
export const homeKey = (workspaceId: string) => [...filesHomeKeys.home(workspaceId), "with-repos"] as const;

/** The lines a run changed in one of its files; null for a file that is no text, or too large to compare. */
export interface RunFileLines {
  nodeId: string;
  added: number | null;
  removed: number | null;
}

export interface HomeRunWithLines extends HomeRun {
  /** Of its files among Home's changes. Empty until they are counted, a moment after its end. */
  lines: RunFileLines[];
}

/** A branch of a repo that got new work since the person's last visit, as it is now. */
export interface RepoChange {
  /** The branch's: an entry keeps its id as the branch moves. */
  id: string;
  /** `owner/name`. */
  repo: string;
  /** The repo's own name, without its owner. */
  name: string;
  /** The repo's folder. */
  path: string;
  nodeId: string | null;
  mountId: string;
  teamId: string;
  /** Null for someone else's chat: its name holds that chat's title. */
  branch: string | null;
  title: string;
  /** Who did its newest work, and for whom. */
  agent: AgentRef;
  person: { userId: string; name: string };
  /** Only for the person's own chats. */
  chatId: string | null;
  /** The whole branch against its base; null when its last count is out of date. */
  added: number | null;
  removed: number | null;
  files: number | null;
  /** Null when its last run was on a Mac, which reports none. */
  commits: number | null;
  pullRequest: WorkPullRequest | null;
  at: string;
}

/** Files Home with the person's own changes in `changes`, each run's lines, and the repos with new work. */
export interface HomeWithRepos extends Omit<FilesHome, "runs"> {
  runs: HomeRunWithLines[];
  /** Newest first. */
  repoChanges: RepoChange[];
}

/** Home as a server answers it: one from before `include` leaves the new parts out. */
type HomeAnswer = Omit<FilesHome, "runs"> & { runs: Array<HomeRun & { lines?: RunFileLines[] }>; repoChanges?: RepoChange[] };

async function readHome(workspaceId: string): Promise<HomeWithRepos> {
  const home = await api.request<HomeAnswer>("GET", `/v1/workspaces/${encodeURIComponent(workspaceId)}/files-home?include=own,repos,lines,routines`);
  return { ...home, runs: home.runs.map((run) => ({ ...run, lines: run.lines ?? [] })), repoChanges: home.repoChanges ?? [] };
}

/** Home while it is on screen: read again every minute, and soon after a change (`useHomeUpdates`). `markHomeSeen` says the person saw it. */
export const homeQuery = (workspaceId: string) =>
  queryOptions({ queryKey: homeKey(workspaceId), queryFn: () => readHome(workspaceId), staleTime: 30_000, refetchInterval: 60_000 });

/** From a change to reading Home again: the API's change log has it by then. */
export const HOME_SETTLE_MS = 2_000;
/** Between two such reads, while an agent keeps saving files. */
export const HOME_APART_MS = 10_000;

export interface HomeSignals {
  workspaceId: string;
  queryClient: QueryClient;
  runs: Pick<RunsStore, "subscribeChanges">;
  /** Null while the workspace's files load. */
  tree: Pick<TreeStore, "getState" | "subscribe"> | null;
}

/** Reads Home again soon after a run ends or a file changes, once for many in a row. Returns how to stop. */
export function followHome({ workspaceId, queryClient, runs, tree }: HomeSignals): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let readAt = Number.NEGATIVE_INFINITY;
  const readSoon = () => {
    timer ??= setTimeout(() => {
      timer = null;
      readAt = Date.now();
      // A tab in the background reads it when the person is back, like the minute's own read.
      void queryClient.invalidateQueries({ queryKey: homeKey(workspaceId), refetchType: focusManager.isFocused() ? "active" : "none" });
    }, Math.max(HOME_SETTLE_MS, readAt + HOME_APART_MS - Date.now()));
  };
  const stopRuns = runs.subscribeChanges((change) => {
    if (change.type === "ended") readSoon();
  });
  let cursor = tree?.getState().cursor ?? null;
  const stopFiles = tree?.subscribe(() => {
    const before = cursor;
    cursor = tree.getState().cursor;
    // The tree's own first load isn't a change.
    if (before !== null && cursor !== before) readSoon();
  });
  return () => {
    stopRuns();
    stopFiles?.();
    if (timer) clearTimeout(timer);
  };
}

/**
 * Keeps `homeQuery` as new as the workspace while Home is on screen: nothing else reads Files Home
 * again when a run ends or a file changes. Call it once, where Home is drawn.
 */
export function useHomeUpdates(workspaceId: string): void {
  const queryClient = useQueryClient();
  const runs = useRunsStore();
  const tree = useWorkspaceStorage()?.tree ?? null;
  useEffect(() => followHome({ workspaceId, queryClient, runs, tree }), [workspaceId, queryClient, runs, tree]);
}
