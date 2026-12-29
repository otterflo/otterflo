import { describe, expect, it } from "vitest";
import {
  agentFoundLine,
  agentLogoName,
  agentRows,
  agentsDescription,
  agentsStale,
  agentStateLine,
  agentSwitchProblem,
  agentUse,
  baseName,
  cantSyncLine,
  cantSyncOf,
  desktopAgents,
  isKeptAside,
  lastUsedAgo,
  movedFilePath,
  pointerFileHint,
  readOnlyOf,
  sharedWith,
  untoldKeptAside,
  type AgentsView,
  type DesktopAgent,
} from "../agents-model";
import type { OtterfloDesktop } from "../bridge";

const agent = (over: Partial<DesktopAgent>): DesktopAgent => ({
  id: "claude-code",
  name: "Claude Code",
  file: ".mcp.json",
  found: true,
  version: "2.1.331",
  installUrl: "https://code.claude.com/docs/en/setup",
  on: false,
  state: "off",
  message: null,
  firstSteps: null,
  server: "otterflo",
  ...over,
});

const AGENTS: DesktopAgent[] = [
  agent({}),
  agent({ id: "github-copilot", name: "VS Code with Copilot", found: true, version: null }),
  agent({ id: "grok-build", name: "Grok Build", found: false, version: null }),
  agent({ id: "codex", name: "Codex", file: ".codex/config.toml", on: true, state: "waiting", firstSteps: "Start codex in ~/Code/acme and trust the folder" }),
  agent({ id: "kiro", name: "Kiro", file: ".kiro/settings/mcp.json", found: false, version: null }),
];

const refusal = (code: string, message: string) => Object.assign(new Error(message), { code });

