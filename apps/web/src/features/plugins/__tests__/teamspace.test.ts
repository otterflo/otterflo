import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPluginsApi } from "../api";
import { isSnoozed, NUDGE_SNOOZE_MS, snoozeNudge } from "../nudges";
import { connectedLine, MODE_LABEL, nudgeWords, placeLine, teamPluginRow } from "../teamspace";
import type { TeamPlugin } from "../types";

const DANA = { userId: "u-dana", name: "Dana Brooks" };
const SAM = { userId: "u-sam", name: "Sam Taylor" };
const GMAIL: TeamPlugin = {
  provider: "gmail", providerName: "Gmail", group: "email", mode: "each_person", available: true,
  yourStatus: { status: "not_connected", accountId: null, handle: null }, connectedCount: 2, memberCount: 5, connectedMembers: [SAM, DANA],
  rules: { reads: "allowed", changes: { ability: "send", label: "sending", rule: "ask" }, readOnly: false },
  accounts: [], connectedBy: null, setBy: null, setAt: null,
};
const mail = (status: string, folder: string | null = null) => ({ id: "a-1", name: "Sales mail", handle: "sales@acme.example", status, folder, connectedBy: DANA });
const SHARED: TeamPlugin = { ...GMAIL, mode: "shared", yourStatus: null, connectedCount: null, connectedMembers: [], accounts: [mail("connected")], connectedBy: DANA };

describe("a team folder's plugins", () => {
  it("says how the reader stands with an app that everyone signs in to, and what is left to do", () => {
    expect(teamPluginRow(GMAIL, "Sales", "u-alex", false)).toEqual({ title: "Gmail", note: ["2 of 5 connected"], act: "connect", broken: false, account: null });
    const mine = { ...GMAIL, yourStatus: { status: "connected" as const, accountId: "a-9", handle: "alex@acme.example" } };
    expect(teamPluginRow(mine, "Sales", "u-alex", false)).toMatchObject({ note: ["You use alex@acme.example", "2 of 5 connected"], act: null, account: { id: "a-9" } });
    const again = { ...GMAIL, yourStatus: { status: "needs_reconnect" as const, accountId: "a-9", handle: "alex@acme.example" } };
    expect(teamPluginRow(again, "Sales", "u-alex", false)).toMatchObject({ act: "again", broken: true });
    expect(teamPluginRow(GMAIL, "Sales", "u-sam", false, true).note).toEqual(["2 of 5 connected: you and Dana Brooks", "Reads: Always allow", "Sending: Ask first"]);
  });

  it("names a shared account, says when it needs a new sign-in, and lets only owners and admins connect one", () => {
    expect(teamPluginRow(SHARED, "Sales", "u-alex", false)).toEqual({ title: "Sales mail", note: ["Gmail", "sales@acme.example", "Connected by Dana Brooks"], act: null, broken: false, account: { id: "a-1", handle: "sales@acme.example" } });
    expect(teamPluginRow({ ...SHARED, accounts: [mail("needs_reconnect", "/Sales/Leads")] }, "Sales", "u-alex", false)).toMatchObject({ broken: true, note: ["Gmail", "sales@acme.example", "Only in Leads", "Connected by Dana Brooks"] });
    expect(teamPluginRow({ ...SHARED, accounts: [] }, "Sales", "u-alex", true)).toMatchObject({ note: ["No account yet"], act: "connect" });
    expect(teamPluginRow({ ...SHARED, accounts: [] }, "Sales", "u-alex", false).act).toBeNull();
    expect(teamPluginRow({ ...SHARED, available: false }, "Sales", "u-alex", true)).toMatchObject({ note: ["Not available on this server now"], act: null });
  });

  it("says its words", () => {
    expect(MODE_LABEL).toEqual({ each_person: "Each person’s own", shared: "Shared" });
    expect(placeLine("Sales", null)).toBe("every Sales folder");
    expect(placeLine("Sales", "/Sales/Leads")).toBe("Leads");
    expect(placeLine("Sales", "/Sales/projects/Q1")).toBe("projects › Q1");
    expect(connectedLine({ connectedCount: 4, memberCount: 5 })).toBe("4 of 5 connected");
    expect(connectedLine({ connectedCount: null, memberCount: 5 })).toBe("0 of 5 connected");
    expect(nudgeWords({ teamName: "Sales", providerName: "Gmail" })).toEqual({
      title: "Sales uses Gmail. Connect yours?",
      body: "Each person uses their own here, so agents can work as you. Only you see what they read.",
    });
    expect(nudgeWords({ teamName: "Engineering", providerName: "Google Drive", reminder: { by: { userId: "u-dana", name: "Dana Brooks" }, at: "2026-12-18T09:00:00Z" } })).toEqual({
      title: "Sign in to Google Drive again",
      body: "Dana Brooks asked you to. Your account here needs it, so agents in Engineering can keep working as you.",
    });
  });

  it("calls the team's routes and the home's nudges", async () => {
    const calls: Array<{ method: string; path: string; body?: unknown }> = [];
    const api = createPluginsApi(async <T>(method: string, path: string, body?: unknown) => {
      calls.push(body === undefined ? { method, path } : { method, path, body });
      return { nudges: [] } as T;
    });
    await api.teamPlugins("ws-1", "team 1");
    await api.setTeamPlugin("ws-1", "t1", "gmail", "each_person");
    await api.removeTeamPlugin("ws-1", "t1", "gmail");
    expect(await api.nudges("ws-1")).toEqual([]);
    expect(calls).toEqual([
      { method: "GET", path: "/v1/workspaces/ws-1/teams/team%201/plugins" },
      { method: "PUT", path: "/v1/workspaces/ws-1/teams/t1/plugins/gmail", body: { mode: "each_person" } },
      { method: "DELETE", path: "/v1/workspaces/ws-1/teams/t1/plugins/gmail" },
      { method: "GET", path: "/v1/workspaces/ws-1/plugins/nudges" },
    ]);
  });
});

describe("Not now on a nudge", () => {
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("hides it for 7 days on this device, per workspace, team and provider", () => {
    const nudge = { teamId: "t1", provider: "gmail" };
    const now = Date.UTC(2026, 11, 8);
    expect(isSnoozed("ws-1", nudge, now)).toBe(false);
    snoozeNudge("ws-1", nudge, now);
    expect(isSnoozed("ws-1", nudge, now + 1000)).toBe(true);
    expect(isSnoozed("ws-1", { teamId: "t2", provider: "gmail" }, now)).toBe(false);
    expect(isSnoozed("ws-2", nudge, now)).toBe(false);
    expect(isSnoozed("ws-1", nudge, now + NUDGE_SNOOZE_MS + 1)).toBe(false);
  });
});
