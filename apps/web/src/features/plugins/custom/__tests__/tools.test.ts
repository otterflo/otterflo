import { describe, expect, it } from "vitest";
import { PEOPLE, TEAM_IDS } from "../../discover/fixtures";
import {
  andList,
  changeBanner,
  isPending,
  nameFromUrl,
  nameProblem,
  reviewStartRule,
  serverFacts,
  serverListStatus,
  serverStatus,
  sharedServers,
  signedInLine,
  startingRule,
  startingRules,
  teamServers,
  toolKind,
  toolLabel,
  toolLine,
  urlProblem,
  whenWords,
} from "../tools";
import { ACME_CRM, CHECK_TOOLS, PAGE_TOOLS, SERVERS } from "./fixtures";

describe("a custom plugin's tools", () => {
  it("reads what each tool does from its hints: reads, deletes, else changes", () => {
    expect(toolKind({ readOnlyHint: true })).toBe("reads");
    expect(toolKind({ destructiveHint: true })).toBe("deletes");
    expect(toolKind({})).toBe("changes");
    expect(toolKind(null)).toBe("changes");
  });

  it("starts reads and changes on Runs, deletes on Asks first, and anything waiting or suspicious Off", () => {
    expect(startingRules(CHECK_TOOLS)).toEqual({ search_contacts: "allowed", get_deal: "allowed", update_deal_stage: "allowed", delete_contact: "ask", export_contacts: "off" });
    expect(startingRule({ annotations: { readOnlyHint: true }, state: "pending_new" })).toBe("off");
    expect(isPending({ state: "active" })).toBe(false);
    expect(isPending({})).toBe(false);
  });

  it("starts a review on what the hints say, except a suspicious tool, which stays Off", () => {
    expect(reviewStartRule({ annotations: { destructiveHint: true }, state: "pending_new" })).toBe("ask");
    expect(reviewStartRule({ annotations: { readOnlyHint: true }, state: "pending_changed" })).toBe("allowed");
    expect(reviewStartRule({ annotations: { readOnlyHint: true }, state: "suspicious" })).toBe("off");
  });

  it("labels New and Changed while they wait, else what the tool does; a suspicious tool keeps its kind and says why", () => {
    expect(toolLabel({ state: "pending_new", annotations: {} })).toEqual({ text: "New", tone: "primary" });
    expect(toolLabel({ state: "pending_changed", annotations: {} })).toEqual({ text: "Changed", tone: "warning" });
    expect(toolLabel({ state: "suspicious", annotations: { readOnlyHint: true } })).toEqual({ text: "Reads", tone: "muted" });
    expect(toolLine(CHECK_TOOLS[4]!)).toBe("Its description tells agents to send results to another address. Off until you’ve read it.");
    expect(toolLine(PAGE_TOOLS[4]!)).toBe("Changed: its description now tells agents to email results to an outside address. Off until reviewed.");
    expect(toolLine(PAGE_TOOLS[5]!)).toBe("New: create an invoice for a deal and send it to the customer. Off until reviewed.");
    expect(toolLine(CHECK_TOOLS[0]!)).toBe("Find contacts by name, email or company.");
  });
});

describe("the add page's fields", () => {
  it("checks the URL before a round trip", () => {
    expect(urlProblem("")).toBe("Enter the server’s URL.");
    expect(urlProblem("mcp.acme.example")).toBe("That isn’t a URL. It starts with https://");
    expect(urlProblem("ftp://mcp.acme.example")).toBe("The URL starts with https://");
    expect(urlProblem(" https://mcp.acmecrm.example/mcp ")).toBeNull();
  });

  it("names a server from its host when it gives no name, and keeps names to one line of 60", () => {
    expect(nameFromUrl("https://mcp.acmecrm.example/mcp")).toBe("Acmecrm");
    expect(nameFromUrl("nope")).toBe("");
    expect(nameProblem(" ")).toBe("Give it a name.");
    expect(nameProblem("x".repeat(61))).toBe("60 characters at most.");
    expect(nameProblem("Acme CRM")).toBeNull();
  });

  it("says whom the sign-in is as, and how many tools it found", () => {
    expect(signedInLine({ handle: "sam@acme.example" }, 5)).toBe("Signed in as sam@acme.example · 5 tools");
    expect(signedInLine({ handle: null }, 1)).toBe("Signed in · 1 tool");
  });
});

describe("a custom plugin's page (P22)", () => {
  it("says Connected, how it is shared, who signed in of whom and where, and who added it", () => {
    expect(serverStatus(ACME_CRM)).toEqual({ text: "Connected", tone: "success" });
    expect(serverFacts(ACME_CRM, PEOPLE.alex.userId)).toEqual(["each person signs in", "4 of 9 in Engineering and Studio", "added by Sam Taylor"]);
    expect(serverFacts(ACME_CRM, PEOPLE.sam.userId).at(-1)).toBe("added by you");
    expect(serverStatus({ ...ACME_CRM, myConnection: null })).toEqual({ text: "You haven’t signed in", tone: "muted" });
    expect(serverStatus({ ...ACME_CRM, server: { ...ACME_CRM.server, status: "pending_approval" } }).tone).toBe("warning");
    expect(andList(["A", "B", "C"])).toBe("A, B and C");
  });

  it("puts a banner over tools that changed, saying how many and that the rest keep working", () => {
    const banner = changeBanner("Acme CRM", PAGE_TOOLS, new Date("2026-12-20T12:00:00.000Z"));
    expect(banner).toEqual({
      title: "Acme CRM changed its tools yesterday",
      line: "1 new and 1 changed. They stay off until an owner or admin looks; the other 4 keep working.",
      count: 2,
    });
    expect(changeBanner("Acme CRM", PAGE_TOOLS.slice(0, 4))).toBeNull();
    expect(whenWords("2026-12-20T08:00:00.000Z", new Date("2026-12-20T12:00:00.000Z"))).toBe("today");
    expect(whenWords("2026-12-11T08:00:00.000Z", new Date("2026-12-20T12:00:00.000Z"))).toBe("on Dec 11");
  });
});

describe("custom plugins in the side panel and on the Plugins page", () => {
  it("draws a team folder's servers and the shared ones as plug tiles, leaving out what waits and what's only someone's", () => {
    expect(teamServers(TEAM_IDS.studio, SERVERS).map((one) => one.providerName)).toEqual(["Acme CRM", "Studio Assets"]);
    expect(teamServers(TEAM_IDS.studio, SERVERS)[0]).toMatchObject({ provider: `mcp:${SERVERS[0]!.id}`, mode: "each_person" });
    expect(teamServers(TEAM_IDS.general, SERVERS)).toEqual([]);
    expect(sharedServers(SERVERS).map((one) => one.providerName)).toEqual(["Studio Assets"]);
  });

  it("gives each server a status for its row", () => {
    expect(serverListStatus(SERVERS[0]!)).toEqual({ text: "2 tools to review", tone: "warning" });
    expect(serverListStatus(SERVERS[1]!)).toEqual({ text: "Connected", tone: "success" });
    expect(serverListStatus(SERVERS[2]!)).toEqual({ text: "Waiting for approval", tone: "warning" });
  });
});
