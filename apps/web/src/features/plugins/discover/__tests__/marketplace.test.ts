import { describe, expect, it } from "vitest";
import {
  answersLine,
  appHeaderLine,
  cardStatus,
  categoryRows,
  connectedMatches,
  connectLines,
  discoverApps,
  groupLine,
  popularApps,
  requestLine,
  rowStatus,
  ruleChips,
  teamFoldersLine,
  toolsLine,
  weekCallsLine,
  whoSignsIn,
} from "../marketplace";
import { CATALOG, CONNECTED, ENTRIES, HUBSPOT_PAGE, HUBSPOT_REQUEST } from "../fixtures";

const connected = (provider: string) => CONNECTED.find((row) => row.provider === provider)!;
const entry = (provider: string) => ENTRIES.find((candidate) => candidate.provider === provider)!;

describe("Discover's categories (P12)", () => {
  it("lists All apps, Built-in Lookups, then every category with its count, slashes in the titles", () => {
    const rows = categoryRows(CATALOG);
    expect(rows.slice(0, 3).map((row) => [row.id, row.title, row.count])).toEqual([
      ["all", "All apps", ENTRIES.length],
      ["lookups", "Built-in Lookups", 50],
      ["communication", "Communication", 3],
    ]);
    expect(rows.map((row) => row.title)).toContain("Sales/CRM");
    expect(rows.map((row) => row.title)).toContain("HR/Recruiting");
    expect(rows.some((row) => row.id === "other")).toBe(false);
  });

  it("counts the lookups from the contract while the catalog doesn't say", () => {
    expect(categoryRows({ entries: [], categories: undefined })[1]!.count).toBe(50);
  });
});

describe("which apps show", () => {
  it("keeps one category's, and the search's", () => {
    expect(discoverApps(ENTRIES, { category: "sales_crm", query: "", sort: "name" }).map((app) => app.provider)).toEqual(["hubspot", "salesforce"]);
    expect(discoverApps(ENTRIES, { category: "all", query: "crm", sort: "name" }).map((app) => app.provider)).toEqual(["hubspot", "salesforce"]);
    expect(discoverApps(ENTRIES, { category: "all", query: "issues", sort: "name" }).map((app) => app.provider)).toEqual(["jira", "linear"]);
  });

  it("sorts Popular by the workspace's popular list, then connected, then what can connect, then name", () => {
    const shown = discoverApps(ENTRIES, { category: "all", query: "", sort: "popular", popular: CATALOG.popular }).map((app) => app.provider);
    expect(shown.slice(0, 6)).toEqual(CATALOG.popular);
    expect(shown.indexOf("stripe")).toBeLessThan(shown.indexOf("figma"));
    expect(shown.at(-1)).toBe("greenhouse");
  });

  it("gives Popular in the API's order", () => {
    expect(popularApps(CATALOG).map((app) => app.name)).toEqual(["Email (IMAP)", "Slack", "HubSpot", "Notion", "Linear", "Google Drive"]);
  });
});

describe("a card's words", () => {
  it("says what it is and how many tools", () => {
    expect(toolsLine(entry("hubspot"))).toBe("CRM · 355 tools");
    expect(toolsLine({ ...entry("greenhouse"), toolCount: null, counts: null })).toBe("Recruiting");
    expect(toolsLine({ provider: "sample-app", category: "other", toolCount: 1, counts: null })).toBe("Other · 1 tool");
  });

  it("says how people sign in when connected, who asked for it, or nothing", () => {
    expect(cardStatus(entry("imap"), connected("imap"))).toEqual({ tone: "success", label: "Connected", detail: "9 people signed in" });
    expect(cardStatus(entry("slack"), connected("slack"))).toEqual({ tone: "success", label: "Connected", detail: "one shared account" });
    expect(cardStatus({ ...entry("slack"), connected: 2 }, connected("slack"))).toEqual({ tone: "success", label: "Connected", detail: "2 accounts" });
    expect(cardStatus(entry("hubspot"), undefined)).toEqual({ tone: "warning", label: "Requested by Sam", detail: "for Marketing" });
    expect(cardStatus({ ...entry("hubspot"), requested: { open: 1, teams: [], mine: true, by: [] } }, undefined)?.label).toBe("Requested by you");
    expect(cardStatus(entry("jira"), undefined)).toBeNull();
    expect(cardStatus(entry("google-drive"), connected("google-drive"))?.label).toBe("Needs attention");
  });
});

