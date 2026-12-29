import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { env } from "@/env";
import { queryKeys } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { useWorkspaceRuntime } from "@/shell/runtime/workspace-runtime";
import { agentDisplayName } from "@/lib/agents";
import { applyBranchUpdated } from "@/features/github/api";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { taskKeys } from "@/features/tasks/queries";
import { chatKeys, chatsApi } from "./api";
import { emptyRunState, type RunState } from "./run-state";
import { RunStreamClient } from "./run-stream";
import { RunsStore, type ActiveRun } from "./runs-store";
import { flushQueued, messageQueue } from "./send";
import { pageRefresh } from "./tool-refresh";

/*
 * The runs store for the active workspace, and the hooks screens use to show runs. One store per
 * workspace lives for the page's life, so a run started in a chat keeps streaming, and what shows
 * that agents are at work stays true, while the person looks at something else.
 */

const stores = new Map<string, RunsStore>();
let onlineListener = false;
/** The signed-in person, for messages that go out after a run ends. */
let currentPerson: { userId: string; name: string } | null = null;

export function runsStore(workspaceId: string, queryClient: QueryClient): RunsStore {
  let store = stores.get(workspaceId);
  if (!store) {
    const page = pageRefresh(queryClient, workspaceId);
    const created: RunsStore = new RunsStore({
      apiUrl: env.apiUrl,
      api: chatsApi,
      createStream: (options) =>
        new RunStreamClient({
          ...options,
          onEvent: (event) => {
            options.onEvent(event);
            page.event(event, created.getRun(options.runId));
          },
        }),
      onChange: (change) => {
        if (change.type === "approvals") {
          // Pending and handled lists (the pending one is also the Inbox count's).
          void queryClient.invalidateQueries({ queryKey: chatKeys.allApprovals(workspaceId) });
        }
        if (change.type === "ended") {
          page.ended(created.getRun(change.runId));
          if (change.chatId) void queryClient.invalidateQueries({ queryKey: queryKeys.messages(change.chatId) });
          // Its end-of-run push may have moved the chat's branches (contracts/github.md, "Chats").
          if (change.chatId) applyBranchUpdated(queryClient, { workspaceId, chatId: change.chatId });
          void queryClient.invalidateQueries({ queryKey: queryKeys.chats(workspaceId) });
          void queryClient.invalidateQueries({ queryKey: chatKeys.allApprovals(workspaceId) });
          // A run that changed files is a review now (the API counts its changes once it ends).
          void queryClient.invalidateQueries({ queryKey: [...taskKeys.all(workspaceId), "inbox", "reviews"] });
          // A message sent while the run worked goes out now.
          const queued = change.chatId ? messageQueue(workspaceId).get(change.chatId) : undefined;
          if (change.chatId && queued && currentPerson) {
            const agentId = queued.input.agent.id;
            const listed = queryClient.getQueryData(workspaceAgentsQuery(workspaceId).queryKey)?.find((agent) => agent.id === agentId);
            void flushQueued(
              { workspaceId, queryClient, store: created, me: currentPerson, agentName: agentDisplayName(listed ?? { id: agentId }) },
              change.chatId,
            );
          }
        }
      },
    });
    store = created;
    stores.set(workspaceId, store);
  }
  if (!onlineListener && typeof window !== "undefined") {
    onlineListener = true;
    // Back online: read every run's events again from where each left off.
    window.addEventListener("online", () => {
      for (const each of stores.values()) each.reconnectAll();
    });
  }
  return store;
}

export function useRunsStore(): RunsStore {
  const { me, workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  currentPerson = { userId: me.user.id, name: me.user.name };
  return runsStore(workspace.id, queryClient);
}

const NO_RUN = emptyRunState("");

/** A run, read live while the component shows it. `follow` keeps reading until it ends. */
export function useRun(runId: string | null | undefined, options: { follow?: boolean; enabled?: boolean } = {}): RunState {
  const store = useRunsStore();
  const enabled = options.enabled ?? true;
  const id = runId ?? "";
  const subscribe = useCallback((listener: () => void) => (id ? store.subscribeRun(id, listener) : () => {}), [store, id]);
  const read = () => (id ? store.getRun(id) : NO_RUN);
  const state = useSyncExternalStore(subscribe, read, read);
  useEffect(() => {
    if (!id || !enabled) return;
    return store.watch(id, { follow: options.follow });
  }, [store, id, enabled, options.follow]);
  return state;
}

export function useActiveRuns(): readonly ActiveRun[] {
  const store = useRunsStore();
  return useSyncExternalStore(store.subscribeActive, store.getActiveRuns, store.getActiveRuns);
}

/**
 * Keeps the running agents in the workspace row and the files' "agent at work" marks on real runs:
 * the workspace's active runs (everyone's for owners and admins, the person's own for members),
 * polled, plus the runs this tab follows live. Mounted once, from the Inbox's number in the left
 * menu, which every page has.
 */
export function useRunsActivitySync(): void {
  const { me, workspace } = useActiveWorkspace();
  const store = useRunsStore();
  const runtime = useWorkspaceRuntime();
  const everyone = workspace.role === "owner" || workspace.role === "admin";

  const listed = useQuery({
    queryKey: chatKeys.activeRuns(workspace.id, everyone ? "all" : "me"),
    queryFn: async () => {
      try {
        return await chatsApi.listRuns(workspace.id, { status: "active", limit: 50, ...(everyone ? {} : { startedBy: "me" as const }) });
      } catch (error) {
        // A server that can't list a member's runs yet: the runs followed here still count.
        if (isApiError(error) && (error.status === 403 || error.status === 400)) return [];
        throw error;
      }
    },
    refetchInterval: 15_000,
    retry: false,
  });

  useEffect(() => {
    if (listed.data) store.setListedRuns(listed.data, { followFor: me.user.id });
  }, [store, listed.data, me.user.id]);

  const active = useSyncExternalStore(store.subscribeActive, store.getActiveRuns);
  const reports = useMemo(
    () =>
      active.map((run) => ({
        runId: run.runId,
        agent: run.agent,
        userId: run.startedBy.userId,
        userName: run.startedBy.name,
        waiting: run.status === "waiting_approval",
      })),
    [active],
  );
  useEffect(() => {
    runtime.agentActivity.setRuns("runs", reports);
  }, [runtime, reports]);
  useEffect(() => () => runtime.agentActivity.setRuns("runs", []), [runtime]);
}
