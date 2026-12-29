import { describe, expect, it } from "vitest";
import {
  answersLine,
  cardState,
  categoryRows,
  connectedHow,
  connectedMatches,
  connectLines,
  discoverApps,
  popularApps,
  requestLine,
  startingRules,
  toolsLine,
} from "../marketplace";
import { CATALOG, CONNECTED, ENTRIES, HUBSPOT_PAGE, HUBSPOT_REQUEST } from "../fixtures";
import { entryOffer } from "../../home";
import type { CatalogEntry } from "../../types";

const connected = (provider: string) => CONNECTED.find((row) => row.provider === provider)!;
const entry = (provider: string) => ENTRIES.find((candidate) => candidate.provider === provider)!;

describe("the categories to pick from", () => {
  it("has all of them first, then each that has an app, with how many", () => {
    const rows = categoryRows(ENTRIES);
    expect(rows.slice(0, 2).map((row) => [row.id, row.title, row.count])).toEqual([
      ["all", "All categories", ENTRIES.length],
      ["communication", "Communication", 3],
    ]);
    expect(rows.map((row) => row.title)).toEqual(expect.arrayContaining(["Sales/CRM", "HR/Recruiting"]));
    expect(rows.some((row) => row.count === 0)).toBe(false);
  });

  it("counts what a search left, and keeps the one that shows", () => {
    const found = discoverApps(ENTRIES, { category: "all", query: "crm", sort: "name" });
    expect(categoryRows(found, "design").map((row) => [row.id, row.count])).toEqual([["all", 2], ["sales_crm", 2], ["design", 0]]);
  });
});

describe("which apps show", () => {
  it("keeps one category's, and the search's", () => {
    expect(discoverApps(ENTRIES, { category: "sales_crm", query: "", sort: "name" }).map((app) => app.provider)).toEqual(["hubspot", "salesforce"]);
    expect(discoverApps(ENTRIES, { category: "all", query: "crm", sort: "name" }).map((app) => app.provider)).toEqual(["hubspot", "salesforce"]);
    expect(discoverApps(ENTRIES, { category: "all", query: "issues", sort: "name" }).map((app) => app.provider)).toEqual(["jira", "linear"]);
  });

  it("finds them by what they do", () => {
    const mailbox = { ...entry("imap"), counts: { reads: 5, changes: 4, triggers: 2 } };
    expect(discoverApps([...ENTRIES.filter((app) => app.provider !== "imap"), mailbox], { category: "all", query: "email arrives", sort: "name" }).map((app) => app.provider)).toEqual(["imap"]);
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
    expect(toolsLine(entry("hubspot"))).toBe("CRM and marketing · 355 tools");
    expect(toolsLine({ ...entry("greenhouse"), toolCount: null, counts: null })).toBe("Recruiting");
    expect(toolsLine({ provider: "sample-app", category: "other", toolCount: 1, counts: null })).toBe("Other · 1 tool");
  });

  it("says how people sign in", () => {
    expect(connectedHow(connected("imap"))).toBe("9 people signed in");
    expect(connectedHow(connected("slack"))).toBe("one shared account");
    expect(connectedHow(connected("slack"), 2)).toBe("2 accounts");
  });
});

describe("how an app stands, and what this person can do about it", () => {
  const cloud = { canLink: false };
  const state = (app: CatalogEntry, role: "owner" | "member" = "owner") => cardState(app, CONNECTED.find((row) => row.provider === app.provider), entryOffer(app, role, cloud));

  it("is connected, or needs a sign-in, and has no button then", () => {
    expect(state(entry("slack"))).toEqual({ tag: { tone: "green", label: "Connected" }, words: null, action: null });
    expect(state(entry("google-drive"))).toEqual({ tag: { tone: "red", label: "Sign in again" }, words: null, action: null });
  });

  it("can be connected right there, also when someone asked for it", () => {
    expect(state(entry("jira"))).toEqual({ tag: null, words: null, action: "connect" });
    expect(state(entry("hubspot"))).toEqual({ tag: null, words: "Sam asked", action: "connect" });
    expect(state({ ...entry("hubspot"), requested: { open: 3, teams: [], mine: false, by: [] } }).words).toBe("3 people asked");
    expect(state({ ...entry("hubspot"), requested: { open: 1, teams: [], mine: true, by: [] } })).toEqual({ tag: { tone: "gray", label: "Asked" }, words: null, action: null });
  });

  it("says why it can't be, and lets a member ask", () => {
    const review = { ...entry("jira"), available: false, reason: "in_review" as const };
    expect(state(review)).toEqual({ tag: null, words: "In review", action: null });
    const refused = { ...entry("jira"), allowed: false };
    expect(state(refused)).toEqual({ tag: null, words: "Not allowed", action: null });
    expect(state(refused, "member")).toEqual({ tag: null, words: "Not allowed", action: "ask" });
    expect(state({ ...entry("slack"), allowed: false })).toEqual({ tag: { tone: "gray", label: "Paused" }, words: null, action: null });
  });
});

describe("what is connected", () => {
  it("names the lookups an account answers, and finds rows by app or folder", () => {
    expect(answersLine(connected("hootsuite"))).toBe("Answers Search social posts");
    expect(answersLine(connected("slack"))).toBeNull();
    expect(connectedMatches(connected("google-drive"), "studio")).toBe(true);
    expect(connectedMatches(connected("google-drive"), "slack")).toBe(false);
  });
});

describe("an app's page and its connect dialog", () => {
  it("says how people connect", () => {
    expect(connectLines(HUBSPOT_PAGE, "HubSpot")).toEqual({ who: "One shared account, or each person signs in", signIn: "Signs in on HubSpot's own page" });
    expect(connectLines({ connect: { modes: ["shared"], signIn: "install" } }, "GitHub")).toEqual({ who: "One for the workspace", signIn: "Installs the GitHub app" });
  });

  it("says who asked for what", () => {
    expect(requestLine(HUBSPOT_REQUEST)).toBe("Sam Taylor asked for HubSpot in Marketing");
    expect(requestLine({ ...HUBSPOT_REQUEST, team: null })).toBe("Sam Taylor asked for HubSpot");
  });

  it("sums up the rules a new account starts with, by what then happens", () => {
    expect(startingRules(HUBSPOT_PAGE.apis)).toBe("Reads: Always allow. Changes: Ask first.");
    expect(startingRules({ reads: { total: 0, rule: "allowed" }, changes: { total: 2, rule: "allowed" } })).toBe("Changes: Allow in Auto.");
  });
});