describe("the Connected tab (P15)", () => {
  it("says who signs in and where", () => {
    expect(whoSignsIn(connected("google-drive"))).toEqual({ mode: "Each person", detail: "6 signed in" });
    expect(whoSignsIn(connected("notion"))).toEqual({ mode: "Shared", detail: "Dana's account" });
    expect(whoSignsIn(connected("slack"))).toEqual({ mode: "Shared", detail: "Acme workspace" });
    expect(teamFoldersLine(connected("google-drive"))).toBe("Engineering, Studio");
    expect(teamFoldersLine(connected("imap"))).toBe("All folders");
    expect(teamFoldersLine({ teams: [], allTeams: false })).toBe("None yet");
    expect(weekCallsLine(41)).toBe("41 calls");
    expect(weekCallsLine(1)).toBe("1 call");
    expect(weekCallsLine(0)).toBe("None");
  });

  it("offers Remind for people who need to sign in again and Remove for an unused shared account, to managers only", () => {
    expect(rowStatus(connected("google-drive"), true)).toEqual({ tone: "warning", text: "3 need to sign in again", action: "remind" });
    expect(rowStatus(connected("google-drive"), false).action).toBeNull();
    expect(rowStatus(connected("stripe"), true)).toEqual({ tone: "muted", text: "Unused for 30 days", action: "remove" });
    expect(rowStatus(connected("stripe"), false).action).toBeNull();
    expect(rowStatus(connected("slack"), true)).toEqual({ tone: "success", text: "Connected", action: null });
    expect(rowStatus({ ...connected("slack"), status: "needs_attention" }, false)).toEqual({ tone: "warning", text: "Needs to sign in again", action: "reconnect" });
  });

  it("names the lookups an account answers, and finds rows by app or folder", () => {
    expect(answersLine(connected("hootsuite"))).toBe("Answers Search social posts");
    expect(answersLine(connected("slack"))).toBeNull();
    expect(connectedMatches(connected("google-drive"), "studio")).toBe(true);
    expect(connectedMatches(connected("google-drive"), "slack")).toBe(false);
  });
});

describe("an app's page (P13) and its connect dialog (P14)", () => {
  it("writes the header and each group's line", () => {
    expect(appHeaderLine("CRM and marketing", 355)).toBe("CRM and marketing · 355 tools · works in chats, agents and routines");
    expect(appHeaderLine("Database", null)).toBe("Database · works in chats, agents and routines");
    expect(groupLine(184, "allowed")).toBe("184 tools · run on their own by default");
    expect(groupLine(171, "ask")).toBe("171 tools · ask a person first by default");
  });

  it("says how people connect", () => {
    expect(connectLines(HUBSPOT_PAGE, "HubSpot")).toEqual({ who: "One shared account, or each person signs in", signIn: "Signs in on HubSpot's own page" });
    expect(connectLines({ connect: { modes: ["shared"], signIn: "install" } }, "GitHub")).toEqual({ who: "One for the workspace", signIn: "Installs the GitHub app" });
  });

  it("says who asked for what", () => {
    expect(requestLine(HUBSPOT_REQUEST)).toBe("Sam Taylor asked for HubSpot in Marketing");
    expect(requestLine({ ...HUBSPOT_REQUEST, team: null })).toBe("Sam Taylor asked for HubSpot");
  });

  it("sums up the agent rules, with each change that is off by default", () => {
    expect(ruleChips(HUBSPOT_PAGE.apis)).toEqual([
      { label: "Reads allowed", tone: "success" },
      { label: "Changes ask first", tone: "warning" },
      { label: "Send a marketing email off", tone: "muted" },
    ]);
    expect(ruleChips(undefined)).toEqual([]);
  });
});
