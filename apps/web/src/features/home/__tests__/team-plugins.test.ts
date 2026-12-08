import { describe, expect, it } from "vitest";
import type { Plugin } from "@/features/plugins/types";
import { canUseLine, connectedLine, derivedTeamPlugins, modeLabel, NUDGE_SNOOZE_MS, nudgeShows, nudgeTitle, parseTeamPlugins, sharedAccountLine } from "../team-plugins";

const RESPONSE = {
  teamId: "t-sales",
  memberCount: 5,
  canManage: true,
  plugins: [
    {
      provider: "gmail",
      providerName: "Gmail",
      group: "email",
      mode: "each_person",
      available: true,
      yourStatus: { status: "not_connected", accountId: null, handle: null },
      connectedCount: 3,
      memberCount: 5,
      connectedMembers: [{ userId: "u-sam", name: "Sam Taylor" }],
      rules: { reads: "allowed", changes: { ability: "send", label: "sending", rule: "ask" }, readOnly: false },
      accounts: [],
      connectedBy: null,
    },
    {
      provider: "google-analytics",
      providerName: "Google Analytics",
      mode: "shared",
      accounts: [{ id: "acc-1", handle: "acme.example", status: "connected", folder: null, connectedBy: { userId: "u-dana", name: "Dana Brooks" } }],
      connectedBy: { userId: "u-dana", name: "Dana Brooks" },
    },
    { providerName: "No provider" },
  ],
  nudges: [{ provider: "gmail", providerName: "Gmail", teamId: "t-sales", teamName: "Sales" }],
};

describe("a teamspace's plugins", () => {
  it("read the contract's shape, and fields a server leaves out as absent", () => {
    const parsed = parseTeamPlugins(RESPONSE, "t-sales");
    expect(parsed.canManage).toBe(true);
    expect(parsed.derived).toBe(false);
    expect(parsed.plugins).toHaveLength(2);
    const [gmail, analytics] = parsed.plugins;
    expect(gmail!.mode).toBe("each_person");
    expect(gmail!.yourStatus).toEqual({ status: "not_connected", accountId: null, handle: null });
    expect(connectedLine(gmail!, null)).toBe("3 of 5 connected");
    expect(analytics!.mode).toBe("shared");
    expect(analytics!.available).toBe(true);
    expect(analytics!.connectedCount).toBeNull();
    expect(analytics!.rules).toBeNull();
    expect(sharedAccountLine(analytics!.accounts[0]!, "Sales")).toBe("acme.example · every Sales folder");
    expect(parsed.nudges).toEqual([{ provider: "gmail", providerName: "Gmail", teamId: "t-sales", teamName: "Sales" }]);
  });

  it("come from the plugin list on a server without the route: the team's shared accounts", () => {
    const plugin = (patch: Partial<Plugin>): Plugin => ({
      kind: "account",
      id: "p1",
      provider: "hubspot",
      providerName: "HubSpot",
      group: "more",
      name: "sales@acme.example",
      owner: { kind: "workspace" },
      usedBy: [{ teamId: "t-sales", name: "Sales", folder: "/Sales/Leads" }],
      status: "connected",
      statusMessage: null,
      rules: null,
      detail: null,
      via: "cloud",
      createdBy: { userId: "u-dana", name: "Dana Brooks" },
      createdAt: "2026-12-01T00:00:00.000Z",
      lastUsedAt: null,
      ...patch,
    });
    const derived = derivedTeamPlugins(
      [plugin({}), plugin({ id: "p2", provider: "gmail", providerName: "Gmail", usedBy: [{ teamId: "t-other", name: "Other", folder: null }] }), plugin({ id: "p3", owner: { kind: "person", userId: "u-sam", name: "Sam Taylor" } })],
      "t-sales",
    );
    expect(derived.derived).toBe(true);
    expect(derived.canManage).toBe(false);
    expect(derived.plugins.map((each) => each.providerName)).toEqual(["HubSpot"]);
    expect(sharedAccountLine(derived.plugins[0]!.accounts[0]!, "Sales")).toBe("sales@acme.example · Sales › Leads");
  });

  it("say what the teamspace's agents can use, and the chip and nudge words", () => {
    const parsed = parseTeamPlugins(RESPONSE, "t-sales");
    expect(canUseLine(parsed.plugins)).toBe("Can use Gmail and Google Analytics");
    expect(canUseLine([])).toBeNull();
    expect(modeLabel("each_person")).toBe("Each person");
    expect(modeLabel("shared")).toBe("Shared");
    expect(nudgeTitle({ providerName: "Gmail" }, "Sales")).toBe("Sales uses Gmail. Connect yours?");
  });

  it("hide a nudge for 7 days after Not now", () => {
    expect(nudgeShows(undefined, 1000)).toBe(true);
    expect(nudgeShows(0, NUDGE_SNOOZE_MS - 1)).toBe(false);
    expect(nudgeShows(0, NUDGE_SNOOZE_MS)).toBe(true);
  });
});
