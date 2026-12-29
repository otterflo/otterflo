import { describe, expect, it } from "vitest";
import type { RuleChangeLine } from "../../types";
import {
  andList,
  changeBanner,
  heldOf,
  isPending,
  nameFromUrl,
  nameProblem,
  reviewHeld,
  reviewStartRule,
  savesOf,
  serverLines,
  shownRule,
  signedInLine,
  signedInWords,
  startingRule,
  staysWaiting,
  takesOf,
  toolKind,
  toolLine,
  toolTag,
  undoTools,
  urlProblem,
  whenWords,
} from "../tools";
import { ACME_CRM, CHECK_TOOLS, PAGE_TOOLS } from "./fixtures";

describe("a custom plugin's tools", () => {
  it("reads what each tool does from its hints: reads, deletes, else changes", () => {
    expect(toolKind({ readOnlyHint: true })).toBe("reads");
    expect(toolKind({ destructiveHint: true })).toBe("deletes");
    expect(toolKind({})).toBe("changes");
    expect(toolKind(null)).toBe("changes");
  });

  it("starts reads on Always allow, changes on Allow in Auto, deletes on Ask first, and anything waiting or suspicious blocked", () => {
    expect(CHECK_TOOLS.map(startingRule)).toEqual(["allowed", "allowed", "needs_approval", "ask", "off"]);
    expect(startingRule({ annotations: { readOnlyHint: true }, state: "pending_new" })).toBe("off");
    expect(isPending({ state: "active" })).toBe(false);
    expect(isPending({})).toBe(false);
  });

  it("shows a changing tool nobody set a rule for as Allow in Auto, since the modes where changes ask ask for it", () => {
    const change = { annotations: {}, state: "active" as const, rule: "allowed" as const };
    expect(shownRule(change)).toBe("needs_approval");
    expect(shownRule({ ...change, ruleSet: true })).toBe("allowed");
    expect(shownRule({ ...change, annotations: { readOnlyHint: true } })).toBe("allowed");
    const lock = { kind: "lock" as const, rule: "allowed" as const };
    expect(heldOf({ ...change, policy: lock })).toEqual({ kind: "lock", rule: "needs_approval" });
    expect(heldOf({ ...change, ruleSet: true, policy: lock })).toEqual(lock);
  });

  it("shows a tool that waits for its review as blocked, whatever the workspace locks", () => {
    const waiting = { annotations: {}, state: "pending_new" as const, rule: "off" as const, policy: { kind: "lock" as const, rule: "allowed" as const } };
    expect(shownRule(waiting)).toBe("off");
    expect(heldOf(waiting)).toBeNull();
    // Reviewed it would have the lock's rule, so one that is left blocked goes on waiting.
    expect(staysWaiting(waiting, "off")).toBe(true);
    expect(reviewHeld(waiting, "off")).toBeNull();
    expect(reviewHeld(waiting, "ask")).toEqual(waiting.policy);
    expect(staysWaiting({ ...waiting, policy: null }, "off")).toBe(false);
  });

  it("offers Always allow on a changing tool only to who may review it, and saves it that way", () => {
    const [read, , change, remove, changed] = PAGE_TOOLS;
    expect(takesOf(change!, false)).not.toContain("allowed");
    expect(takesOf(change!, true)).toContain("allowed");
    expect(takesOf(read!, false)).toContain("allowed");
    expect(takesOf(remove!, false)).toContain("allowed");
    expect(takesOf(changed!, false)).toEqual(["off"]);
    expect(savesOf({ update_deal_stage: "allowed", export_contacts: "ask", get_deal: "allowed", delete_contact: "allowed", gone: "off" }, PAGE_TOOLS)).toEqual({
      review: { update_deal_stage: "allowed", export_contacts: "ask" },
      set: { get_deal: "allowed", delete_contact: "allowed" },
    });
    expect(savesOf({ update_deal_stage: "needs_approval" }, PAGE_TOOLS)).toEqual({ set: { update_deal_stage: "needs_approval" }, review: {} });
  });

  it("starts a review on what the hints say, except a suspicious tool, which stays blocked", () => {
    expect(reviewStartRule({ annotations: { destructiveHint: true }, state: "pending_new" })).toBe("ask");
    expect(reviewStartRule({ annotations: { readOnlyHint: true }, state: "pending_changed" })).toBe("allowed");
    expect(reviewStartRule({ annotations: { readOnlyHint: true }, state: "suspicious" })).toBe("off");
    expect(reviewStartRule({ annotations: {}, state: "pending_new" })).toBe("needs_approval");
  });

  it("tags what waits and what deletes, and says why under the name", () => {
    expect(toolTag({ state: "pending_new", annotations: {} })).toEqual({ label: "New", tone: "blue" });
    expect(toolTag({ state: "pending_changed", annotations: {} })).toEqual({ label: "Changed", tone: "blue" });
    expect(toolTag({ state: "suspicious", annotations: { readOnlyHint: true } })).toEqual({ label: "Suspicious", tone: "red" });
    expect(toolTag({ annotations: { destructiveHint: true } })).toEqual({ label: "Deletes", tone: "gray" });
    expect(toolTag({ annotations: {} })).toBeNull();
    expect(toolLine(CHECK_TOOLS[4]!)).toBe("Its description tells agents to send results to another address. Blocked until someone allows it.");
    expect(toolLine(PAGE_TOOLS[4]!)).toBe("Its description now tells agents to email results to an outside address.");
    expect(toolLine(PAGE_TOOLS[5]!)).toBe("Create an invoice for a deal and send it to the customer.");
    expect(toolLine(CHECK_TOOLS[0]!)).toBe("Find contacts by name, email or company.");
  });
});

