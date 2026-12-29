import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/api/queries";
import type { Message } from "@/lib/api/types";
import { isApiError } from "@/lib/http/errors";
import { chatKeys } from "@/features/chats/api";
import { runKeys } from "@/features/runs/api";
import { clock } from "./cron";
import type {
  CopyGroup,
  CreateRoutineInput,
  Firing,
  KeeperInput,
  PluginCondition,
  PluginEvent,
  PluginPreview,
  PluginTriggerAccounts,
  Routine,
  RoutineNotice,
  RoutineVersion,
  UpdateRoutineInput,
  WebhookSecret,
} from "./types";

/*
 * The routines API (contracts/routines.md) on the app's API client: the list, one routine, its
 * firings, the actions on it, and the Inbox's notices. What a run wrote is read from its chat
 * (contracts/product-api.md), by who can open that.
 */

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;
const one = (routineId: string, rest = "") => `/v1/routines/${encodeURIComponent(routineId)}${rest}`;

/** What a request needs: the app's client by default, a fake in tests. */
export type Requester = <T>(method: string, path: string, body?: unknown) => Promise<T>;

export function createRoutinesApi(request: Requester) {
  return {
    list: (workspaceId: string, folder: { teamId?: string; projectId?: string } = {}) => {
      const params = new URLSearchParams();
      if (folder.teamId) params.set("teamId", folder.teamId);
      if (folder.projectId) params.set("projectId", folder.projectId);
      const query = params.toString();
      return request<Routine[]>("GET", `${ws(workspaceId)}/routines${query ? `?${query}` : ""}`);
    },
    create: (workspaceId: string, input: CreateRoutineInput) => request<Routine>("POST", `${ws(workspaceId)}/routines`, input),
    get: (routineId: string) => request<Routine>("GET", one(routineId)),
    update: (routineId: string, input: UpdateRoutineInput) => request<Routine>("PATCH", one(routineId), input),
    remove: (routineId: string) => request<void>("DELETE", one(routineId)),
    pause: (routineId: string) => request<Routine>("POST", one(routineId, "/pause")),
    resume: (routineId: string) => request<Routine>("POST", one(routineId, "/resume")),
    runNow: (routineId: string) => request<Firing>("POST", one(routineId, "/run")),
    takeOver: (routineId: string) => request<Routine>("POST", one(routineId, "/take-over")),
    rotateSecret: (routineId: string) => request<WebhookSecret>("POST", one(routineId, "/webhook-secret")),
    firings: (routineId: string, options: { limit?: number; before?: string } = {}) => {
      const params = new URLSearchParams();
      if (options.limit) params.set("limit", String(options.limit));
      if (options.before) params.set("before", options.before);
      const query = params.toString();
      return request<Firing[]>("GET", one(routineId, `/firings${query ? `?${query}` : ""}`));
    },
    firing: (routineId: string, firingId: string) => request<Firing>("GET", one(routineId, `/firings/${encodeURIComponent(firingId)}`)),
    /** What was changed about it, the newest first. The server keeps the newest 200, which is also the most one answer holds. */
    versions: (routineId: string) => request<{ items: RoutineVersion[]; hasMore: boolean }>("GET", one(routineId, "/versions?limit=200")),
    /** The caller's routines that differ only by their folder (contracts/routines.md, "Combining copies"). */
    combinable: (workspaceId: string) => request<CopyGroup[]>("GET", `${ws(workspaceId)}/routines/combinable`),
    /** One routine with a lane per copy, in `folder`; the copies are paused, never deleted. */
    combine: (workspaceId: string, input: { routineIds: string[]; name?: string; folder: { teamId: string; projectId?: string | null }; keeper?: KeeperInput | null }) =>
      request<Routine>("POST", `${ws(workspaceId)}/routines/combine`, input),
    /** The accounts a routine of the caller's in this folder could start on. */
    pluginAccounts: (workspaceId: string, folder: { teamId: string; projectId?: string | null }, action: "chat" | "task" = "chat") => {
      const params = new URLSearchParams({ teamId: folder.teamId, action });
      if (folder.projectId) params.set("projectId", folder.projectId);
      return request<PluginTriggerAccounts>("GET", `${ws(workspaceId)}/routines/plugin-accounts?${params}`);
    },
    /** "9 emails from the last 7 days match", for conditions still being written. */
    pluginPreview: (workspaceId: string, input: { accountId: string; event: PluginEvent; conditions: PluginCondition[] }) =>
      request<PluginPreview>("POST", `${ws(workspaceId)}/routines/plugin-preview`, input),
    notices: (workspaceId: string, options: { status?: "open" | "handled" | "all"; since?: string; limit?: number } = {}) => {
      const params = new URLSearchParams();
      if (options.status) params.set("status", options.status);
      if (options.since) params.set("since", options.since);
      if (options.limit) params.set("limit", String(options.limit));
      const query = params.toString();
      return request<RoutineNotice[]>("GET", `${ws(workspaceId)}/inbox/routines${query ? `?${query}` : ""}`);
    },
    markNoticesDone: (workspaceId: string, input: { noticeIds: string[] } | { all: true }) =>
      request<{ noticeIds: string[] }>("POST", `${ws(workspaceId)}/inbox/routines/done`, input),
    /** Marks results checked, by their runs: only what waits for the caller. Answers with those it marked (contracts/product-api.md, "Inbox"). */
    checkResults: (workspaceId: string, runIds: readonly string[]) => request<{ runIds: string[] }>("POST", `${ws(workspaceId)}/inbox/done`, { runIds }),
    /** It waits to be checked again. */
    uncheckResult: (workspaceId: string, runId: string) => request<void>("DELETE", `${ws(workspaceId)}/inbox/done/${encodeURIComponent(runId)}`),
    /** What was said in one run of a chat. */
    runMessages: (chatId: string, runId: string) => request<Message[]>("GET", `/v1/chats/${encodeURIComponent(chatId)}/messages?${new URLSearchParams({ run: runId })}`),
  };
}

