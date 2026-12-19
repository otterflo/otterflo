import { describe, expect, it } from "vitest";
import { folderOrder, initialFolders, nextLine } from "../connect-dialog";
import { TEAM_IDS, TEAMS } from "../fixtures";
import { lookupsLine, lookupsOnCount, priceLabel } from "../lookups-stub";
import { discoverAt, isProviderId, validateAppSearch, validateDiscoverSearch } from "../routes";

describe("Discover's addresses", () => {
  it("keeps the category, search and Connected tab it knows", () => {
    expect(validateDiscoverSearch({ category: "sales_crm", q: " hub ", tab: "connected" })).toEqual({ category: "sales_crm", q: " hub ", tab: "connected" });
    expect(validateDiscoverSearch({ category: "lookups" })).toEqual({ category: "lookups" });
    expect(validateDiscoverSearch({ category: "all", tab: "off", q: "  " })).toEqual({});
    expect(validateDiscoverSearch({ category: "nope" })).toEqual({});
  });

  it("takes a request id and the connect flag on an app's page", () => {
    const id = "00000000-0000-4000-8000-0000000000f1";
    expect(validateAppSearch({ request: id, connect: "1" })).toEqual({ request: id, connect: 1 });
    expect(validateAppSearch({ request: "x", connect: "0" })).toEqual({});
  });

  it("points at the routes", () => {
    expect(discoverAt.app("hubspot")).toEqual({ to: "/w/$workspace/plugins/discover/$provider", params: { provider: "hubspot" } });
    expect(discoverAt.lookupCategory("lead_gen").params).toEqual({ category: "lead_gen" });
    expect(isProviderId("google-drive")).toBe(true);
    expect(isProviderId("../x")).toBe(false);
  });
});

describe("the connect dialog's folders (P14)", () => {
  it("starts with the request's folder on, then any picked ahead", () => {
    expect(initialFolders({ id: "r", by: "Sam Taylor", team: { teamId: TEAM_IDS.marketing, name: "Marketing" } }, [TEAM_IDS.studio, TEAM_IDS.marketing])).toEqual([TEAM_IDS.marketing, TEAM_IDS.studio]);
    expect(initialFolders(null)).toEqual([]);
  });

  it("lists the requested folder first, then General, then by name", () => {
    expect(folderOrder(TEAMS, TEAM_IDS.marketing).map((team) => team.name)).toEqual(["Marketing", "General", "Engineering", "Studio"]);
    expect(folderOrder(TEAMS, null).map((team) => team.name)).toEqual(["General", "Engineering", "Marketing", "Studio"]);
  });

  it("says what comes next", () => {
    expect(nextLine("shared", "HubSpot", false, true)).toBe("You'll sign in on HubSpot next");
    expect(nextLine("each_person", "HubSpot", false, false)).toBe("Each person signs in from their Plugins home");
    expect(nextLine("each_person", "HubSpot", false, true)).toBe("You'll sign in on HubSpot next, as yourself");
  });
});

describe("the lookups stub's words", () => {
  it("prices under a cent with one significant digit", () => {
    expect(priceLabel(2000)).toBe("0.2¢");
    expect(priceLabel(120)).toBe("0.01¢");
    expect(priceLabel(20_000)).toBe("2¢");
    expect(priceLabel(1_200_000)).toBe("$1.20");
    expect(lookupsLine({ lookups: 10, fromMicros: 2000 })).toBe("10 lookups · from 0.2¢");
    expect(lookupsLine({ lookups: 1, fromMicros: null })).toBe("1 lookup");
  });

  it("counts the lookups on and available, else every lookup", () => {
    expect(lookupsOnCount(undefined, 50)).toBe(50);
    const summary = { backend: { kind: "cloud" as const, ready: true, reason: null, canLink: false }, categories: [], canManage: true };
    expect(lookupsOnCount({ ...summary, lookups: [{ id: "a", on: true, available: true }, { id: "b", on: false, available: true }, { id: "c", on: true, available: false }] }, 50)).toBe(1);
  });
});
