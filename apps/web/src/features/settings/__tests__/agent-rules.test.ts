import { describe, expect, it } from "vitest";
import {
  alwaysAllowedBy,
  alwaysAllowedByAny,
  automaticFastModel,
  budgetLabel,
  budgetOptions,
  modelName,
  modelOptions,
  parseModelList,
  providerErrorField,
  providerKeyState,
  providerLine,
  groupRuleChanges,
  ruleOptionsFor,
  rulesAfter,
  taskAgentRows,
  toolGroups,
  toolsByCategory,
  workspaceRule,
} from "../agent-rules";
// The registry the API builds the agents list from, so fixtures are real agents.
import { AGENTS } from "../../../../../../packages/agent-registry/index.js";
import type { AgentEntry } from "@/lib/agents";
import type { ModelProvider, ToolInfo, ToolRule } from "../api";

/** A registry agent as the agents list sends it; `state` is this server's and workspace's part. */
function agent(id: string, state: Partial<Pick<AgentEntry, "available" | "unavailableReason" | "enabled">> = {}): AgentEntry {
  const known = AGENTS.find((item) => item.id === id);
  if (!known) throw new Error(`The registry has no agent "${id}"`);
  return {
    id: known.id,
    name: known.name,
    kind: known.kind,
    logo: known.logo,
    builtIn: known.builtIn,
    available: known.kind !== "mcp",
    unavailableReason: null,
    enabled: true,
    personalSignIn: known.personalSignIn,
    models: [],
    modelProviders: [...known.modelProviders],
    ...state,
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
    expect(providerLine(provider({ provider: "anthropic", label: "Company key", addedBy: { userId: "u", name: "Alex Morgan" } }))).toBe(
      "Company key · added by Alex Morgan",
    );
    expect(providerLine(provider({ provider: "openai", addedBy: { userId: "u", name: "Dana Brooks" } }))).toBe("Added by Dana Brooks");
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

  it("shows git_push as Allowed with no rule, from the API's default, while a saved Ask still asks", () => {
    // contracts/github.md, "The push rule": pushes to the conversation's own branch go by default.
    const push: ToolInfo = { tool: "git_push", title: "Push to GitHub", source: "sandbox", readOnly: false, default: "allowed" };
    expect(workspaceRule(push, [], [push])).toEqual({ rule: "allowed", own: false });
    expect(workspaceRule(push, [rule("git_push", "ask")], [push])).toEqual({ rule: "ask", own: true });
    expect(workspaceRule(push, [rule("git_push", "off")], [push])).toEqual({ rule: "off", own: true });
  });

  it("ignores people's own rules for the workspace's view", () => {
    expect(workspaceRule(writeFile, [rule("write_file", "allowed", true)], tools)).toEqual({ rule: "ask", own: false });
  });

  it("lists who always allows a tool", () => {
    const alex = { userId: "p", name: "Alex Morgan", image: null };
    const dana = { userId: "d", name: "Dana Brooks", image: null };
    const overrides = [
      { tool: "write_file", rule: "allowed" as const, user: alex },
      { tool: "write_file", rule: "allowed" as const, user: dana },
      { tool: "write_file", rule: "off" as const, user: { userId: "s", name: "Sam Taylor", image: null } },
      { tool: "create_task", rule: "allowed" as const, user: alex },
    ];
    expect(alwaysAllowedBy("write_file", overrides).map((user) => user.name)).toEqual(["Alex Morgan", "Dana Brooks"]);
    expect(alwaysAllowedBy("shell", overrides)).toEqual([]);
  });
});

describe("task agents", () => {
  it("shows the built-in agent first, then each agent's state, and leaves MCP assistants out", () => {
    const agents: AgentEntry[] = [
      agent("codex", { available: false, unavailableReason: "unverified", enabled: false }),
      agent("otterflo"),
      agent("claude-code"),
      agent("opencode"),
      agent("cursor", { available: false, unavailableReason: "not_installed", enabled: false }),
      agent("kiro", { available: false, unavailableReason: "no_sandbox", enabled: false }),
      agent("claude"),
    ];
    const rows = taskAgentRows(agents);
    expect(rows.map((row) => row.id)).toEqual(["otterflo", "codex", "claude-code", "opencode", "cursor", "kiro"]);
    // Agents that can't run say so in the pickers' words, with the whole reason for the tooltip.
    const ready = (id: string) =>
      AGENTS.find((item) => item.id === id)!.personalSignIn ? "Ready · uses each person's plan" : "Ready on this server";
    expect(rows.map((row) => row.status.text)).toEqual([
      "Built in",
      "Soon",
      ready("claude-code"),
      ready("opencode"),
      "Not set up",
      "Not set up",
    ]);
    expect(rows.find((row) => row.id === "kiro")?.status.detail).toMatch(/sandbox/);
    expect(rows.find((row) => row.id === "opencode")?.status).toEqual({ ready: true, text: "Ready on this server" });
  });

  it("draws each agent from the list's logo name, never from its id", () => {
    // Grok Build and Muse Code draw "grok" and "muse": logos their ids don't name.
    const rows = taskAgentRows([agent("grok-build"), agent("muse-code"), agent("otterflo"), agent("grok"), agent("muse")]);
    expect(rows.map((row) => [row.id, row.logo, row.kind])).toEqual([
      ["otterflo", null, "builtin"],
      ["grok-build", "grok", "coding"],
      ["muse-code", "muse", "coding"],
    ]);
    expect(rows[0]!.name).toBe("Otterflo agent");
  });

});

