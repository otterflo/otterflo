import { describe, expect, it } from "vitest";
// The registry the API builds the agents list from: what this catalog has to keep up with.
import { AGENTS } from "../../../../../../packages/agent-registry/index.js";
import {
  AGENT_LOGO_NAMES,
  agentDisplayName,
  agentLogo,
  canStartAgent,
  isAssistant,
  isBuiltInAgent,
  offeredAgents,
  unavailableText,
  type AgentEntry,
} from "..";

const entry = (overrides: Partial<AgentEntry> & Pick<AgentEntry, "id">): AgentEntry => ({
  name: overrides.id,
  kind: "coding",
  logo: overrides.id,
  builtIn: false,
  available: true,
  unavailableReason: null,
  enabled: true,
  personalSignIn: false,
  models: [],
  modelProviders: [],
  ...overrides,
});

describe("agent logos", () => {
  it("draws every logo the registry names", () => {
    const missing = AGENTS.filter((agent) => agent.logo !== null && !agentLogo(agent.logo)).map((agent) => agent.id);
    expect(missing).toEqual([]);
  });

  it("keeps agents whose names are close apart: Grok and Grok Build, Muse and Muse Code", () => {
    const logoOf = (id: string) => agentLogo(AGENTS.find((agent) => agent.id === id)?.logo);
    expect(logoOf("grok")?.src).not.toBe(logoOf("grok-build")?.src);
    expect(logoOf("muse")?.src).not.toBe(logoOf("muse-code")?.src);
  });

  it("has no logo for the built-in agent or for names it doesn't know", () => {
    expect(agentLogo(null)).toBeNull();
    expect(agentLogo("no-such-agent")).toBeNull();
    expect(agentLogo("constructor")).toBeNull();
    expect(AGENT_LOGO_NAMES).not.toContain("otterflo");
  });

  it("draws Kiro as a tile, since its tile is part of its logo", () => {
    expect(agentLogo("kiro")?.tile).toBe(true);
    expect(agentLogo("cursor")).toMatchObject({ tile: false });
  });
});

describe("offeredAgents", () => {
  it("leaves out agents the workspace turned off, in the list's order", () => {
    const list = [
      entry({ id: "otterflo", kind: "builtin", builtIn: true, logo: null }),
      entry({ id: "codex", enabled: false }),
      entry({ id: "claude-code" }),
      entry({ id: "chatgpt", kind: "mcp", available: false, enabled: false }),
      entry({ id: "claude", kind: "mcp", available: false }),
    ];
    expect(offeredAgents(list).map((agent) => agent.id)).toEqual(["otterflo", "claude-code", "claude"]);
  });

  it("always offers the built-in agent", () => {
    expect(offeredAgents([entry({ id: "otterflo", kind: "builtin", builtIn: true, enabled: false })])).toHaveLength(1);
    expect(offeredAgents(undefined)).toEqual([]);
  });
});

describe("canStartAgent", () => {
  it("starts agents this server runs and the workspace offers, never assistants", () => {
    expect(canStartAgent(entry({ id: "claude-code" }))).toBe(true);
    expect(canStartAgent(entry({ id: "codex", available: false, unavailableReason: "unverified" }))).toBe(false);
    expect(canStartAgent(entry({ id: "opencode", enabled: false }))).toBe(false);
    expect(canStartAgent(entry({ id: "claude", kind: "mcp", available: true }))).toBe(false);
    expect(canStartAgent(undefined)).toBe(false);
  });
});

describe("names and kinds", () => {
  it("calls the built-in agent Otterflo, and Otterflo agent in lists", () => {
    expect(agentDisplayName({ id: "otterflo", name: "Otterflo" })).toBe("Otterflo");
    expect(agentDisplayName({ id: "otterflo", name: "Otterflo" }, { list: true })).toBe("Otterflo agent");
    expect(agentDisplayName({ id: "gemini-cli", name: "Gemini CLI" }, { list: true })).toBe("Gemini CLI");
    expect(agentDisplayName({ id: "mystery-client", name: " " })).toBe("mystery-client");
    expect(agentDisplayName(null)).toBe("Agent");
  });

  it("knows the built-in agent by id, kind or flag, and assistants by kind", () => {
    expect(isBuiltInAgent({ id: "otterflo" })).toBe(true);
    expect(isBuiltInAgent({ kind: "builtin" })).toBe(true);
    expect(isBuiltInAgent({ id: "x", builtIn: true })).toBe(true);
    expect(isBuiltInAgent({ id: "claude-code", kind: "coding" })).toBe(false);
    expect(isAssistant({ kind: "mcp" })).toBe(true);
    expect(isAssistant({ kind: "coding" })).toBe(false);
  });
});

describe("unavailableText", () => {
  it("says why a coding agent can't start", () => {
    expect(unavailableText(entry({ id: "codex", name: "Codex", available: false, unavailableReason: "unverified" }))?.short).toBe("Soon");
    expect(unavailableText(entry({ id: "pi", name: "Pi", available: false, unavailableReason: "no_sandbox" }))).toMatchObject({
      short: "Not set up",
      full: expect.stringContaining("sandbox"),
    });
    expect(unavailableText(entry({ id: "pi", name: "Pi", available: false, unavailableReason: "not_installed" }))?.full).toContain("Pi's");
  });

  it("has nothing to say for agents that can start, or for assistants", () => {
    expect(unavailableText(entry({ id: "claude-code" }))).toBeNull();
    expect(unavailableText(entry({ id: "claude", kind: "mcp", available: false }))).toBeNull();
  });
});
