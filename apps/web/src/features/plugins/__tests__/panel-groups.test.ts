import { describe, expect, it } from "vitest";
import { accountLabel, folderOrder, fraction, groupTitle, iconStrip, isConnected, pluginOwners, sharedWithEveryone, STRIP_MAX, stripTitle, teamPluginRows } from "../panel-groups";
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

describe("the panel's rows (P16)", () => {
  const strip = (ids: string[]) => ids.map((id) => ({ provider: id, providerName: id, group: "more" as const }));

  it("shows at most six icons, then +N for the rest, one per provider", () => {
    expect(STRIP_MAX).toBe(6);
    expect(iconStrip(strip(["a", "b", "c"]))).toEqual({ shown: strip(["a", "b", "c"]), more: 0 });
    expect(iconStrip(strip(["a", "b", "c", "d", "e", "f"])).more).toBe(0);
    const seven = iconStrip(strip(["a", "b", "c", "d", "e", "f", "g"]));
    expect(seven.shown.map((item) => item.provider)).toEqual(["a", "b", "c", "d", "e", "f"]);
    expect(seven.more).toBe(1);
    expect(iconStrip(strip(["a", "a", "b"]))).toEqual({ shown: strip(["a", "b"]), more: 0 });
    expect(iconStrip([])).toEqual({ shown: [], more: 0 });
  });

  it("shares with everyone the workspace's own plugins, once per provider, by name; never a person's own", () => {
    const shared = sharedWithEveryone([
      plugin("w1", { provider: "slack", providerName: "Slack" }),
      plugin("w2", { provider: "hubspot", providerName: "HubSpot" }),
      plugin("w3", { provider: "hubspot", providerName: "HubSpot" }),
      plugin("p1", { provider: "notion", providerName: "Notion", owner: { kind: "person", userId: "u-sam", name: "Sam Taylor" } }),
    ]);
    expect(shared.map((item) => item.provider)).toEqual(["hubspot", "slack"]);
  });

  it("names accounts by their own names, the handle second, in the strips' and rows' tooltips", () => {
    expect(accountLabel({ name: "Acme HubSpot", handle: "acme" })).toBe("Acme HubSpot · acme");
    expect(accountLabel({ name: "Acme", handle: "acme" })).toBe("Acme");
    expect(accountLabel({ name: "Postgres (prod)" })).toBe("Postgres (prod)");
    // An older server's account has a handle only.
    expect(accountLabel({ handle: "hello@acme.example" })).toBe("hello@acme.example");
    const shared = sharedWithEveryone([
      plugin("w1", { provider: "slack", providerName: "Slack", name: "Acme Slack", handle: "acme" }),
      plugin("w2", { provider: "hubspot", providerName: "HubSpot", name: "Acme HubSpot", handle: "acme.example" }),
      plugin("w3", { provider: "hubspot", providerName: "HubSpot", name: "Acme leads", handle: "leads.acme.example" }),
    ]);
    expect(shared.map(stripTitle)).toEqual(["HubSpot: Acme HubSpot · acme.example, Acme leads · leads.acme.example", "Slack: Acme Slack · acme"]);
    expect(groupTitle("The plugins connected for the whole workspace", shared)).toBe(
      "The plugins connected for the whole workspace\nHubSpot: Acme HubSpot · acme.example, Acme leads · leads.acme.example\nSlack: Acme Slack · acme",
    );
    const team = {
      teamId: "sales",
      memberCount: 3,
      canManage: false,
      nudges: [],
      plugins: [
        { provider: "notion", providerName: "Notion", mode: "shared", available: true, yourStatus: null, accounts: [{ id: "n1", name: "Sales wiki", handle: "acme", status: "connected", folder: null, connectedBy: null }] },
        { provider: "gmail", providerName: "Gmail", mode: "each_person", available: true, yourStatus: { status: "connected", accountId: "g1", name: "Sam's Gmail", handle: "sam@acme.example" }, accounts: [] },
        { provider: "slack", providerName: "Slack", mode: "each_person", available: true, yourStatus: { status: "not_connected", accountId: null, handle: null }, accounts: [] },
      ],
    } as unknown as TeamPlugins;
    expect(teamPluginRows("sales", team, []).map(stripTitle)).toEqual(["Gmail: each person's own; yours is Sam's Gmail · sam@acme.example", "Notion: Sales wiki · acme", "Slack: each person's own"]);
  });

  it("orders team folders General first, then by name", () => {
    expect(folderOrder([{ name: "Studio" }, { name: "Coppervale" }, { name: "General", isGeneral: true }, { name: "Fernway" }]).map((team) => team.name)).toEqual(["General", "Coppervale", "Fernway", "Studio"]);
  });

  it("says a part of a whole as 7 / 2,575, and nothing until both are known", () => {
    expect(fraction(7, 2575)).toBe("7 / 2,575");
    expect(fraction(0, 4)).toBe("0 / 4");
    expect(fraction(null, 4)).toBeNull();
    expect(fraction(3, undefined)).toBeNull();
  });

  it("leaves disconnected accounts out of the strips, and keeps one that needs reconnecting", () => {
    expect([isConnected({ status: "connected" }), isConnected({ status: "needs_reconnect" }), isConnected({ status: "disconnected" }), isConnected({ status: "untested" })]).toEqual([true, true, false, true]);
    const studio = { teamId: "studio", name: "Studio", folder: null };
    const plugins = [
      plugin("old-hubspot", { provider: "hubspot", providerName: "HubSpot", name: "Acme Studio (demo) HubSpot", handle: "Acme Studio", status: "disconnected", usedBy: [studio] }),
      plugin("new-hubspot", { provider: "hubspot", providerName: "HubSpot", name: "Acme HubSpot", handle: "acme.example", status: "connected", usedBy: [studio] }),
      plugin("old-hootsuite", { provider: "hootsuite", providerName: "Hootsuite", name: "Acme Studio (demo) Hootsuite", status: "disconnected", usedBy: [studio] }),
      plugin("slack", { provider: "slack", providerName: "Slack", status: "needs_reconnect", usedBy: [studio] }),
    ];
    expect(sharedWithEveryone(plugins).map((item) => [item.provider, item.accounts])).toEqual([
      ["hubspot", ["Acme HubSpot · acme.example"]],
      ["slack", ["slack@acme.example"]],
    ]);
    expect(teamPluginRows("studio", undefined, plugins).map((row) => row.accountId)).toEqual(["new-hubspot", "slack"]);

    const account = (id: string, name: string, status: string) => ({ id, name, handle: id, status, folder: null, connectedBy: null });
    const team = {
      teamId: "studio",
      memberCount: 3,
      canManage: true,
      nudges: [],
      plugins: [
        { provider: "hubspot", providerName: "HubSpot", mode: "shared", available: true, yourStatus: null, accounts: [account("old-hubspot", "Acme Studio (demo) HubSpot", "disconnected"), account("new-hubspot", "Acme HubSpot", "connected")] },
        { provider: "hootsuite", providerName: "Hootsuite", mode: "shared", available: true, yourStatus: null, accounts: [account("old-hootsuite", "Acme Studio (demo) Hootsuite", "disconnected")] },
        { provider: "notion", providerName: "Notion", mode: "shared", available: true, yourStatus: null, accounts: [account("notion-1", "Acme wiki", "needs_reconnect")] },
      ],
    } as unknown as TeamPlugins;
    expect(teamPluginRows("studio", team, []).map((row) => [row.provider, row.accountId, row.accounts])).toEqual([
      ["hubspot", "new-hubspot", ["Acme HubSpot · new-hubspot"]],
      ["notion", "notion-1", ["Acme wiki · notion-1"]],
    ]);
  });
});