describe("tool groups (W23)", () => {
  // As GET /v1/workspaces/:id/tool-rules sends them (contracts/agent-runs.md, "Rule keys").
  const read = { id: "read", title: "Read files and tasks" };
  const all = ["allowed", "ask", "off"] as ToolRule["rule"][];
  const tools: ToolInfo[] = [
    { tool: "list_files", title: "List files", source: "otterflo", readOnly: true, group: read, default: "allowed", takes: all },
    { tool: "read", title: "Read files", source: "sandbox", readOnly: true, group: read, default: "allowed", takes: all },
    { tool: "grep", title: "Search in files", source: "sandbox", readOnly: true, follows: "read", group: read, default: "allowed", takes: all },
    { tool: "write_file", title: "Write a file", source: "otterflo", readOnly: false, group: { id: "write", title: "Write files" }, default: "ask", takes: all },
    { tool: "shell", title: "Run commands", source: "sandbox", readOnly: false, group: { id: "shell", title: "Run shell commands" }, default: "ask", takes: all },
    {
      tool: "webfetch",
      title: "Sandbox internet access",
      source: "sandbox",
      readOnly: false,
      group: { id: "web", title: "Search and read the web" },
      default: "off",
      takes: ["allowed", "off"],
    },
  ];
  const web = (rules: ToolRule[]) => toolGroups(tools, rules).find((group) => group.id === "web")!;

  it("makes sections in the API's order, with its titles, and one rule when the tools agree", () => {
    const groups = toolGroups(tools, [rule("write_file", "off")]);
    expect(groups.map((group) => [group.id, group.title, group.rule, group.tools.length, group.sandbox])).toEqual([
      ["read", "Read files and tasks", "allowed", 3, false],
      ["write", "Write files", "off", 1, false],
      ["shell", "Run shell commands", "ask", 1, true],
      ["web", "Search and read the web", "off", 1, true],
    ]);
  });

  it("says Mixed when a section's tools have different rules", () => {
    const [group] = toolGroups(tools, [rule("list_files", "off")]);
    expect(group!.rule).toBe("mixed");
    expect(group!.tools.map((item) => [item.tool.tool, item.rule])).toEqual([
      ["list_files", "off"],
      ["read", "allowed"],
      ["grep", "allowed"],
    ]);
  });

  it("offers only the rules a tool takes, and shows an unset Sandbox internet access as its default, Off", () => {
    expect(ruleOptionsFor(tools[5]!).map((option) => option.value)).toEqual(["allowed", "off"]);
    expect(ruleOptionsFor(tools[0]!).map((option) => option.value)).toEqual(["allowed", "ask", "off"]);
    expect(web([]).options.map((option) => option.value)).toEqual(["allowed", "off"]);
    expect(web([]).rule).toBe("off");
  });

  it("shows a * of Ask, and an Ask stored before it was refused, as Off for Sandbox internet access", () => {
    const askAll = [rule("*", "ask")];
    expect(web(askAll).rule).toBe("off");
    expect(toolGroups(tools, askAll).find((group) => group.id === "write")!.rule).toBe("ask");
    expect(web([rule("webfetch", "ask")]).rule).toBe("off");
    // Full access, a * of Allowed, opens it like any other tool.
    expect(web([rule("*", "allowed")]).rule).toBe("allowed");
    expect(web([rule("webfetch", "allowed")]).rule).toBe("allowed");
  });

  it("shows a * of Allowed as Ask for a tool that takes only Ask or Off (secrets in chats)", () => {
    const useSecret: ToolInfo = {
      tool: "use_secret",
      title: "Use a secret in a chat",
      source: "sandbox",
      readOnly: false,
      group: { id: "secrets", title: "Use secrets" },
      default: "ask",
      takes: ["ask", "off"],
    };
    const secrets = (rules: ToolRule[]) => toolGroups([...tools, useSecret], rules).find((group) => group.id === "secrets")!;
    expect(secrets([]).rule).toBe("ask");
    expect(secrets([rule("*", "allowed")]).rule).toBe("ask");
    expect(secrets([rule("*", "off")]).rule).toBe("off");
    expect(secrets([]).options.map((option) => option.value)).toEqual(["ask", "off"]);
  });

  it("sets a section's tools in one go, and lets a following tool follow again", () => {
    const [group] = toolGroups(tools, [rule("list_files", "off"), rule("grep", "ask")]);
    expect(groupRuleChanges(group!, "off")).toEqual([
      { tool: "read", rule: "off" },
      { tool: "grep", rule: null },
    ]);
    const [allowedAgain] = toolGroups(tools, [rule("list_files", "off")]);
    expect(groupRuleChanges(allowedAgain!, "allowed")).toEqual([
      { tool: "list_files", rule: "allowed" },
      { tool: "read", rule: "allowed" },
    ]);
  });

  it("shows a change before it is saved, and leaves people's own rules alone", () => {
    const own = { ...rule("write_file", "allowed"), personal: true };
    const before = [rule("write_file", "ask"), rule("grep", "off"), own];
    const after = rulesAfter(before, [
      { tool: "write_file", rule: "off" },
      { tool: "grep", rule: null },
    ]);
    expect(after.map((each) => [each.tool, each.rule, each.personal])).toEqual([
      ["write_file", "allowed", true],
      ["write_file", "off", false],
    ]);
    expect(toolGroups(tools, after).find((group) => group.id === "write")!.rule).toBe("off");
  });

  it("puts a section's tools under their categories, in order, and in one part when they have none", () => {
    const lookup = (tool: string, category: string): ToolInfo => ({ tool, title: tool, source: "otterflo", readOnly: true, group: { id: "lookups", title: "Use built-in lookups" }, category });
    const [lookups] = toolGroups([lookup("news", "Search"), lookup("company", "Companies"), lookup("images", "Search")], []);
    expect(toolsByCategory(lookups!.tools).map((part) => [part.category, part.tools.map((item) => item.tool.tool)])).toEqual([
      ["Search", ["news", "images"]],
      ["Companies", ["company"]],
    ]);
    expect(toolsByCategory(toolGroups(tools, [])[0]!.tools).map((part) => [part.category, part.tools.length])).toEqual([[null, 3]]);
  });

  it("names everyone who always allows a tool in a section once", () => {
    const dana = { userId: "d", name: "Dana Brooks", image: null };
    const sam = { userId: "s", name: "Sam Taylor", image: null };
    const overrides = [
      { tool: "list_files", rule: "allowed" as const, user: dana },
      { tool: "read", rule: "allowed" as const, user: dana },
      { tool: "grep", rule: "off" as const, user: sam },
      { tool: "write_file", rule: "allowed" as const, user: sam },
    ];
    expect(alwaysAllowedByAny(["list_files", "read", "grep"], overrides)).toEqual([dana]);
  });
});

