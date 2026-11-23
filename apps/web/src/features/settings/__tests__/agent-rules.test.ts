import { describe, expect, it } from "vitest";
import {
  alwaysAllowedBy,
  budgetLabel,
  budgetOptions,
  modelName,
  modelOptions,
  parseModelList,
  providerErrorField,
  providerKeyState,
  providerLine,
  registryAgentRows,
  taskAgentRows,
  workspaceRule,
} from "../agent-rules";
import type { AgentEntry } from "@/lib/agents";
import type { ModelProvider, ToolInfo, ToolRule } from "../api";

function agent(partial: Partial<AgentEntry> & Pick<AgentEntry, "id" | "name" | "kind">): AgentEntry {
  return {
    logo: partial.id,
    builtIn: false,
    available: true,
    unavailableReason: null,
    enabled: true,
    personalSignIn: false,
    models: [],
    modelProviders: [],
    ...partial,
  };
}

function provider(partial: Partial<ModelProvider> & Pick<ModelProvider, "provider">): ModelProvider {
  return {
    id: `p-${partial.provider}`,
    label: partial.provider === "anthropic" ? "Anthropic" : "OpenAI",
    baseUrl: null,
    models: [],
    isDefault: false,
    hasKey: true,
    createdAt: "2026-11-20T09:00:00.000Z",
    ...partial,
  };
}

const rule = (tool: string, value: ToolRule["rule"], personal = false): ToolRule => ({
  tool,
  rule: value,
  personal,
  updatedAt: "2026-11-20T09:00:00.000Z",
});

describe("models", () => {
  it("names models as the board does", () => {
    expect(modelName("claude-opus-5-5")).toBe("Claude Opus 5.5");
    expect(modelName("claude-haiku-5-5")).toBe("Claude Haiku 5.5");
    expect(modelName("gpt-6.2-sol")).toBe("GPT-6.2 Sol");
    expect(modelName("gpt-6")).toBe("GPT-6");
    expect(modelName("gemini-4-carbon")).toBe("Gemini 4 Carbon");
    expect(modelName("mistral-large-4")).toBe("Mistral Large 4");
    expect(modelName("llama3.3:70b")).toBe("llama3.3:70b");
  });

  it("offers every provider's models once, and keeps the current choice", () => {
    const options = modelOptions(
      [
        provider({ provider: "anthropic", models: ["claude-sonnet-5-5", "claude-opus-5-5"] }),
        provider({ provider: "anthropic", id: "p-2", models: ["claude-opus-5-5"] }),
      ],
      [{ provider: "openai", id: "gpt-6.2-sol" }, null],
    );
    expect(options.map((option) => option.key)).toEqual([
      "anthropic:claude-sonnet-5-5",
      "anthropic:claude-opus-5-5",
      "openai:gpt-6.2-sol",
    ]);
    expect(options[1]?.label).toBe("Claude Opus 5.5");
    const local = modelOptions([provider({ provider: "openai-compatible", models: ["mistral-nemo"] })]);
    expect(local[0]?.label).toBe("mistral-nemo");
  });

  it("describes each provider's line and key", () => {
    expect(providerLine(provider({ provider: "anthropic", label: "Company key", addedBy: { userId: "u", name: "Priya Shah" } }))).toBe(
      "Company key · added by Priya Shah",
    );
    expect(providerLine(provider({ provider: "openai", addedBy: { userId: "u", name: "Dana Ortiz" } }))).toBe("Added by Dana Ortiz");
    expect(providerLine(provider({ provider: "openai" }))).toBeNull();
    const local = provider({
      provider: "openai-compatible",
      label: "Local models",
      baseUrl: "http://ollama.internal:11434/v1",
      models: ["a", "b", "c"],
      hasKey: false,
    });
    expect(providerLine(local)).toBe("http://ollama.internal:11434/v1");
    expect(providerKeyState(local)).toEqual({ locked: false, text: "3 models · no key" });
    expect(providerKeyState(provider({ provider: "anthropic" }))).toEqual({ locked: true, text: "Key saved" });
  });

  it("puts the API's refusals under the right field", () => {
    expect(
      providerErrorField("10.0.0.5 is on a private network. This server doesn't allow model endpoints on private networks."),
    ).toBe("baseUrl");
    expect(providerErrorField("The address of ollama.internal could not be found.")).toBe("baseUrl");
    expect(providerErrorField("baseUrl is required for openai-compatible.")).toBe("baseUrl");
    expect(providerErrorField("apiKey is required for anthropic.")).toBe("apiKey");
    expect(providerErrorField("each model must be a model id such as llama3.3:70b")).toBe("models");
    expect(providerErrorField("Only owners and admins can add model providers.")).toBe("form");
  });

  it("reads a typed list of model ids", () => {
    expect(parseModelList(" llama3.3:70b, qwen3:32b  qwen3:32b,,")).toEqual(["llama3.3:70b", "qwen3:32b"]);
  });

  it("labels budgets, keeping the workspace's own among the presets", () => {
    expect(budgetLabel({ maxCostCents: 500, maxMinutes: 30 })).toBe("Up to $5 · 30 min");
    expect(budgetLabel({ maxCostCents: 250, maxMinutes: 90 })).toBe("Up to $2.50 · 1 h 30 min");
    expect(budgetLabel({ maxCostCents: 2500, maxMinutes: 120 })).toBe("Up to $25 · 2 h");
    const options = budgetOptions({ maxCostCents: 250, maxMinutes: 90 });
    expect(options.some((budget) => budget.maxCostCents === 250)).toBe(true);
    expect(budgetOptions({ maxCostCents: 500, maxMinutes: 30 }).filter((budget) => budget.maxCostCents === 500)).toHaveLength(1);
  });
});