export const routinesApi = createRoutinesApi((method, path, body) => api.request(method, path, body));

// Run now ------------------------------------------------------------------------------------

/**
 * How "Run now" went (contracts/routines.md, "Endpoints"). While its last run is still going the
 * start is recorded as skipped (`409`, `still_running`). While someone else's run is going in its
 * chat it is too, and then it waits: it starts by itself when the chat is free, within the hour.
 * With today's runs used up it is a `429` (`daily_limit`). Each comes with the start it recorded.
 */
export type RunNowOutcome =
  | { kind: "started"; firing: Firing }
  | { kind: "waits"; firing: Firing; message: string }
  | { kind: "failed_to_start"; firing: Firing; message: string }
  | { kind: "still_running"; firing: Firing | null; message: string }
  | { kind: "daily_limit"; firing: Firing | null; message: string }
  | { kind: "error"; message: string };

function details(error: unknown): { reason?: unknown; firing?: unknown; pausedReason?: unknown } | null {
  if (!isApiError(error)) return null;
  const body = error.body as { error?: { details?: unknown } } | undefined;
  const value = body?.error?.details;
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

const isFiring = (value: unknown): value is Firing => Boolean(value) && typeof value === "object" && "id" in (value as object) && "status" in (value as object);

/** The next UTC midnight after `now`, when today's runs start again. */
export function nextUtcMidnight(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}

/** When today's runs start again, in the reader's own clock: "7:00 PM". */
export function resetsAt(now: Date = new Date()): string {
  const at = nextUtcMidnight(now);
  return clock(at.getHours(), at.getMinutes());
}

const stillRunning = (firing: Firing | null): RunNowOutcome =>
  firing?.retryUntil
    ? { kind: "waits", firing, message: "Someone is at work in its chat. This starts by itself when the chat is free, within the hour." }
    : { kind: "still_running", firing, message: "Its last run is still going. Try again when it ends." };

const usedUp = (firing: Firing | null, now: Date): RunNowOutcome => ({
  kind: "daily_limit",
  firing,
  message: `Today's runs are used up. It can run again after ${resetsAt(now)}.`,
});

export function runNowOutcome(result: { firing: Firing } | { error: unknown }, now: Date = new Date()): RunNowOutcome {
  if ("firing" in result) {
    const { firing } = result;
    if (firing.status === "failed_to_start") return { kind: "failed_to_start", firing, message: firing.error || "The run couldn't start." };
    if (firing.status === "skipped" && firing.reason === "still_running") return stillRunning(firing);
    if (firing.status === "skipped" && firing.reason === "daily_limit") return usedUp(firing, now);
    return { kind: "started", firing };
  }
  const { error } = result;
  const extra = details(error);
  const firing = isFiring(extra?.firing) ? extra.firing : null;
  if (isApiError(error) && error.status === 409 && (extra?.reason === "still_running" || extra?.reason === undefined)) return stillRunning(firing);
  if (isApiError(error) && error.status === 429) return usedUp(firing, now);
  return { kind: "error", message: errorText(error) };
}

/** A resume refused because its owner left (`409`, `details.pausedReason: "owner_left"`). */
export function ownerLeftRefusal(error: unknown): boolean {
  return isApiError(error) && error.status === 409 && details(error)?.pausedReason === "owner_left";
}

/** The API's own words for a failure, or a plain fallback. */
export function errorText(error: unknown, fallback = "Something went wrong. Try again."): string {
  if (isApiError(error)) {
    if (error.code === "run_budget_over_cap") return error.message || "That budget is over what your role may give one run.";
    return error.message || fallback;
  }
  return error instanceof Error && error.message ? error.message : fallback;
}

// Queries ------------------------------------------------------------------------------------

export const routineKeys = {
  all: (workspaceId: string) => ["routines", workspaceId] as const,
  list: (workspaceId: string) => ["routines", workspaceId, "list"] as const,
  detail: (workspaceId: string, routineId: string) => ["routines", workspaceId, "detail", routineId] as const,
  firings: (workspaceId: string, routineId: string) => ["routines", workspaceId, "firings", routineId] as const,
  versions: (workspaceId: string, routineId: string) => ["routines", workspaceId, "versions", routineId] as const,
  notices: (workspaceId: string) => ["routines", workspaceId, "notices"] as const,
  pluginAccounts: (workspaceId: string, teamId: string, projectId: string | null, action: string) => ["routines", workspaceId, "plugin-accounts", teamId, projectId, action] as const,
  pluginPreview: (workspaceId: string, input: unknown) => ["routines", workspaceId, "plugin-preview", JSON.stringify(input)] as const,
  firing: (routineId: string, firingId: string) => ["routines", "firing", routineId, firingId] as const,
  combinable: (workspaceId: string) => ["routines", workspaceId, "combinable"] as const,
};

/** Groups of the caller's copies, for the list's "Combine into one routine with lanes". */
export const combinableQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: routineKeys.combinable(workspaceId),
    queryFn: () => routinesApi.combinable(workspaceId),
    staleTime: 30_000,
    retry: false,
  });

