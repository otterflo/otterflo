import { describe, expect, it } from "vitest";
import { pluginOwners, teamPluginRows } from "../panel-groups";
import type { Plugin, TeamPlugins } from "../types";

const plugin = (id: string, extra: Partial<Plugin>): Plugin =>
  ({ id, kind: "account", provider: "gmail", providerName: "Gmail", name: `${id}@acme.example`, owner: { kind: "workspace" }, usedBy: null, ...extra }) as Plugin;

describe("Plugins' side panel", () => {
  it("lists a teamspace's plugins as its page does: Shared opens the workspace account, Each person the person's own or Connect", () => {
    const team = {
      teamId: "sales",
      memberCount: 3,
      canManage: false,
      nudges: [],
      plugins: [
        { provider: "notion", providerName: "Notion", mode: "shared", available: true, yourStatus: null, accounts: [{ id: "n1", handle: "acme", status: "connected", folder: null, connectedBy: null }] },
        { provider: "gmail", providerName: "Gmail", mode: "each_person", available: true, yourStatus: { status: "not_connected", accountId: null, handle: null }, accounts: [] },
        { provider: "slack", providerName: "Slack", mode: "each_person", available: false, yourStatus: { status: "connected", accountId: "s9", handle: "sam" }, accounts: [] },
      ],
    } as unknown as TeamPlugins;
    expect(teamPluginRows("sales", team, []).map((row) => [row.providerName, row.mode, row.accountId, row.needsYours, row.available])).toEqual([
      ["Gmail", "each_person", null, true, true],
      ["Notion", "shared", "n1", false, true],
      ["Slack", "each_person", "s9", false, false],
    ]);
  });

  it("falls back to the workspace accounts whose Who can use it names the team", () => {
    const plugins = [
      plugin("a", { usedBy: [{ teamId: "sales", name: "Sales", folder: null }] }),
      plugin("b", { usedBy: [{ teamId: "mkt", name: "Marketing", folder: null }] }),
      plugin("c", { owner: { kind: "person", userId: "u1", name: "Alex Morgan" } }),
    ];
    expect(teamPluginRows("sales", undefined, plugins).map((row) => [row.accountId, row.mode])).toEqual([["a", "shared"]]);
  });

  it("splits the workspace's plugins from the person's own, leaving out others' own", () => {
    const plugins = [
      plugin("w", {}),
      plugin("mine", { owner: { kind: "person", userId: "u1", name: "Alex Morgan" } }),
      plugin("theirs", { owner: { kind: "person", userId: "u2", name: "Sam Taylor" } }),
    ];
    const owners = pluginOwners(plugins, "u1");
    expect(owners.workspace.map((item) => item.id)).toEqual(["w"]);
    expect(owners.yours.map((item) => item.id)).toEqual(["mine"]);
  });
});