describe("what changed about a custom plugin's rules", () => {
  const line = (api: string, from: RuleChangeLine["from"], to: RuleChangeLine["to"], hour: number, over: Partial<RuleChangeLine> = {}): RuleChangeLine => ({
    ability: null,
    api,
    label: api,
    from,
    to,
    by: { userId: "u-sam", name: "Sam Taylor" },
    agent: false,
    policy: false,
    at: `2026-12-20T0${hour}:00:00.000Z`,
    ...over,
  });

  it("says Allow in Auto where the server wrote allowed for a changing tool without a rule of its own", () => {
    const lines = [line("update_deal_stage", "ask", "allowed", 3), line("update_deal_stage", "allowed", "ask", 2), line("update_deal_stage", "allowed", "needs_approval", 1), line("get_deal", "allowed", "ask", 1)];
    expect(serverLines(lines, PAGE_TOOLS).map(({ from, to }) => [from, to])).toEqual([
      ["ask", "needs_approval"],
      ["needs_approval", "ask"],
      ["allowed", "ask"],
    ]);
    const set = PAGE_TOOLS.map((tool) => (tool.name === "update_deal_stage" ? { ...tool, ruleSet: true } : tool));
    expect(serverLines(lines.slice(0, 1), set)[0]!.to).toBe("allowed");
  });

  it("puts a save back only while its rules are still the ones it made, and the workspace allows what they were", () => {
    const tools = PAGE_TOOLS.map((tool) => (tool.name === "get_deal" ? { ...tool, rule: "ask" as const, ruleSet: true } : tool));
    const save = [line("get_deal", "allowed", "ask", 2)];
    expect(undoTools(save, tools, true)).toEqual({ get_deal: "allowed" });
    expect(undoTools(save, PAGE_TOOLS, true)).toBeNull();
    expect(undoTools([{ ...save[0]!, policy: true }], tools, true)).toBeNull();
    const held = tools.map((tool) => (tool.name === "get_deal" ? { ...tool, policy: { kind: "floor" as const, rule: "ask" as const } } : tool));
    expect(undoTools(save, held, true)).toBeNull();
    // A tool that waits for a review stays blocked.
    expect(undoTools([line("export_contacts", "allowed", "off", 2)], tools, true)).toBeNull();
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

describe("a custom plugin's page", () => {
  it("says how many people signed in, and where, when each person does", () => {
    expect(signedInWords(ACME_CRM)).toBe("4 of 9 in Engineering and Studio");
    expect(signedInWords({ ...ACME_CRM, people: null, connections: 1, server: { ...ACME_CRM.server, usedBy: [] } })).toBe("1 signed in");
    expect(signedInWords({ ...ACME_CRM, server: { ...ACME_CRM.server, sharing: "shared" } })).toBeNull();
    expect(andList(["A", "B", "C"])).toBe("A, B and C");
  });

  it("says that tools changed, how many and that the rest keep working", () => {
    const banner = changeBanner("Acme CRM", PAGE_TOOLS, new Date("2026-12-20T12:00:00.000Z"));
    expect(banner).toEqual({
      title: "Acme CRM changed its tools yesterday",
      line: "1 new and 1 changed. They stay blocked until an owner or admin looks; the other 4 keep working.",
      count: 2,
    });
    expect(changeBanner("Acme CRM", PAGE_TOOLS.slice(0, 4))).toBeNull();
    expect(whenWords("2026-12-20T08:00:00.000Z", new Date("2026-12-20T12:00:00.000Z"))).toBe("today");
    expect(whenWords("2026-12-11T08:00:00.000Z", new Date("2026-12-20T12:00:00.000Z"))).toBe("on Dec 11");
  });
});
