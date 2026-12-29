import { describe, expect, it } from "vitest";
import type { AskedProvider, PluginCatalog, TeamPluginNudge } from "../../types";
import { CATALOG, PEOPLE, TEAM_IDS } from "../fixtures";
import { suggestions } from "../suggestions";

const nudge = (provider: string, providerName: string, over: Partial<TeamPluginNudge> = {}): TeamPluginNudge => ({ provider, providerName, teamId: TEAM_IDS.marketing, teamName: "Marketing", ...over });
const asked = (provider: string, providerName: string, runs: number): AskedProvider => ({ provider, providerName, group: "more", runs, lastAt: "2026-12-20T12:00:00.000Z", latest: null });
const shown = (over: Partial<Parameters<typeof suggestions>[0]>) => suggestions({ nudges: [], asked: [], catalog: CATALOG, role: "owner", viewerId: PEOPLE.alex.userId, ...over });
const change = (provider: string, over: Partial<PluginCatalog["entries"][number]>): PluginCatalog => ({ ...CATALOG, entries: CATALOG.entries.map((entry) => (entry.provider === provider ? { ...entry, ...over } : entry)) });

describe("what is worth connecting", () => {
  it("names what this person's team folders use first, as their own account, then what agents asked for", () => {
    const rows = shown({ nudges: [nudge("salesforce", "Salesforce")], asked: [asked("salesforce", "Salesforce", 2), asked("jira", "Jira", 4), asked("figma", "Figma", 1)] });
    expect(rows.map((row) => [row.title, row.own, row.act.label])).toEqual([
      ["Marketing uses Salesforce. Connect yours?", true, "Connect"],
      ["Your agents asked for Jira 4 times", false, "Connect"],
      ["An agent asked for Figma", false, "Connect"],
    ]);
  });

  it("asks to sign in again where somebody reminded this person", () => {
    const [row] = shown({ nudges: [nudge("slack", "Slack", { reminder: { by: PEOPLE.sam, at: "2026-12-20T12:00:00.000Z" } })] });
    expect([row?.title, row?.act.label]).toEqual(["Sign in to Slack again", "Sign in again"]);
  });

  it("leaves out what is connected, asked for already, or can't come in now", () => {
    expect(shown({ asked: [asked("slack", "Slack", 3), asked("gone", "Gone", 1)] })).toEqual([]);
    expect(shown({ asked: [asked("jira", "Jira", 3)], catalog: change("jira", { requested: { open: 1, teams: [], mine: true, by: [] } }) })).toEqual([]);
    expect(shown({ asked: [asked("jira", "Jira", 3)], catalog: change("jira", { available: false, reason: "in_review" }) })).toEqual([]);
    expect(shown({ nudges: [nudge("jira", "Jira")], catalog: change("jira", { allowed: false }) })).toEqual([]);
  });

  it("lets a member ask for what the workspace doesn't allow", () => {
    expect(shown({ role: "member", asked: [asked("jira", "Jira", 3)], catalog: change("jira", { allowed: false }) }).map((row) => row.act)).toEqual([{ kind: "ask", label: "Ask for it" }]);
  });
});