describe("fast model", () => {
  it("is each provider's small model when none is set, else the default model itself", () => {
    expect(automaticFastModel({ provider: "anthropic", id: "claude-opus-5-5" })).toEqual({ provider: "anthropic", id: "claude-haiku-5-5" });
    expect(automaticFastModel({ provider: "openai", id: "gpt-6" })).toEqual({ provider: "openai", id: "gpt-6-luna" });
    expect(automaticFastModel({ provider: "google", id: "gemini-3.8-pro" })).toEqual({ provider: "google", id: "gemini-3.8-flash" });
    expect(automaticFastModel({ provider: "mistral", id: "mistral-large-2603" })).toEqual({ provider: "mistral", id: "mistral-small-2603" });
    const local = { provider: "openai-compatible", id: "llama-4" };
    expect(automaticFastModel(local)).toEqual(local);
    expect(automaticFastModel(null)).toBeNull();
  });

  it("names the small models as the board does", () => {
    expect(modelName("claude-haiku-5-5")).toBe("Claude Haiku 5.5");
    expect(modelName("gpt-6-luna")).toBe("GPT-6 Luna");
    expect(modelName("gemini-3.8-flash")).toBe("Gemini 3.8 Flash");
    expect(modelName("mistral-small-2603")).toBe("Mistral Small 2603");
  });
});
