import { describe, expect, it } from "vitest";
import type { Account, Plugin } from "../../types";
import { rulesAccounts, sectionOf, toolRule } from "../app-rules";

const plugin = (id: string, name: string, owner: Plugin["owner"], extra: Partial<Plugin> = {}): Plugin =>
  ({ kind: "account", id, provider: "hubspot", providerName: "HubSpot", name, handle: "acme", owner, status: "connected", rules: { reads: "allowed", changes: null, readOnly: false }, ...extra }) as Plugin;

describe("an app's page with accounts connected (P13; contracts/plugins.md, \"Rules\")", () => {
  it("shows the workspace's accounts first, then the viewer's own; never someone else's, a disconnected one or another app's", () => {
    const list = [
      plugin("a", "Sam's HubSpot", { kind: "person", userId: "u-sam", name: "Sam Taylor" }, { rules: null }),
      plugin("b", "Alex's HubSpot", { kind: "person", userId: "u-alex", name: "Alex Morgan" }),
      plugin("c", "Acme HubSpot", { kind: "workspace" }),
      plugin("d", "Acme HubSpot (old)", { kind: "workspace" }, { status: "disconnected" }),
      plugin("e", "Acme Notion", { kind: "workspace" }, { provider: "notion" }),
    ];
    expect(rulesAccounts(list, "hubspot", "u-alex").map((one) => one.name)).toEqual(["Acme HubSpot", "Alex's HubSpot"]);
  });

  const account = {
    abilities: [
      { id: "read", label: "Read", effect: "read", rule: "allowed", default: "allowed", takes: ["allowed", "needs_approval", "ask", "off"], apis: 2 },
      { id: "change", label: "Make changes", effect: "write", rule: "needs_approval", default: "ask", takes: ["allowed", "needs_approval", "ask", "off"], apis: 2 },
    ],
    apis: [
      { api: "hubspot.companies.search", title: "Search companies", ability: "read", writes: "never", rule: "allowed", own: false },
      { api: "hubspot.companies.get", title: "Read a company", ability: "read", writes: "never", rule: "allowed", own: false },
      { api: "hubspot.contacts.update", title: "Change a contact", ability: "change", writes: "always", rule: "needs_approval", own: false },
      { api: "hubspot.deals.update", title: "Change a deal", ability: "change", writes: "always", rule: "off", own: true },
    ],
  } as unknown as Pick<Account, "abilities" | "apis">;

  it("gives each tool its own rule, or its ability's", () => {
    expect(toolRule(account, "hubspot.contacts.update")).toMatchObject({ rule: "needs_approval", own: false });
    expect(toolRule(account, "hubspot.deals.update")).toMatchObject({ rule: "off", own: true, ability: { id: "change" } });
    expect(toolRule(account, "hubspot.notes.create")).toBeNull();
  });

  it("gives a section its abilities with their tools, and every tool's rule", () => {
    const changes = sectionOf(account, "changes");
    expect(changes.items.map((item) => [item.id, item.apis.map((api) => api.api)])).toEqual([["change", ["hubspot.contacts.update", "hubspot.deals.update"]]]);
    expect(changes.rules.map((one) => one.rule)).toEqual(["needs_approval", "off"]);
    expect(sectionOf(account, "reads").rules.map((one) => one.rule)).toEqual(["allowed", "allowed"]);
  });
});
