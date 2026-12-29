import { MutationObserver, QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import { createLookupsApi, lookupKeys, lookupSettingsOptions, setCategoryOptions, setLookupOptions, setTeamCategoryOptions, type Requester } from "../api";
import { offLookups } from "../model";
import { fakeLookupsRequester } from "../dev-fixtures";
import { validateLookupCategorySearch, validateLookupsSearch } from "../routes";
import type { LookupCategoryPage, LookupsOverview } from "../types";
import { ALEX, HOOTSUITE, HUBSPOT, mockState, OVERVIEW, SOCIAL_PAGE, TEAMS } from "./fixtures";

function recorder() {
  const calls: Array<{ method: string; path: string; body?: unknown }> = [];
  const request: Requester = async <T>(method: string, path: string, body?: unknown) => {
    calls.push({ method, path, ...(body === undefined ? {} : { body }) });
    return {} as T;
  };
  return { calls, api: createLookupsApi(request) };
}

describe("The Lookups REST client (contracts/lookups.md)", () => {
  it("reads and writes the routes of the contract", async () => {
    const { calls, api } = recorder();
    await api.overview("ws 1");
    await api.category("ws 1", "social");
    await api.answerers("ws 1", "social_search");
    await api.setCategory("ws 1", "government", true);
    await api.setLookup("ws 1", "social_search", { on: false, answeredBy: { accountId: HOOTSUITE.accountId } });
    await api.setTeamCategory("ws 1", "team-1", "social", false);
    await api.settings("ws 1", { monthlyCapCents: null });
    expect(calls).toEqual([
      { method: "GET", path: "/v1/workspaces/ws%201/lookups" },
      { method: "GET", path: "/v1/workspaces/ws%201/lookups/categories/social" },
      { method: "GET", path: "/v1/workspaces/ws%201/lookups/social_search/answerers" },
      { method: "PUT", path: "/v1/workspaces/ws%201/lookups/categories/government", body: { on: true } },
      { method: "PUT", path: "/v1/workspaces/ws%201/lookups/social_search", body: { on: false, answeredBy: { accountId: HOOTSUITE.accountId } } },
      { method: "PUT", path: "/v1/workspaces/ws%201/teams/team-1/lookups/categories/social", body: { on: false } },
      { method: "PATCH", path: "/v1/workspaces/ws%201/lookups/settings", body: { monthlyCapCents: null } },
    ]);
  });

  it("keeps every answer under one key, so a change reads them all again", () => {
    for (const key of [lookupKeys.overview("w"), lookupKeys.category("w", "social"), lookupKeys.answerers("w", "x")]) {
      expect(key.slice(0, 3)).toEqual(lookupKeys.all("w"));
    }
  });
});

describe("The dev fixtures' stand-in", () => {
  it("answers the overview and keeps changes", async () => {
    const api = createLookupsApi(fakeLookupsRequester(mockState()));
    const before = await api.overview("w");
    expect(before.categories.find((category) => category.id === "government")?.status).toBe("off");
    await api.setCategory("w", "government", true);
    const after: LookupsOverview = await api.overview("w");
    expect(after.categories.find((category) => category.id === "government")?.status).toBe("active");
  });

  it("sets an answerer, clears it when the lookup is turned on, and refuses an unknown account", async () => {
    const api = createLookupsApi(fakeLookupsRequester(mockState()));
    const row = await api.setLookup("w", "company_lookup", { on: false, answeredBy: { accountId: HUBSPOT.accountId } });
    expect(row.answeredBy?.providerName).toBe("HubSpot");
    expect((await api.setLookup("w", "company_lookup", { on: true })).answeredBy).toBeNull();
    await expect(api.setLookup("w", "company_lookup", { on: false, answeredBy: { accountId: "nobody" } })).rejects.toMatchObject({ code: "invalid" });
    await expect(api.category("w", "generative_ai")).rejects.toMatchObject({ code: "not_found" });
  });

  it("turns a team folder off for a category", async () => {
    const api = createLookupsApi(fakeLookupsRequester(mockState()));
    const team = TEAMS[0]!;
    expect(await api.setTeamCategory("w", team.teamId, "social", false)).toMatchObject({ teamId: team.teamId, on: false });
    const page: LookupCategoryPage = await api.category("w", "social");
    expect(page.teams.find((one) => one.teamId === team.teamId)?.on).toBe(false);
  });

  it("reads the cap and new folders back", async () => {
    const api = createLookupsApi(fakeLookupsRequester(mockState()));
    expect(await api.settings("w", { monthlyCapCents: 12_000, newTeamFoldersOn: false })).toEqual({ monthlyCapCents: 12_000, newTeamFoldersOn: false });
    expect((await api.overview("w")).cap.monthlyCapCents).toBe(12_000);
  });
});

describe("Optimistic switches", () => {
  const refusing = createLookupsApi(async () => {
    throw new ApiError("api", 403, "forbidden", "Only owners and admins change lookups.");
  });

  function seeded() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    client.setQueryData(lookupKeys.overview("w"), OVERVIEW);
    client.setQueryData(lookupKeys.category("w", "social"), SOCIAL_PAGE);
    return client;
  }

  it("show a category off at once and keep it when the server agrees", async () => {
    const client = seeded();
    let seen: LookupsOverview | undefined;
    const api = createLookupsApi(async <T>(method: string, path: string, body?: unknown) => {
      seen = client.getQueryData<LookupsOverview>(lookupKeys.overview("w"));
      return fakeLookupsRequester(mockState())<T>(method, path, body);
    });
    await new MutationObserver(client, setCategoryOptions(client, "w", ALEX, api)).mutate({ category: "social", on: false });
    expect(seen?.categories.find((category) => category.id === "social")).toMatchObject({ on: false, status: "off", offBy: ALEX });
    expect(client.getQueryData<LookupCategoryPage>(lookupKeys.category("w", "social"))?.category.on).toBe(false);
  });

  it("put a category back when the server refuses", async () => {
    const client = seeded();
    await expect(new MutationObserver(client, setCategoryOptions(client, "w", ALEX, refusing)).mutate({ category: "social", on: false })).rejects.toThrow();
    expect(client.getQueryData<LookupsOverview>(lookupKeys.overview("w"))?.categories.find((category) => category.id === "social")?.on).toBe(true);
    expect(client.getQueryData<LookupCategoryPage>(lookupKeys.category("w", "social"))?.category.on).toBe(true);
  });

  it("put a lookup and its answerer back when the server refuses", async () => {
    const client = seeded();
    const observer = new MutationObserver(client, setLookupOptions(client, "w", "social", refusing));
    await expect(observer.mutate({ lookup: "social_search", patch: { on: true } })).rejects.toThrow();
    const row = client.getQueryData<LookupCategoryPage>(lookupKeys.category("w", "social"))?.lookups.find((one) => one.id === "social_search");
    expect(row?.on).toBe(false);
    expect(row?.answeredBy?.provider).toBe("hootsuite");
    expect(offLookups(client.getQueryData<LookupsOverview>(lookupKeys.overview("w"))!).map((one) => one.id)).toContain("social_search");
  });

  it("set a team folder and the new-folders setting at once", async () => {
    const client = seeded();
    const team = TEAMS[2]!;
    await new MutationObserver(client, setTeamCategoryOptions(client, "w", "social", createLookupsApi(fakeLookupsRequester(mockState())))).mutate({ teamId: team.teamId, on: false });
    expect(client.getQueryData<LookupCategoryPage>(lookupKeys.category("w", "social"))?.teams.find((one) => one.teamId === team.teamId)?.on).toBe(false);
    await expect(new MutationObserver(client, lookupSettingsOptions(client, "w", refusing)).mutate({ newTeamFoldersOn: false })).rejects.toThrow();
    expect(client.getQueryData<LookupsOverview>(lookupKeys.overview("w"))?.newTeamFoldersOn).toBe(true);
    expect(client.getQueryData<LookupCategoryPage>(lookupKeys.category("w", "social"))?.newTeamFoldersOn).toBe(true);
  });
});

describe("Addresses", () => {
  it("keeps only the queries the pages know", () => {
    expect(validateLookupsSearch({ tab: "off", q: "  news " })).toEqual({ tab: "off", q: "  news " });
    expect(validateLookupsSearch({ tab: "all", q: "   " })).toEqual({});
    expect(validateLookupCategorySearch({ lookup: "social_search" })).toEqual({ lookup: "social_search" });
    expect(validateLookupCategorySearch({ lookup: "../etc" })).toEqual({});
  });
});
