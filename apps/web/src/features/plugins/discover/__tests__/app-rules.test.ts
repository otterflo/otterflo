import { describe, expect, it } from "vitest";
import type { Plugin } from "../../types";
import { rulesAccounts } from "../app-rules";

const plugin = (id: string, name: string, owner: Plugin["owner"], extra: Partial<Plugin> = {}): Plugin =>
  ({ kind: "account", id, provider: "hubspot", providerName: "HubSpot", name, handle: "acme", owner, status: "connected", rules: { reads: "allowed", changes: null, readOnly: false }, ...extra }) as Plugin;

describe("the accounts that an app's page leads to", () => {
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
});
