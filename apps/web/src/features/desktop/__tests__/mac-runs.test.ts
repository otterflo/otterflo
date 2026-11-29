import { describe, expect, it } from "vitest";
import { desktopMacRuns, readChange, type MacAgentStatus, type MacRuns } from "../bridge";
import {
  ADAPTER_MISSING,
  adapterOffer,
  adapterOffers,
  macAgents,
  macRunsDescription,
  macRunsProblem,
  macRunsWith,
  planSections,
  planWindowLabel,
  planWindows,
  planWindowText,
  resetsText,
  runsWithLines,
  WHEN_AWAY_OPTIONS,
  whenAwayLabel,
} from "../mac-runs";
import { desktopKeys, staleKeys } from "../queries";

const MAC_RUNS: MacRuns = {
  on: true,
  runnerId: "mac-1",
  name: "Alex’s Mac",
  whenAway: "ask",
  state: "online",
  message: null,
  claudeCode: { installed: true, version: "2.1.323", adapter: true, plan: "max", email: "alex@acme.example" },
  runs: 0,
};

const refusal = (code: string, message: string) => Object.assign(new Error(message), { code });

describe("Run my tasks on this Mac (D19)", () => {
  it("says what the card says", () => {
    expect(macRunsDescription("Alex’s Mac")).toBe("Tasks you start can run here with your own Claude Code. Pick “Alex’s Mac” when you start one.");
    expect(macRunsWith(MAC_RUNS)).toBe("Your Claude Code · Max plan");
    expect(macRunsWith({ claudeCode: { ...MAC_RUNS.claudeCode, plan: null } })).toBe("Your Claude Code");
  });

  it("offers the two answers to If this Mac sleeps", () => {
    expect(WHEN_AWAY_OPTIONS.map((option) => option.label)).toEqual(["Ask me to finish in the cloud", "Wait for this Mac"]);
    expect(whenAwayLabel("wait")).toBe("Wait for this Mac");
    expect(whenAwayLabel(null)).toBe("Ask me to finish in the cloud");
  });

  it("says in one line what stands in the way", () => {
    expect(macRunsProblem(MAC_RUNS, null)).toBeNull();
    expect(macRunsProblem(MAC_RUNS, refusal("adapter_not_found", "no adapter"))).toBe(ADAPTER_MISSING);
    expect(macRunsProblem(MAC_RUNS, refusal("claude_not_found", "no claude"))).toBe("Claude Code isn’t installed on this Mac.");
    expect(macRunsProblem(MAC_RUNS, refusal("not_a_drive", "off"))).toBe("Turn this workspace on as a drive or a folder first.");
    expect(macRunsProblem(MAC_RUNS, refusal("network", "Can't reach Otterflo."))).toBe("Can't reach Otterflo.");
    expect(macRunsProblem({ state: "error", message: "Otterflo turned this token down." }, null)).toBe("Otterflo turned this token down.");
    expect(macRunsProblem({ state: "offline", message: null }, null)).toBeNull();
  });

  it("offers Install while Claude Code is here and its adapter isn't, and says how it went", () => {
    const install = { state: "idle" as const, message: null, version: "0.109.1", update: false };
    const missing = { claudeCode: { ...MAC_RUNS.claudeCode, adapter: false, install } };
    expect(adapterOffer(missing)).toEqual({
      agent: "claude-code",
      title: "Claude Code’s ACP adapter isn’t installed",
      detail: "Runs here go through it. Otterflo installs version 0.109.1 from npm; your own Claude Code does the work.",
      action: "Install",
      installing: false,
      problem: null,
    });
    const busy = adapterOffer({ claudeCode: { ...missing.claudeCode, install: { ...install, state: "installing" } } });
    expect([busy?.installing, busy?.detail]).toEqual([true, "Installing version 0.109.1 from npm…"]);
    const failed = adapterOffer({
      claudeCode: { ...missing.claudeCode, install: { ...install, state: "failed", message: "Installing Claude Code's ACP adapter needs Node.js 22 or later, with npm. Install Node.js, then try again." } },
    });
    expect([failed?.action, failed?.problem]).toEqual(["Try again", "Installing Claude Code's ACP adapter needs Node.js 22 or later, with npm. Install Node.js, then try again."]);
    expect(adapterOffer({ claudeCode: { ...missing.claudeCode, install: { ...install, update: true } } })?.action).toBe("Update");
    // Found, no Claude Code at all, or an app that can't install: nothing offered.
    expect(adapterOffer({ claudeCode: { ...MAC_RUNS.claudeCode, install } })).toBeNull();
    expect(adapterOffer({ claudeCode: { ...missing.claudeCode, installed: false } })).toBeNull();
    expect(adapterOffer(MAC_RUNS)).toBeNull();
    // Turning on without the adapter: Install says it, so the alert line doesn't, unless the app can't install.
    expect(macRunsProblem({ ...MAC_RUNS, ...missing }, refusal("adapter_not_found", "no adapter"))).toBeNull();
    expect(macRunsProblem(MAC_RUNS, refusal("adapter_not_found", "no adapter"))).toBe(ADAPTER_MISSING);
  });

  it("shows the plan's windows as the adapter reported them, until each resets", () => {
    const zone = "America/Los_Angeles";
    const now = new Date("2026-11-28T18:00:00Z"); // 10:00 AM there
    expect(resetsText("2026-11-28T23:40:00Z", now, zone)).toBe("resets 3:40 PM");
    expect(resetsText("2026-11-29T17:00:00Z", now, zone)).toBe("resets tomorrow 9:00 AM");
    expect(resetsText("2026-11-30T17:05:00Z", now, zone)).toBe("resets Mon 9:05 AM");
    expect(resetsText("2026-12-12T02:30:00Z", now, zone)).toBe("resets Dec 11");
    expect(planWindowText({ window: "five_hour", percent: 62, status: "allowed", resetsAt: "2026-11-28T23:40:00Z" }, now, zone)).toBe("Session 62% · resets 3:40 PM");
    expect(planWindowText({ window: "seven_day_opus", percent: null, status: null, resetsAt: "2026-11-30T17:05:00Z" }, now, zone)).toBe("Weekly · Opus · resets Mon 9:05 AM");
    const limits = [
      { window: "five_hour" as const, percent: 62, status: "allowed" as const, resetsAt: "2026-11-28T23:40:00Z" },
      { window: "seven_day" as const, percent: 31, status: "allowed" as const, resetsAt: "2026-11-28T17:00:00Z" },
    ];
    expect(planWindows({ claudeCode: { ...MAC_RUNS.claudeCode, limits } }, now).map((window) => window.window)).toEqual(["five_hour"]);
    expect(planWindows(MAC_RUNS, now)).toEqual([]);
  });

  describe("with Claude Code and Codex", () => {
    const install = (version: string, extra: Partial<MacAgentStatus["install"]> = {}) => ({ state: "idle" as const, message: null, version, update: false, ...extra });
    const claude: MacAgentStatus = {
      id: "claude-code",
      name: "Claude Code",
      installed: true,
      version: "2.1.323",
      adapter: true,
      ready: true,
      plan: "max",
      email: "alex@acme.example",
      method: "claude.ai",
      note: null,
      limits: [],
      install: install("0.109.1"),
    };
    const codex: MacAgentStatus = {
      id: "codex",
      name: "Codex",
      installed: true,
      version: "0.171.0",
      adapter: true,
      ready: true,
      plan: "Plus",
      email: "alex@acme.example",
      method: "chatgpt",
      note: null,
      limits: [],
      install: install("2.9.0"),
    };
    const both = { ...MAC_RUNS, agents: [claude, codex] };

    it("names the agents found here, one Runs with line each", () => {
      expect(macRunsDescription("Alex’s MacBook Pro", both)).toBe(
        "Tasks you start can run here with your own Claude Code or Codex. Pick “Alex’s MacBook Pro” when you start one.",
      );
      expect(macRunsDescription("Alex’s Mac", { ...MAC_RUNS, agents: [{ ...claude, installed: false }, codex] })).toBe(
        "Tasks you start can run here with your own Codex. Pick “Alex’s Mac” when you start one.",
      );
      // Nothing found yet: what the card is for.
      expect(macRunsDescription("Alex’s Mac", { ...MAC_RUNS, agents: [{ ...claude, installed: false }, { ...codex, installed: false }] })).toContain("Claude Code or Codex");
      expect(runsWithLines(both)).toEqual([
        { id: "claude-code", name: "Claude Code", text: "Your Claude Code · Max plan", note: null },
        { id: "codex", name: "Codex", text: "Your Codex · Plus plan", note: null },
      ]);
      // The person's own key, and a Codex older than its adapter expects.
      const note = "Codex 0.153.4 is older than 0.171.0, which its adapter is built for. Update Codex if runs fail.";
      expect(runsWithLines({ agents: [{ ...codex, plan: null, method: "apiKey", note }] })).toEqual([{ id: "codex", name: "Codex", text: "Your Codex · OpenAI API key", note }]);
      // Only agents ready here.
      expect(runsWithLines({ agents: [claude, { ...codex, adapter: false, ready: false }] }).map((line) => line.id)).toEqual(["claude-code"]);
    });

    it("offers Install per agent, each in its own words", () => {
      const offers = adapterOffers({ agents: [claude, { ...codex, adapter: false, ready: false }] });
      expect(offers).toEqual([
        {
          agent: "codex",
          title: "Codex’s ACP adapter isn’t installed",
          detail: "Runs here go through it. Otterflo installs version 2.9.0 from npm; your own Codex does the work.",
          action: "Install",
          installing: false,
          problem: null,
        },
      ]);
      const failed = adapterOffers({
        agents: [{ ...claude, adapter: false, ready: false, install: install("0.109.1", { update: true }) }, { ...codex, adapter: false, ready: false, install: install("2.9.0", { state: "failed", message: "npm ci failed" }) }],
      });
      expect(failed.map((offer) => [offer.agent, offer.action, offer.problem])).toEqual([
        ["claude-code", "Update", null],
        ["codex", "Try again", "npm ci failed"],
      ]);
      // Turning on with neither agent here, or only one without its adapter (its row says it).
      expect(macRunsProblem({ ...MAC_RUNS, agents: [] }, refusal("agent_not_found", "none"))).toBe("Neither Claude Code nor Codex is installed on this Mac.");
      expect(macRunsProblem({ ...MAC_RUNS, agents: [claude, { ...codex, adapter: false }] }, refusal("adapter_not_found", "none"))).toBeNull();
    });

    it("shows each agent's plan, Codex's from what it reported", () => {
      const now = new Date("2026-11-28T18:00:00Z");
      const windows = [
        { window: "five_hour" as const, percent: 100, status: "rejected" as const, resetsAt: "2026-11-28T23:40:00Z" },
        { window: "seven_day" as const, percent: 31, status: "allowed" as const, resetsAt: "2026-12-01T17:00:00Z" },
      ];
      const sections = planSections({ agents: [claude, { ...codex, limits: windows }] }, now);
      expect(sections.map((section) => [section.title, section.windows.length])).toEqual([["Your ChatGPT plan", 2]]);
      expect(planSections({ agents: [{ ...claude, limits: windows }, { ...codex, limits: windows }] }, now).map((section) => section.title)).toEqual([
        "Your Claude plan",
        "Your ChatGPT plan",
      ]);
      expect([planWindowLabel("monthly"), planWindowLabel("3_hour"), planWindowLabel("seven_day_overage_included")]).toEqual(["Monthly", "Session", null]);
      expect(planWindowText({ window: "monthly", percent: 12, status: "allowed", resetsAt: "2026-12-20T17:00:00Z" }, now, "America/Los_Angeles")).toBe("Monthly 12% · resets Dec 20");
    });

    it("reads an older app's claudeCode as Claude Code's entry", () => {
      const older = macAgents(MAC_RUNS);
      expect(older.map((agent) => [agent.id, agent.ready, agent.plan])).toEqual([["claude-code", true, "max"]]);
      expect(runsWithLines(MAC_RUNS).map((line) => line.text)).toEqual(["Your Claude Code · Max plan"]);
      expect(macRunsDescription("Alex’s Mac", MAC_RUNS)).toBe("Tasks you start can run here with your own Claude Code. Pick “Alex’s Mac” when you start one.");
    });
  });

  it("reads the bridge's mac-runs change, and reads the card again on it", () => {
    expect(readChange({ what: "mac-runs" })).toEqual({ what: "mac-runs" });
    expect(staleKeys({ what: "mac-runs" })).toEqual([desktopKeys.macRunsAll]);
    expect(staleKeys({ what: "drives" })).toContainEqual(desktopKeys.macRunsAll);
  });

  it("finds the methods only in an app that has them", () => {
    const methods = Object.fromEntries(
      ["accounts", "activeAccount", "switchAccount", "addAccount", "signOut", "authHeader", "drives", "setDrive", "keepOnThisMac", "revealInFinder", "claudeCode", "connect", "disconnect", "openIn", "syncStatus", "pauseSync"].map(
        (name) => [name, () => Promise.resolve(null)],
      ),
    );
    const older = methods as never;
    expect(desktopMacRuns(older)).toBeNull();
    const newer = { ...methods, macRuns: () => Promise.resolve(MAC_RUNS), setMacRuns: () => Promise.resolve(MAC_RUNS), setWhenAway: () => Promise.resolve(MAC_RUNS) } as never;
    expect(desktopMacRuns(newer)).toBe(newer);
    expect(desktopMacRuns(null)).toBeNull();
  });
});
