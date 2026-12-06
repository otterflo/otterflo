import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";
import type { Run } from "@/features/tasks/types";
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
  UpdateRoutineInput,
  WebhookSecret,
} from "./types";

/*
 * The routines API (contracts/routines.md) on the app's API client: the list, one routine, its
 * firings, the actions on it, and the Inbox's notices. Runs are read with the runs endpoints
 * (contracts/agent-runs.md), for the time and cost a firing's run took.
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
    /** The caller's routines that differ only by their folder (contracts/routines.md, "Combining copies"). */
    combinable: (workspaceId: string) => request<CopyGroup[]>("GET", `${ws(workspaceId)}/routines/combinable`),
    /** One routine with a lane per copy, in `folder`; the copies are paused, never deleted. */
    combine: (workspaceId: string, input: { routineIds: string[]; name?: string; folder: { teamId: string; projectId?: string | null }; keeper?: KeeperInput | null }) =>
      request<Routine>("POST", `${ws(workspaceId)}/routines/combine`, input),
    /** W152's picker: the accounts a routine of the caller's in this folder could start on. */
    pluginAccounts: (workspaceId: string, folder: { teamId: string; projectId?: string | null }, action: "chat" | "task" = "chat") => {
      const params = new URLSearchParams({ teamId: folder.teamId, action });
      if (folder.projectId) params.set("projectId", folder.projectId);
      return request<PluginTriggerAccounts>("GET", `${ws(workspaceId)}/routines/plugin-accounts?${params}`);
    },
    /** W153's "9 emails from the last 7 days match". */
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
    run: (runId: string) => request<Run>("GET", `/v1/runs/${encodeURIComponent(runId)}`),
    /** Runs going now: the whole workspace's for owners and admins, else the caller's. */
    activeRuns: (workspaceId: string, mine: boolean) =>
      request<Run[]>("GET", `${ws(workspaceId)}/runs?status=active&limit=200${mine ? "&startedBy=me" : ""}`),
  };
}

export const routinesApi = createRoutinesApi((method, path, body) => api.request(method, path, body));

// Run now ------------------------------------------------------------------------------------

/**
 * How "Run now" went (contracts/routines.md, "Endpoints"). There is no queue: while the last run
 * is still going the firing is recorded as skipped (`409`, `still_running`); with today's runs
 * used up, `429` (`daily_limit`). Both come with the firing they recorded.
 */
export type RunNowOutcome =
  | { kind: "started"; firing: Firing }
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

/** "Runs again at 01:00", in the reader's own clock. */
function resetsAt(now: Date): string {
  const at = nextUtcMidnight(now);
  return at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: false });
}

export function runNowOutcome(result: { firing: Firing } | { error: unknown }, now: Date = new Date()): RunNowOutcome {
  if ("firing" in result) {
    const { firing } = result;
    if (firing.status === "failed_to_start") return { kind: "failed_to_start", firing, message: firing.error || "The run couldn't start." };
    if (firing.status === "skipped" && firing.reason === "still_running") {
      return { kind: "still_running", firing, message: "Its last run is still going. Try again when it ends." };
    }
    if (firing.status === "skipped" && firing.reason === "daily_limit") {
      return { kind: "daily_limit", firing, message: `Today's runs are used up. It can run again after ${resetsAt(now)}.` };
    }
    return { kind: "started", firing };
  }
  const { error } = result;
  const extra = details(error);
  const firing = isFiring(extra?.firing) ? extra.firing : null;
  if (isApiError(error) && error.status === 409 && (extra?.reason === "still_running" || extra?.reason === undefined)) {
    return { kind: "still_running", firing, message: "Its last run is still going. Try again when it ends." };
  }
  if (isApiError(error) && error.status === 429) {
    return { kind: "daily_limit", firing, message: `Today's runs are used up. It can run again after ${resetsAt(now)}.` };
  }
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
  notices: (workspaceId: string) => ["routines", workspaceId, "notices"] as const,
  run: (runId: string) => ["routines", "run", runId] as const,
  activeRuns: (workspaceId: string) => ["routines", workspaceId, "active-runs"] as const,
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

/** W152's picker, for a folder and an action. */
export const pluginAccountsQuery = (workspaceId: string, folder: { teamId: string; projectId?: string | null }, action: "chat" | "task") =>
  queryOptions({
    queryKey: routineKeys.pluginAccounts(workspaceId, folder.teamId, folder.projectId ?? null, action),
    queryFn: () => routinesApi.pluginAccounts(workspaceId, folder, action),
    staleTime: 30_000,
  });

/** W153's preview of a plugin trigger (the API keeps the count 5 minutes too). */
export const pluginPreviewQuery = (workspaceId: string, input: { accountId: string; event: PluginEvent; conditions: PluginCondition[] }) =>
  queryOptions({
    queryKey: routineKeys.pluginPreview(workspaceId, input),
    queryFn: () => routinesApi.pluginPreview(workspaceId, input),
    staleTime: 5 * 60_000,
    retry: false,
  });

/** One firing: a run's "Started by" (W155). */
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

export const firingsQuery = (workspaceId: string, routineId: string) =>
  queryOptions({
    queryKey: routineKeys.firings(workspaceId, routineId),
    queryFn: () => routinesApi.firings(routineId, { limit: 100 }),
    refetchInterval: 15_000,
  });

/** One run, for a firing's time, cost and result. Runs the reader can't see come back as errors. */
export const runQuery = (runId: string, active = false) =>
  queryOptions({
    queryKey: routineKeys.run(runId),
    queryFn: () => routinesApi.run(runId),
    staleTime: active ? 0 : 5 * 60_000,
    refetchInterval: active ? 5_000 : false,
    retry: false,
  });

export const activeRunsQuery = (workspaceId: string, mine: boolean) =>
  queryOptions({
    queryKey: [...routineKeys.activeRuns(workspaceId), mine] as const,
    queryFn: () => routinesApi.activeRuns(workspaceId, mine),
    refetchInterval: 10_000,
    retry: false,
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
    onSettled: (_, __, routineId) => {
      void queryClient.invalidateQueries({ queryKey: routineKeys.firings(workspaceId, routineId) });
      void queryClient.invalidateQueries({ queryKey: routineKeys.detail(workspaceId, routineId) });
      void queryClient.invalidateQueries({ queryKey: routineKeys.list(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: routineKeys.activeRuns(workspaceId) });
    },
  });
}