describe("tool rules", () => {
  const tools: ToolInfo[] = [
    { tool: "read_file", title: "Read a file", source: "otterflo", readOnly: true },
    { tool: "write_file", title: "Write a file", source: "otterflo", readOnly: false },
    { tool: "read", title: "Read files", source: "sandbox", readOnly: true },
    { tool: "grep", title: "Search in files", source: "sandbox", readOnly: true, follows: "read" },
  ];
  const [readFile, writeFile, read, grep] = tools as [ToolInfo, ToolInfo, ToolInfo, ToolInfo];

  it("falls back to the defaults: read-only tools run, others ask", () => {
    expect(workspaceRule(readFile, [], tools)).toEqual({ rule: "allowed", own: false });
    expect(workspaceRule(writeFile, [], tools)).toEqual({ rule: "ask", own: false });
  });

  it("uses a tool's own rule, then the one it follows, then *", () => {
    expect(workspaceRule(writeFile, [rule("write_file", "off")], tools)).toEqual({ rule: "off", own: true });
    expect(workspaceRule(grep, [rule("read", "ask")], tools)).toEqual({ rule: "ask", own: false });
    expect(workspaceRule(writeFile, [rule("*", "allowed")], tools)).toEqual({ rule: "allowed", own: false });
    expect(workspaceRule(read, [rule("*", "off"), rule("read", "allowed")], tools)).toEqual({ rule: "allowed", own: true });
  });

  it("ignores people's own rules for the workspace's view", () => {
    expect(workspaceRule(writeFile, [rule("write_file", "allowed", true)], tools)).toEqual({ rule: "ask", own: false });
  });

  it("lists who always allows a tool", () => {
    const priya = { userId: "p", name: "Priya Shah", image: null };
    const dana = { userId: "d", name: "Dana Ortiz", image: null };
    const overrides = [
      { tool: "write_file", rule: "allowed" as const, user: priya },
      { tool: "write_file", rule: "allowed" as const, user: dana },
      { tool: "write_file", rule: "off" as const, user: { userId: "s", name: "Sam Lee", image: null } },
      { tool: "create_task", rule: "allowed" as const, user: priya },
    ];
    expect(alwaysAllowedBy("write_file", overrides).map((user) => user.name)).toEqual(["Priya Shah", "Dana Ortiz"]);
    expect(alwaysAllowedBy("shell", overrides)).toEqual([]);
  });
});

describe("task agents", () => {
  it("shows the built-in agent first, then each agent's state, and leaves MCP assistants out", () => {
    const agents: AgentEntry[] = [
      agent({ id: "codex", name: "Codex", kind: "coding", available: false, unavailableReason: "unverified", enabled: false }),
      agent({ id: "otterflo", name: "Otterflo agent", kind: "builtin", logo: null, builtIn: true }),
      agent({ id: "claude-code", name: "Claude Code", kind: "coding", personalSignIn: true }),
      agent({ id: "opencode", name: "OpenCode", kind: "coding" }),
      agent({ id: "cursor", name: "Cursor", kind: "coding", available: false, unavailableReason: "not_installed", enabled: false }),
      agent({ id: "kiro", name: "Kiro", kind: "coding", available: false, unavailableReason: "no_sandbox", enabled: false }),
      agent({ id: "claude", name: "Claude", kind: "mcp", available: false }),
    ];
    const rows = taskAgentRows(agents);
    expect(rows.map((row) => row.id)).toEqual(["otterflo", "codex", "claude-code", "opencode", "cursor", "kiro"]);
    // Agents that can't run say so in the pickers' words, with the whole reason for the tooltip.
    expect(rows.map((row) => row.status.text)).toEqual([
      "Built in",
      "Soon",
      "Ready · uses each person's plan",
      "Ready on this server",
      "Not set up",
      "Not set up",
    ]);
    expect(rows.find((row) => row.id === "kiro")?.status.detail).toMatch(/sandbox/);
    expect(rows.find((row) => row.id === "opencode")?.status).toEqual({ ready: true, text: "Ready on this server" });
  });

  it("draws each agent from the list's logo name, never from its id", () => {
    const rows = taskAgentRows([
      agent({ id: "grok", name: "Grok Build", kind: "coding", logo: "grok-bot" }),
      agent({ id: "muse", name: "Muse", kind: "coding", logo: "meta-muse" }),
      agent({ id: "otterflo", name: "Otterflo agent", kind: "builtin", logo: null, builtIn: true }),
    ]);
    expect(rows.map((row) => [row.id, row.name, row.logo, row.kind])).toEqual([
      ["otterflo", "Otterflo agent", null, "builtin"],
      ["grok", "Grok Build", "grok-bot", "coding"],
      ["muse", "Muse", "meta-muse", "coding"],
    ]);
  });

  it("falls back to the registry, with no on/off to show", () => {
    const rows = registryAgentRows([
      { id: "opencode", name: "OpenCode", harness: "opencode", builtIn: false, enabled: true },
      { id: "otterflo", name: "Otterflo", harness: "otterflo", builtIn: true, enabled: true },
      { id: "cursor", name: "Cursor", harness: "cursor", builtIn: false, enabled: false },
    ]);
    expect(rows.map((row) => [row.name, row.status.text, row.enabled, row.logo])).toEqual([
      ["Otterflo agent", "Built in", null, null],
      ["OpenCode", "Ready on this server", null, null],
      ["Cursor", "Not available", null, null],
    ]);
  });
});