/** The accounts a routine could start on, for a folder and an action. */
export const pluginAccountsQuery = (workspaceId: string, folder: { teamId: string; projectId?: string | null }, action: "chat" | "task") =>
  queryOptions({
    queryKey: routineKeys.pluginAccounts(workspaceId, folder.teamId, folder.projectId ?? null, action),
    queryFn: () => routinesApi.pluginAccounts(workspaceId, folder, action),
    staleTime: 30_000,
  });

/** What a plugin trigger would have started on lately (the API keeps the count 5 minutes too). */
export const pluginPreviewQuery = (workspaceId: string, input: { accountId: string; event: PluginEvent; conditions: PluginCondition[] }) =>
  queryOptions({
    queryKey: routineKeys.pluginPreview(workspaceId, input),
    queryFn: () => routinesApi.pluginPreview(workspaceId, input),
    staleTime: 5 * 60_000,
    retry: false,
  });

/** One firing: a run's "Started by". */
export const firingQuery = (routineId: string, firingId: string) =>
  queryOptions({
    queryKey: routineKeys.firing(routineId, firingId),
    queryFn: () => routinesApi.firing(routineId, firingId),
    staleTime: 60_000,
    retry: false,
  });

/** Every routine the person can see, by name. Pages filter it: one request feeds the side panel and each list. */
export const routinesQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: routineKeys.list(workspaceId),
    queryFn: () => routinesApi.list(workspaceId),
    staleTime: 15_000,
    refetchInterval: 30_000,
  });

export const routineQuery = (workspaceId: string, routineId: string) =>
  queryOptions({
    queryKey: routineKeys.detail(workspaceId, routineId),
    queryFn: () => routinesApi.get(routineId),
    refetchInterval: 15_000,
    retry: (count, error) => !(isApiError(error) && (error.status === 404 || error.status === 403)) && count < 2,
  });

/** How many starts are read at once. The server keeps the newest 500. */
export const FIRINGS_PAGE = 100;

export const firingsQuery = (workspaceId: string, routineId: string) =>
  queryOptions({
    queryKey: routineKeys.firings(workspaceId, routineId),
    queryFn: () => routinesApi.firings(routineId, { limit: FIRINGS_PAGE }),
    refetchInterval: 15_000,
  });

/**
 * Every change of a routine, the newest first. The routine says when there is a new one (`changedAt`), and
 * then it is read again. Until that is there, the ones known stay on screen.
 */
