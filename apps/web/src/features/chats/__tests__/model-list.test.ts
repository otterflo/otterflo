import { describe, expect, it } from "vitest";
import type { AgentEntry } from "@/lib/agents";
import {
  boxModelName,
  contextLabel,
  dollars,
  favoriteRows,
  keyOfValue,
  pickedRowKey,
  pickerGroups,
  pickerRows,
  priceLabel,
  rowMatches,
  rowValue,
  triggerLabel,
  type PickerRow,
} from "../model-list";

/*
 * The composer's model picker list: its rows, its groups (Auto and
 * favorites, the built-in agent's models by provider, then the other agents), search, and the
 * trigger's words.
 */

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
    { id: "auto", name: "Auto", provider: "auto" },
    { id: "claude-opus-5-5", name: "Claude Opus 5.5", provider: "anthropic", price: { input: 4, output: 20 } },
    { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", provider: "anthropic", price: { input: 0.1, output: 0.5 }, contextWindow: 200_000 },
    { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", provider: "openai", price: { input: 2, output: 10 } },
  ],
  modelProviders: ["anthropic", "openai"],
});
const claudeCode = agent({
  id: "claude-code",
  name: "Claude Code",
  models: [{ id: "claude-opus-5-5", name: "Claude Opus 5.5", provider: "anthropic", price: { input: 4, output: 20 } }],
  modelProviders: ["anthropic"],
});
const codex = agent({ id: "codex", name: "Codex", available: false, unavailableReason: "unverified" });
const cursor = agent({ id: "cursor", name: "Cursor", personalSignIn: true });

const providers = [
  { provider: "anthropic", label: "Anthropic", models: ["claude-opus-5-5", "claude-haiku-5-5"], included: true },
  { provider: "openai", label: "Team proxy", models: ["gpt-6.2-sol"] },
];

const rows = (overrides: Partial<Parameters<typeof pickerRows>[0]> = {}) =>
  pickerRows({ agents: [builtIn, claudeCode, codex, cursor], providers, defaultModel: null, canStart: (entry) => entry.available, ownPlan: false, ...overrides });

const keys = (list: readonly PickerRow[]) => list.map((row) => row.key);

describe("the picker's rows", () => {
  it("has a row per model, and one for an agent that brings its own", () => {
    expect(keys(rows())).toEqual([
      "otterflo|auto/auto",
      "otterflo|anthropic/claude-opus-5-5",
      "otterflo|anthropic/claude-haiku-5-5",
      "otterflo|openai/gpt-6.2-sol",
      "claude-code|anthropic/claude-opus-5-5",
      "codex",
      "cursor",
    ]);
  });

  it("carries each model's provider name, context window, and Included or its price", () => {
    const [auto, opus, haiku, gpt] = rows();
    expect(auto).toMatchObject({ label: "Auto", auto: true, provider: null, providerLabel: "" });
    expect(opus).toMatchObject({ label: "Claude Opus 5.5", provider: "anthropic", providerLabel: "Anthropic", builtIn: true });
    // Nobody pays an included model's price, so it has none to show.
    expect(opus!.model).toMatchObject({ price: null, contextWindow: null, included: true });
    expect(haiku!.model?.contextWindow).toBe(200_000);
    // The workspace's own name for the provider; not one of the included models.
    expect(gpt).toMatchObject({ providerLabel: "Team proxy" });
    expect(gpt!.model).toMatchObject({ price: { input: 2, output: 10 }, included: false });
  });

  it("says why an agent can't start, once, without its models", () => {
    const codexRow = rows().find((row) => row.key === "codex")!;
    expect(codexRow.unavailable?.short).toBe("Soon");
    expect(rows().find((row) => row.key === "cursor")!.unavailable).toBeNull();
    const pi = agent({ id: "pi", name: "Pi", available: false, unavailableReason: "unverified", models: claudeCode.models, modelProviders: ["anthropic"] });
    expect(keys(rows({ agents: [pi] }))).toEqual(["pi"]);
  });

  it("lists agents alone on the person's own plan, where their CLI picks the model", () => {
    expect(keys(rows({ ownPlan: true }))).toEqual(["otterflo", "claude-code", "codex", "cursor"]);
  });

  it("knows the row picked now", () => {
    const opus = rows()[1]!;
    expect(pickedRowKey(builtIn, opus.model, false)).toBe("otterflo|anthropic/claude-opus-5-5");
    expect(pickedRowKey(claudeCode, null, false)).toBe("claude-code");
    expect(pickedRowKey(claudeCode, opus.model, true)).toBe("claude-code");
    expect(pickedRowKey(null, null, false)).toBeNull();
  });
});

