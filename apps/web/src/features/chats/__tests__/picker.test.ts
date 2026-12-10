import { describe, expect, it } from "vitest";
import type { AgentEntry } from "@/lib/agents";
import { chatAgents, modelChoices, pickAgent } from "../picker";

function agent(partial: Partial<AgentEntry> & Pick<AgentEntry, "id" | "name">): AgentEntry {
  return {
    kind: "coding",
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

const builtIn = agent({
  id: "otterflo",
  name: "Otterflo",
  kind: "builtin",
  logo: null,
  builtIn: true,
  models: [
    { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", provider: "anthropic" },
    { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", provider: "openai" },
  ],
  modelProviders: ["anthropic", "openai"],
});
// The list's ids and logos differ for these (the catalog's job): the chat passes entries as they are.
const grokBuild = agent({ id: "grok-build", name: "Grok Build", logo: "grok", available: false, unavailableReason: "unverified" });
const geminiCli = agent({ id: "gemini-cli", name: "Gemini CLI", logo: "gemini-cli" });
const claudeCode = agent({
  id: "claude-code",
  name: "Claude Code",
  models: [{ id: "claude-opus-5-5", name: "Claude Opus 5.5", provider: "anthropic" }],
  modelProviders: ["anthropic"],
});
const cursorOff = agent({ id: "cursor", name: "Cursor", enabled: false });
const chatgpt = agent({ id: "chatgpt", name: "ChatGPT", kind: "mcp", available: false, logo: "chatgpt" });

describe("the chat's agents, from the shared agents list", () => {
  it("offers the built-in agent first, then coding agents; never assistants or agents turned off", () => {
    const offered = chatAgents([geminiCli, chatgpt, grokBuild, cursorOff, builtIn, claudeCode]);
    expect(offered.map((entry) => entry.id)).toEqual(["otterflo", "gemini-cli", "grok-build", "claude-code"]);
    // Entries go through as the list has them, logo name included (grok-build draws "grok").
    expect(offered.find((entry) => entry.id === "grok-build")?.logo).toBe("grok");
    expect(chatAgents(null)).toEqual([]);
  });

  it("sends to the wanted agent only when it can start", () => {
    const offered = chatAgents([builtIn, grokBuild, geminiCli]);
    expect(pickAgent(offered, ["gemini-cli"])?.id).toBe("gemini-cli");
    // Grok Build isn't verified yet: the next wish, else the built-in agent.
    expect(pickAgent(offered, ["grok-build", null, "gemini-cli"])?.id).toBe("gemini-cli");
    expect(pickAgent(offered, ["grok-build"])?.id).toBe("otterflo");
    expect(pickAgent([grokBuild], ["grok-build"])).toBeNull();
  });

  it("builds the model menu from the list's models and providers, the default first", () => {
    const providers = [
      { provider: "anthropic", label: "Anthropic", models: ["claude-sonnet-5-5", "claude-opus-5-5"] },
      { provider: "openai", label: "Team proxy", models: ["gpt-6.2-sol"] },
    ];
    const choices = modelChoices(builtIn, providers, { provider: "openai", id: "gpt-6.2-sol" });
    expect(choices.map((choice) => [choice.key, choice.label, choice.detail])).toEqual([
      ["openai/gpt-6.2-sol", "GPT-6.2 Sol", "Team proxy"],
      ["anthropic/claude-sonnet-5-5", "Claude Sonnet 5.5", "Anthropic"],
    ]);
    // Only the providers the agent takes: Claude Code runs on Anthropic.
    expect(modelChoices({ ...claudeCode, models: [...claudeCode.models, { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", provider: "openai" }] }, providers, null).map((choice) => choice.key)).toEqual([
      "anthropic/claude-opus-5-5",
    ]);
    // An agent that brings its own models has no menu.
    expect(modelChoices(geminiCli, providers, null)).toEqual([]);
    expect(modelChoices(null, providers, null)).toEqual([]);
  });

  it("lists Auto first for the built-in agent when the list offers it, whatever the default", () => {
    const providers = [{ provider: "anthropic", label: "Anthropic", models: ["claude-sonnet-5-5"] }];
    const withAuto = { ...builtIn, models: [{ id: "auto", name: "Auto", provider: "auto" }, ...builtIn.models] };
    const choices = modelChoices(withAuto, providers, { provider: "openai", id: "gpt-6.2-sol" });
    expect(choices.map((choice) => [choice.key, choice.label, choice.detail])).toEqual([
      ["auto/auto", "Auto", "Picks the model"],
      ["openai/gpt-6.2-sol", "GPT-6.2 Sol", ""],
      ["anthropic/claude-sonnet-5-5", "Claude Sonnet 5.5", "Anthropic"],
    ]);
    expect(choices[0]!.model).toEqual({ provider: "auto", id: "auto" });
    // Without it in the list (one model, or another agent), there is no Auto.
    expect(modelChoices(builtIn, providers, null).some((choice) => choice.key === "auto/auto")).toBe(false);
  });
});