describe("the Agents card", () => {
  it("is there only in an app with every agents method", () => {
    const base = {} as OtterfloDesktop;
    expect(desktopAgents(null)).toBeNull();
    expect(desktopAgents(base)).toBeNull();
    const methods = { agents: async () => ({}), setAgentConnected: async () => ({}), addMovedToInstructions: async () => ({}) };
    expect(desktopAgents({ ...base, ...methods } as unknown as OtterfloDesktop)).toBeNull();
    expect(desktopAgents({ ...base, ...methods, dismissMovedFile: async () => ({}) } as unknown as OtterfloDesktop)).not.toBeNull();
  });

  it("reads again when agents, drives, sync or Claude Code change", () => {
    expect(agentsStale({ what: "agents" })).toBe(true);
    expect(agentsStale({ what: "drives" })).toBe(true);
    expect(agentsStale({ what: "sync" })).toBe(true);
    expect(agentsStale({ what: "claude-code" })).toBe(true);
    expect(agentsStale({ what: "mac-runs" })).toBe(false);
    expect(agentsStale(null)).toBe(false);
  });

  it("words each state as the contract does", () => {
    expect(agentStateLine(agent({}))).toEqual({ text: "Not connected", tone: "off" });
    expect(agentStateLine(agent({ on: true, state: "waiting" }))).toEqual({ text: "Connected · not used yet", tone: "waiting" });
    const now = new Date("2026-12-03T10:00:00Z");
    expect(agentStateLine(agent({ on: true, state: "signedIn", lastUsedAt: "2026-12-03T09:58:00Z" }), now)).toEqual({ text: "Connected · last used 2 minutes ago", tone: "ok" });
    // An app from before the helper says only that it is connected.
    expect(agentStateLine(agent({ on: true, state: "signedIn" }), now)).toEqual({ text: "Connected", tone: "ok" });
    expect(agentStateLine(agent({ state: "failed", message: "The file couldn't be written: disk full" })).text).toBe("The file couldn't be written: disk full");
    expect(agentStateLine(agent({ state: "failed" })).tone).toBe("failed");
    // The part after "Connected", for a row that shows the state as a tag.
    expect(agentUse(agent({ on: true, state: "waiting" }), now)).toBe("not used yet");
    expect(agentUse(agent({ on: true, state: "signedIn", lastUsedAt: "2026-12-03T09:58:00Z" }), now)).toBe("last used 2 minutes ago");
    expect(agentUse(agent({ on: true, state: "signedIn" }), now)).toBeNull();
    expect(agentUse(agent({ lastUsedAt: "2026-12-03T09:58:00Z" }), now)).toBeNull();
  });

  it("says when an agent last used its entry", () => {
    const now = new Date("2026-12-03T10:00:00Z");
    expect(lastUsedAgo(null, now)).toBeNull();
    expect(lastUsedAgo("not a time", now)).toBeNull();
    expect(lastUsedAgo("2026-12-03T09:59:30Z", now)).toBe("just now");
    expect(lastUsedAgo("2026-12-03T09:59:00Z", now)).toBe("1 minute ago");
    expect(lastUsedAgo("2026-12-03T07:00:00Z", now)).toBe("3 hours ago");
    expect(lastUsedAgo("2026-11-28T10:00:00Z", now)).toBe("5 days ago");
  });

  it("says whether each agent is on this Mac", () => {
    expect(agentFoundLine(agent({}))).toBe("Found · 2.1.331");
    expect(agentFoundLine(agent({ version: null }))).toBe("Found on this computer");
    expect(agentFoundLine(agent({ found: false }))).toBe("Not found on this computer");
    expect(agentLogoName("grok-build")).toBe("grok");
    expect(agentLogoName("codex")).toBe("codex");
  });

  it("shows the agents on this Mac or switched on, and keeps the rest behind More", () => {
    const rows = agentRows(AGENTS);
    expect(rows.shown.map((row) => row.id)).toEqual(["claude-code", "github-copilot", "codex"]);
    expect(rows.more.map((row) => row.id)).toEqual(["grok-build", "kiro"]);
    expect(agentRows([agent({ found: false, state: "failed" })]).shown).toHaveLength(1);
  });

  it("says who else reads a pointer file", () => {
    expect(sharedWith(AGENTS[0]!, AGENTS)).toBe("VS Code with Copilot and Grok Build");
    expect(sharedWith(AGENTS[3]!, AGENTS)).toBeNull();
    expect(pointerFileHint(AGENTS[1]!, AGENTS)).toBe(
      "Otterflo writes .mcp.json for VS Code with Copilot, read only. Claude Code and Grok Build read it too, so it stays while one of them is on.",
    );
    expect(pointerFileHint(AGENTS[3]!, AGENTS)).toBe("Otterflo writes .codex/config.toml for Codex, read only.");
    const two = [agent({}), agent({ id: "github-copilot", name: "VS Code with Copilot" })];
    expect(pointerFileHint(two[0]!, two)).toContain("VS Code with Copilot reads it too");
  });

  it("describes where the agents work", () => {
    const view = { target: "folder" } as AgentsView;
    expect(agentsDescription(view, "~/Code/acme")).toContain("work in ~/Code/acme");
    expect(agentsDescription(view, "~/Code/acme")).not.toContain("sign in");
    expect(agentsDescription({ target: "drive" } as AgentsView, "~/Otterflo/Acme")).toContain("work in this drive");
  });

  it("finds a moved file and words a refused switch", () => {
    expect(movedFilePath("/Users/alex/Code/acme/", ".otterflo/your-files/AGENTS.md")).toBe("/Users/alex/Code/acme/.otterflo/your-files/AGENTS.md");
    expect(movedFilePath(null, ".otterflo/your-files/AGENTS.md")).toBeNull();
    expect(agentSwitchProblem(refusal("not_a_drive", "x"), AGENTS[0])).toBe("Turn this workspace on as a drive or a folder first.");
    expect(agentSwitchProblem(refusal("network", "x"), AGENTS[3])).toContain("so Codex isn’t connected yet");
    expect(agentSwitchProblem(new Error("The client couldn't be made."), AGENTS[0])).toBe("The client couldn't be made.");
    expect(agentSwitchProblem("nope", undefined)).toBe("Something went wrong. Try again.");
  });
});

describe("D18b's read-only rows", () => {
  const kept = {
    path: "/Finance/budget (changed on Alex’s Mac).xlsx",
    message: "Finance is read only for you, so your change to budget.xlsx stayed on this Mac as budget (changed on Alex’s Mac).xlsx.",
  };
  const fresh = { path: "/Finance/q3.md", message: "Finance is read only for you" };

  it("reads the new fields, which older apps leave out", () => {
    expect(readOnlyOf({ readOnly: true })).toBe(true);
    expect(readOnlyOf({})).toBe(false);
    expect(cantSyncOf({ cantSync: [fresh, { path: 3 }] })).toEqual([fresh]);
    expect(cantSyncOf({})).toEqual([]);
  });

  it("tells each kept file once", () => {
    expect(isKeptAside(kept)).toBe(true);
    expect(isKeptAside(fresh)).toBe(false);
    expect(untoldKeptAside([kept, fresh], new Set())).toEqual([kept]);
    expect(untoldKeptAside([kept, fresh], new Set([kept.path]))).toEqual([]);
    expect(baseName(kept.path)).toBe("budget (changed on Alex’s Mac).xlsx");
    expect(cantSyncLine(kept)).toBe("Your change to budget.xlsx, kept here: Finance is read only for you");
    expect(cantSyncLine(fresh)).toBe("Can’t sync: Finance is read only for you");
  });
});
