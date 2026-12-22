import { describe, expect, it } from "vitest";
import { folderOrder, initialFolders, nextLine } from "../connect-dialog";
import { TEAM_IDS, TEAMS } from "../fixtures";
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

  it("points at the routes: the Plugins page is the section's main page", () => {
    expect(discoverAt.discover()).toEqual({ to: "/w/$workspace/plugins" });
    expect(discoverAt.app("hubspot")).toEqual({ to: "/w/$workspace/plugins/discover/$provider", params: { provider: "hubspot" } });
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
