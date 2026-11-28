import { describe, expect, it } from "vitest";
import { desktopMacRuns, readChange, type MacRuns } from "../bridge";
import { ADAPTER_MISSING, macRunsDescription, macRunsProblem, macRunsWith, WHEN_AWAY_OPTIONS, whenAwayLabel } from "../mac-runs";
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
