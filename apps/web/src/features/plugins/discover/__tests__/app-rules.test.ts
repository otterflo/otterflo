import { describe, expect, it } from "vitest";
import type { Account, Plugin } from "../../types";
import { ruleHeading, rulesAccounts, toolRule } from "../app-rules";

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

  it("gives a tool its ability's rule, and how many tools share it", () => {
    const account = {
      abilities: [
        { id: "read", label: "Read", effect: "read", rule: "allowed", default: "allowed", takes: ["allowed", "needs_approval", "ask", "off"], apis: 2 },
        { id: "change", label: "Make changes", effect: "write", rule: "needs_approval", default: "ask", takes: ["allowed", "needs_approval", "ask", "off"], apis: 1 },
      ],
      apis: [
        { api: "hubspot.companies.search", title: "Search companies", ability: "read", writes: "never" },
        { api: "hubspot.companies.get", title: "Read a company", ability: "read", writes: "never" },
        { api: "hubspot.contacts.update", title: "Change a contact", ability: "change", writes: "always" },
      ],
    } as unknown as Pick<Account, "abilities" | "apis">;
    const read = toolRule(account, "hubspot.companies.search")!;
    expect([read.rule, read.shares]).toEqual(["allowed", 2]);
    expect(ruleHeading(read)).toBe("Read · 2 tools share this rule");
    const change = toolRule(account, "hubspot.contacts.update")!;
    expect([change.rule, ruleHeading(change)]).toEqual(["needs_approval", "Make changes"]);
    expect(toolRule(account, "hubspot.deals.update")).toBeNull();
  });
});
