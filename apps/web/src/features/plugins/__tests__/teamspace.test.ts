import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPluginsApi } from "../api";
import { isSnoozed, NUDGE_SNOOZE_MS, snoozeNudge } from "../nudges";
import { canUseLine, connectedLine, MODE_LABEL, nudgeWords, placeLine } from "../teamspace";
import { validatePluginsHomeSearch } from "../activity";

describe("a teamspace's Plugins (contracts/plugins.md, \"Teamspace plugins\")", () => {
  it("says the board's words", () => {
    expect(MODE_LABEL).toEqual({ each_person: "Each person", shared: "Shared" });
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

  it("says what the teamspace's agents can use, under its ask box", () => {
    const plugin = (providerName: string, available = true) => ({ providerName, available });
    expect(canUseLine([plugin("HubSpot"), plugin("Gmail"), plugin("Google Analytics")])).toBe("Can use HubSpot, Gmail and Google Analytics");
    expect(canUseLine([plugin("Gmail"), plugin("Google Analytics")])).toBe("Can use Gmail and Google Analytics");
    expect(canUseLine([plugin("Gmail"), plugin("Slack", false)])).toBe("Can use Gmail");
    expect(canUseLine([plugin("A"), plugin("B"), plugin("C"), plugin("D"), plugin("E")])).toBe("Can use A, B, C and 2 more");
    expect(canUseLine([])).toBeNull();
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

  it("takes ?owner=me only as written", () => {
    expect(validatePluginsHomeSearch({ connect: "gmail", owner: "me" })).toEqual({ connect: "gmail", owner: "me" });
    expect(validatePluginsHomeSearch({ connect: "gmail", owner: "workspace" })).toEqual({ connect: "gmail" });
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