describe("the picker's groups", () => {
  it("puts Auto first, then the built-in agent's models by provider, then each agent with models, then the rest", () => {
    const groups = pickerGroups(rows(), []);
    expect(groups.map((group) => [group.heading, keys(group.rows)])).toEqual([
      [null, ["otterflo|auto/auto"]],
      ["Anthropic", ["otterflo|anthropic/claude-opus-5-5", "otterflo|anthropic/claude-haiku-5-5"]],
      ["Team proxy", ["otterflo|openai/gpt-6.2-sol"]],
      ["Claude Code", ["claude-code|anthropic/claude-opus-5-5"]],
      ["Other agents", ["codex", "cursor"]],
    ]);
    expect(groups[3]!.agent?.id).toBe("claude-code");
  });

  it("puts favorites under Auto, in the order they were added, and keeps them in their own groups too", () => {
    const groups = pickerGroups(rows(), ["claude-code|anthropic/claude-opus-5-5", "otterflo|openai/gpt-6.2-sol"]);
    expect(keys(groups[0]!.rows)).toEqual(["otterflo|auto/auto", "claude-code|anthropic/claude-opus-5-5", "otterflo|openai/gpt-6.2-sol"]);
    expect(groups.find((group) => group.heading === "Claude Code")).toBeDefined();
  });

  it("drops favorites that are gone, and never lists Auto as one", () => {
    expect(keys(favoriteRows(rows(), ["gone|openai/gpt-1", "otterflo|auto/auto", "cursor"]))).toEqual(["cursor"]);
  });

  it("marks the favorites' copies, so every row in the list has its own value", () => {
    const opus = rows()[1]!;
    expect(rowValue(opus)).toBe("otterflo|anthropic/claude-opus-5-5");
    expect(rowValue(opus, true)).toBe("favorite:otterflo|anthropic/claude-opus-5-5");
    expect(keyOfValue(rowValue(opus, true))).toBe(opus.key);
    expect(keyOfValue(null)).toBeNull();
  });

  it("has no first group without Auto or favorites (one model, no favorites)", () => {
    const one = agent({ ...builtIn, models: [builtIn.models[1]!] });
    const groups = pickerGroups(pickerRows({ agents: [one], providers, defaultModel: null, canStart: () => true, ownPlan: false }), []);
    expect(groups.map((group) => group.heading)).toEqual(["Anthropic"]);
  });
});

describe("searching the picker", () => {
  it("finds every word typed in a row's name, provider, agent or model id", () => {
    const all = rows();
    const opus = all[1]!;
    expect(rowMatches(opus, "opus")).toBe(true);
    expect(rowMatches(opus, "anthropic OPUS")).toBe(true);
    expect(rowMatches(opus, "claude-opus-5-5")).toBe(true);
    expect(rowMatches(opus, "otterflo agent")).toBe(true);
    expect(rowMatches(opus, "opus openai")).toBe(false);
    expect(rowMatches(opus, "   ")).toBe(true);
  });

  it("keeps the groups, drops what doesn't match and leaves out the favorites' copies", () => {
    const groups = pickerGroups(rows(), ["claude-code|anthropic/claude-opus-5-5"], "opus");
    expect(groups.map((group) => [group.heading, keys(group.rows)])).toEqual([
      ["Anthropic", ["otterflo|anthropic/claude-opus-5-5"]],
      ["Claude Code", ["claude-code|anthropic/claude-opus-5-5"]],
    ]);
    expect(pickerGroups(rows(), [], "auto").map((group) => keys(group.rows))).toEqual([["otterflo|auto/auto"]]);
    expect(pickerGroups(rows(), [], "nothing like it")).toEqual([]);
  });
});

