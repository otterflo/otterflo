/**
 * Built-in lookups through the product API (contracts/lookups.md, "REST for the Lookups pages"):
 * P9's overview, a category's page, P11's answerers, and the switches and settings. Switches
 * change the screen at once and roll back when the server refuses.
 *
 * Until the API serves these, a development build can answer them from fixtures: set
 * `localStorage["otterflo.lookups.fixtures"] = "1"` and reload (dev-fixtures.ts).
 */
import { mutationOptions, queryOptions, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { refreshRoleOnForbidden } from "@/features/settings/api";
import { navCount, overviewWithLookup, pageWithCategoryOn, pageWithLookup, pageWithTeam, withCategoryOn, type Actor } from "./model";
import type { LookupAnswerers, LookupCategoryPage, LookupPatch, LookupRow, LookupSettings, LookupsOverview, TeamLookupRow } from "./types";

/** What a request needs: the app's client by default, a fake in tests and with the dev flag. */
export type Requester = <T>(method: string, path: string, body?: unknown) => Promise<T>;

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;
const enc = encodeURIComponent;

export function createLookupsApi(request: Requester) {
  return {
    overview: (workspaceId: string) => request<LookupsOverview>("GET", `${ws(workspaceId)}/lookups`),
    category: (workspaceId: string, category: string) => request<LookupCategoryPage>("GET", `${ws(workspaceId)}/lookups/categories/${enc(category)}`),
    answerers: (workspaceId: string, lookup: string) => request<LookupAnswerers>("GET", `${ws(workspaceId)}/lookups/${enc(lookup)}/answerers`),
    setCategory: (workspaceId: string, category: string, on: boolean) =>
      request<LookupCategoryPage>("PUT", `${ws(workspaceId)}/lookups/categories/${enc(category)}`, { on }),
    setLookup: (workspaceId: string, lookup: string, patch: LookupPatch) => request<LookupRow>("PUT", `${ws(workspaceId)}/lookups/${enc(lookup)}`, patch),
    setTeamCategory: (workspaceId: string, teamId: string, category: string, on: boolean) =>
      request<TeamLookupRow>("PUT", `${ws(workspaceId)}/teams/${enc(teamId)}/lookups/categories/${enc(category)}`, { on }),
    settings: (workspaceId: string, patch: Partial<LookupSettings>) => request<LookupSettings>("PATCH", `${ws(workspaceId)}/lookups/settings`, patch),
  };
}

export const FIXTURES_FLAG = "otterflo.lookups.fixtures";

/** Development only: the fixtures answer instead of the API while the flag is set. */
function fixturesOn(): boolean {
  if (!import.meta.env.DEV || typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(FIXTURES_FLAG) === "1";
  } catch {
    return false;
  }
}

let fixtureRequester: Promise<Requester> | null = null;

const appRequester: Requester = (method, path, body) => {
  if (fixturesOn()) {
    fixtureRequester ??= import("./dev-fixtures").then((module) => module.fixtureRequester());
    return fixtureRequester.then((request) => request(method, path, body));
  }
  return api.request(method, path, body);
};

export type LookupsApi = ReturnType<typeof createLookupsApi>;

export const lookupsApi = createLookupsApi(appRequester);

export const lookupKeys = {
  all: (workspaceId: string) => ["workspaces", workspaceId, "lookups"] as const,
  overview: (workspaceId: string) => ["workspaces", workspaceId, "lookups", "overview"] as const,
  category: (workspaceId: string, category: string) => ["workspaces", workspaceId, "lookups", "categories", category] as const,
  answerers: (workspaceId: string, lookup: string) => ["workspaces", workspaceId, "lookups", "answerers", lookup] as const,
};

export const lookupsQuery = (workspaceId: string) =>
  queryOptions({ queryKey: lookupKeys.overview(workspaceId), queryFn: () => lookupsApi.overview(workspaceId), staleTime: 30_000 });

export const lookupCategoryQuery = (workspaceId: string, category: string) =>
  queryOptions({ queryKey: lookupKeys.category(workspaceId, category), queryFn: () => lookupsApi.category(workspaceId, category) });

export const lookupAnswerersQuery = (workspaceId: string, lookup: string) =>
  queryOptions({ queryKey: lookupKeys.answerers(workspaceId, lookup), queryFn: () => lookupsApi.answerers(workspaceId, lookup), staleTime: 30_000 });

/** Every Lookups answer is read again together after a change. */
function invalidateLookups(queryClient: QueryClient, workspaceId: string) {
  void queryClient.invalidateQueries({ queryKey: lookupKeys.all(workspaceId) });
}

type Snapshot = Array<[readonly unknown[], unknown]>;

/** Keeps what a change touches, so an error puts it back. */
function snapshot(queryClient: QueryClient, keys: ReadonlyArray<readonly unknown[]>): Snapshot {
  return keys.map((key) => [key, queryClient.getQueryData(key)]);
}

function restore(queryClient: QueryClient, saved: Snapshot | undefined) {
  for (const [key, data] of saved ?? []) queryClient.setQueryData(key, data);
}

/** A category's switch (owners and admins): P9's Turn on, P10's header switch. */
export function useSetCategory(workspaceId: string, actor: Actor | null) {
  return useMutation(setCategoryOptions(useQueryClient(), workspaceId, actor));
}

export function setCategoryOptions(queryClient: QueryClient, workspaceId: string, actor: Actor | null, client: LookupsApi = lookupsApi) {
  return mutationOptions({
    mutationFn: ({ category, on }: { category: string; on: boolean }) => client.setCategory(workspaceId, category, on),
    onMutate: async ({ category, on }) => {
      const keys = [lookupKeys.overview(workspaceId), lookupKeys.category(workspaceId, category)];
      await Promise.all(keys.map((queryKey) => queryClient.cancelQueries({ queryKey })));
      const saved = snapshot(queryClient, keys);
      queryClient.setQueryData<LookupsOverview>(keys[0]!, (overview) => (overview ? withCategoryOn(overview, category, on, actor) : overview));
      queryClient.setQueryData<LookupCategoryPage>(keys[1]!, (page) => (page ? pageWithCategoryOn(page, on, actor) : page));
      return { saved };
    },
    onError: (error, _input, context) => {
      restore(queryClient, context?.saved);
      refreshRoleOnForbidden(queryClient, error);
    },
    onSuccess: (page, { category }) => queryClient.setQueryData(lookupKeys.category(workspaceId, category), page),
    onSettled: () => invalidateLookups(queryClient, workspaceId),
  });
}

/** A lookup's switch and what answers it instead (P10, P11). */
export function useSetLookup(workspaceId: string, category: string) {
  return useMutation(setLookupOptions(useQueryClient(), workspaceId, category));
}

export function setLookupOptions(queryClient: QueryClient, workspaceId: string, category: string, client: LookupsApi = lookupsApi) {
  return mutationOptions({
    mutationFn: ({ lookup, patch }: { lookup: string; patch: LookupPatch; answeredBy?: LookupRow["answeredBy"] }) => client.setLookup(workspaceId, lookup, patch),
    onMutate: async ({ lookup, patch, answeredBy }) => {
      const keys = [lookupKeys.overview(workspaceId), lookupKeys.category(workspaceId, category)];
      await Promise.all(keys.map((queryKey) => queryClient.cancelQueries({ queryKey })));
      const saved = snapshot(queryClient, keys);
      queryClient.setQueryData<LookupCategoryPage>(keys[1]!, (page) =>
        page ? pageWithLookup(page, lookup, { on: patch.on, ...(patch.answeredBy !== undefined ? { answeredBy: patch.answeredBy === null ? null : (answeredBy ?? null) } : {}) }) : page,
      );
      if (patch.on !== undefined) {
        const on = patch.on;
        queryClient.setQueryData<LookupsOverview>(keys[0]!, (overview) => (overview ? overviewWithLookup(overview, lookup, on) : overview));
      }
      return { saved };
    },
    onError: (error, _input, context) => {
      restore(queryClient, context?.saved);
      refreshRoleOnForbidden(queryClient, error);
    },
    onSuccess: (row) =>
      queryClient.setQueryData<LookupCategoryPage>(lookupKeys.category(workspaceId, category), (page) =>
        page ? { ...page, lookups: page.lookups.map((one) => (one.id === row.id ? { ...one, ...row } : one)) } : page,
      ),
    onSettled: () => invalidateLookups(queryClient, workspaceId),
  });
}

/** A team folder's switch for a category (P10's Team folders). */
export function useSetTeamCategory(workspaceId: string, category: string) {
  return useMutation(setTeamCategoryOptions(useQueryClient(), workspaceId, category));
}

export function setTeamCategoryOptions(queryClient: QueryClient, workspaceId: string, category: string, client: LookupsApi = lookupsApi) {
  return mutationOptions({
    mutationFn: ({ teamId, on }: { teamId: string; on: boolean }) => client.setTeamCategory(workspaceId, teamId, category, on),
    onMutate: async ({ teamId, on }) => {
      const key = lookupKeys.category(workspaceId, category);
      await queryClient.cancelQueries({ queryKey: key });
      const saved = snapshot(queryClient, [key]);
      queryClient.setQueryData<LookupCategoryPage>(key, (page) => (page ? pageWithTeam(page, teamId, on) : page));
      return { saved };
    },
    onError: (error, _input, context) => {
      restore(queryClient, context?.saved);
      refreshRoleOnForbidden(queryClient, error);
    },
    onSettled: () => invalidateLookups(queryClient, workspaceId),
  });
}

/** The monthly cap (owners) and "New team folders start on" (owners and admins). */
export function useLookupSettings(workspaceId: string) {
  return useMutation(lookupSettingsOptions(useQueryClient(), workspaceId));
}

export function lookupSettingsOptions(queryClient: QueryClient, workspaceId: string, client: LookupsApi = lookupsApi) {
  return mutationOptions({
    mutationFn: (patch: Partial<LookupSettings>) => client.settings(workspaceId, patch),
    onMutate: async (patch) => {
      const overviewKey = lookupKeys.overview(workspaceId);
      await queryClient.cancelQueries({ queryKey: lookupKeys.all(workspaceId) });
      const pages = queryClient.getQueriesData<LookupCategoryPage>({ queryKey: [...lookupKeys.all(workspaceId), "categories"] });
      const saved = snapshot(queryClient, [overviewKey, ...pages.map(([key]) => key)]);
      queryClient.setQueryData<LookupsOverview>(overviewKey, (overview) =>
        overview
          ? {
              ...overview,
              ...(patch.newTeamFoldersOn !== undefined ? { newTeamFoldersOn: patch.newTeamFoldersOn } : {}),
              ...(patch.monthlyCapCents !== undefined ? { cap: { ...overview.cap, monthlyCapCents: patch.monthlyCapCents } } : {}),
            }
          : overview,
      );
      if (patch.newTeamFoldersOn !== undefined) {
        const on = patch.newTeamFoldersOn;
        for (const [key] of pages) queryClient.setQueryData<LookupCategoryPage>(key, (page) => (page ? { ...page, newTeamFoldersOn: on } : page));
      }
      return { saved };
    },
    onError: (error, _input, context) => {
      restore(queryClient, context?.saved);
      refreshRoleOnForbidden(queryClient, error);
    },
    onSettled: () => invalidateLookups(queryClient, workspaceId),
  });
}

/** The side panel's Lookups row count: lookups on and available (null while loading or without lookups). */
export function useLookupsNavCount(workspaceId: string): number | null {
  const overview = useQuery({ ...lookupsQuery(workspaceId), staleTime: 60_000, retry: false });
  return overview.data ? navCount(overview.data) : null;
}