export const versionsQuery = (workspaceId: string, { id, changedAt }: Pick<Routine, "id" | "changedAt">) =>
  queryOptions({
    queryKey: [...routineKeys.versions(workspaceId, id), changedAt ?? null] as const,
    queryFn: async () => (await routinesApi.versions(id)).items,
    enabled: Boolean(changedAt),
    staleTime: Infinity,
    placeholderData: (known, from) => (from?.queryKey[3] === id ? known : undefined),
  });

/** What a run that is over wrote in its routine's chat. Refreshed with the rest of that chat. */
export const runMessagesQuery = (chatId: string, runId: string) =>
  queryOptions({
    queryKey: [...queryKeys.messages(chatId), "run", runId] as const,
    queryFn: () => routinesApi.runMessages(chatId, runId),
    staleTime: 5 * 60_000,
    retry: 1,
  });

// Changes ------------------------------------------------------------------------------------

/** Puts a routine the API sent back into the caches, so the list and its page agree at once. */
export function useStoreRoutine(workspaceId: string) {
  const queryClient = useQueryClient();
  return (routine: Routine) => {
    const { webhookSecret: _secret, ...stored } = routine;
    queryClient.setQueryData(routineKeys.detail(workspaceId, routine.id), stored);
    queryClient.setQueryData<Routine[]>(routineKeys.list(workspaceId), (list) =>
      list ? (list.some((item) => item.id === routine.id) ? list.map((item) => (item.id === routine.id ? stored : item)) : [...list, stored].sort((a, b) => a.name.localeCompare(b.name))) : list,
    );
    void queryClient.invalidateQueries({ queryKey: routineKeys.all(workspaceId) });
  };
}

/**
 * Marks the person's open Inbox notices about a routine done, once what they asked for is done
 * elsewhere: a resume or a take-over on the routine's page settles them as it does in the Inbox.
 */
export async function settleNotices(workspaceId: string, routineId: string): Promise<void> {
  const open = await routinesApi.notices(workspaceId, { status: "open" });
  const noticeIds = open.filter((notice) => notice.routine.id === routineId).map((notice) => notice.id);
  if (noticeIds.length) await routinesApi.markNoticesDone(workspaceId, { noticeIds });
}

export function useRoutineAction(workspaceId: string, action: "pause" | "resume" | "takeOver") {
  const store = useStoreRoutine(workspaceId);
  const queryClient = useQueryClient();
  return useMutation({
    // One after the other: the switch pressed twice ends where it was pressed last.
    scope: { id: `routine-state:${workspaceId}` },
    mutationFn: (routineId: string) => routinesApi[action](routineId),
    onSuccess: (routine) => {
      store(routine);
      if (action !== "pause") {
        void settleNotices(workspaceId, routine.id)
          .catch(() => undefined)
          .finally(() => void queryClient.invalidateQueries({ queryKey: routineKeys.notices(workspaceId) }));
      }
    },
  });
}

/** Combines copies into one routine with lanes; the copies are paused (`combined`). */
export function useCombineRoutines(workspaceId: string) {
  const store = useStoreRoutine(workspaceId);
  return useMutation({
    mutationFn: (input: Parameters<ReturnType<typeof createRoutinesApi>["combine"]>[1]) => routinesApi.combine(workspaceId, input),
    onSuccess: (routine) => store(routine),
  });
}

export function useDeleteRoutine(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (routineId: string) => routinesApi.remove(routineId),
    onSuccess: (_, routineId) => {
      queryClient.setQueryData<Routine[]>(routineKeys.list(workspaceId), (list) => list?.filter((item) => item.id !== routineId));
      queryClient.removeQueries({ queryKey: routineKeys.detail(workspaceId, routineId) });
      queryClient.removeQueries({ queryKey: routineKeys.firings(workspaceId, routineId) });
      void queryClient.invalidateQueries({ queryKey: routineKeys.all(workspaceId) });
    },
  });
}

export function useRunNow(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (routineId: string): Promise<RunNowOutcome> => {
      try {
        return runNowOutcome({ firing: await routinesApi.runNow(routineId) });
      } catch (error) {
        return runNowOutcome({ error });
      }
    },
    onSettled: () => {
      // What runs now as well: the new run shows on the page at once.
      const running = [runKeys.running(workspaceId), chatKeys.activeRuns(workspaceId, "all"), chatKeys.activeRuns(workspaceId, "me")];
      for (const queryKey of [routineKeys.all(workspaceId), ...running]) void queryClient.invalidateQueries({ queryKey });
    },
  });
}