describe("the trigger", () => {
  const [auto, opus] = rows();

  it("reads model · effort for the built-in agent", () => {
    expect(triggerLabel({ agent: builtIn, model: auto!.model, effort: "medium", ownPlan: false })).toEqual({
      name: "Auto",
      detail: "Medium",
      text: "Auto · Medium",
      aria: "Model: Auto, effort Medium",
    });
    expect(triggerLabel({ agent: builtIn, model: opus!.model, effort: "xhigh", ownPlan: false }).text).toBe("Claude Opus 5.5 · Extra high");
    // Before the models load, the agent's name.
    expect(triggerLabel({ agent: builtIn, model: null, effort: null, ownPlan: false }).text).toBe("Otterflo");
  });

  it("names other agents, with their model for screen readers", () => {
    const claude = rows()[4]!;
    expect(triggerLabel({ agent: claudeCode, model: claude.model, effort: null, ownPlan: false })).toEqual({
      name: "Claude Code",
      detail: null,
      text: "Claude Code",
      aria: "Agent: Claude Code, model Claude Opus 5.5",
    });
    // On the person's own plan, the model is the CLI's.
    expect(triggerLabel({ agent: claudeCode, model: claude.model, effort: null, ownPlan: true }).aria).toBe("Agent: Claude Code");
    expect(triggerLabel({ agent: null, model: null, effort: null, ownPlan: false }).text).toBe("Pick an agent");
  });
});

describe("the model's name in the message box", () => {
  it("is the model's alone, and says of what it is Auto", () => {
    expect(boxModelName({ name: "Claude Sonnet 5.6" })).toBe("Sonnet 5.6");
    expect(boxModelName({ name: "GPT-6.2 Sol" })).toBe("GPT-6.2 Sol");
    expect(boxModelName({ name: "Auto" })).toBe("Auto model");
    // An agent keeps its name.
    expect(boxModelName({ name: "Claude Code" })).toBe("Claude Code");
    expect(boxModelName({ name: "Pick an agent" })).toBe("Pick an agent");
  });
});

describe("prices and context windows", () => {
  it("reads dollars per million tokens the short way", () => {
    expect(dollars(4)).toBe("$4");
    expect(dollars(0.1)).toBe("$0.10");
    expect(dollars(1.5)).toBe("$1.50");
    expect(dollars(0.042)).toBe("$0.042");
    expect(priceLabel({ input: 4, output: 20 })).toBe("$4 / $20");
    expect(priceLabel({ input: 0.1, output: 0.5 })).toBe("$0.10 / $0.50");
    expect(priceLabel(null)).toBeNull();
  });

  it("reads context windows in K and M", () => {
    expect(contextLabel(1_000_000)).toBe("1M");
    expect(contextLabel(1_048_576)).toBe("1M");
    expect(contextLabel(200_000)).toBe("200K");
    expect(contextLabel(272_000)).toBe("272K");
    expect(contextLabel(null)).toBeNull();
    expect(contextLabel(0)).toBeNull();
  });

  it("drops a price the list sent that isn't one", () => {
    const odd = agent({ ...builtIn, models: [{ id: "claude-opus-5-5", name: "Claude Opus 5.5", provider: "anthropic", price: { input: -1, output: 20 } }] });
    expect(pickerRows({ agents: [odd], providers, defaultModel: null, canStart: () => true, ownPlan: false })[0]!.model?.price).toBeNull();
  });
});
