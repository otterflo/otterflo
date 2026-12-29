/**
 * The rules behind Models (W22) and Agent rules (W23): model names, budgets, the workspace's
 * rule for each tool, and what each task agent's status line says.
 */
import { agentDisplayName, unavailableText, type AgentEntry, type AgentKind } from "@/lib/agents";
import { AUTO_LABEL, AUTO_MODEL, isAutoModel } from "@/lib/effort";
import type {
  ModelProvider,
  ModelProviderKind,
  ModelRef,
  RunBudget,
  RunMode,
  ToolInfo,
  ToolRule,
  ToolRuleOverride,
  ToolRuleValue,
} from "./api";

// Providers and models ----------------------------------------------------------------------

export const PROVIDER_NAMES: Record<ModelProviderKind, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google",
  mistral: "Mistral",
  "openai-compatible": "OpenAI-compatible",
};

/** The providers people can add, in the order the dialog offers them. */
export const PROVIDER_KINDS: readonly ModelProviderKind[] = ["anthropic", "openai", "google", "mistral", "openai-compatible"];

/** A local or self-hosted endpoint: it has an address and lists its own models; a key is optional. */
export function isCompatible(kind: ModelProviderKind): boolean {
  return kind === "openai-compatible";
}

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

/** "claude-opus-5-5" → "Claude Opus 5.5", "gpt-6.2-sol" → "GPT-6.2 Sol", "gemini-4-carbon" → "Gemini 4 Carbon". */
export function modelName(id: string): string {
  const claude = /^claude-([a-z]+)-(\d+)-(\d+)$/.exec(id);
  if (claude) return `Claude ${capitalize(claude[1]!)} ${claude[2]}.${claude[3]}`;
  const gpt = /^gpt-([\d.]+)(?:-([a-z]+))?$/.exec(id);
  if (gpt) return `GPT-${gpt[1]}${gpt[2] ? ` ${capitalize(gpt[2])}` : ""}`;
  if (/^(gemini|mistral)-/.test(id)) {
    return id
      .split("-")
      .map((part) => (/^\d/.test(part) ? part : capitalize(part)))
      .join(" ");
  }
  return id;
}

/**
 * Each provider's small model: where a run's small, quick calls go when the workspace sets no fast
 * model (contracts/agent-runs.md, "Fast model").
 */
export const SMALL_MODELS: Readonly<Record<string, string>> = {
  anthropic: "claude-haiku-5-5",
  openai: "gpt-6-luna",
  google: "gemini-3.8-flash",
  mistral: "mistral-small-2603",
};

/** The fast model runs get with none set: the default model's provider's small model, else the default model. */
export function automaticFastModel(defaultModel: ModelRef | null | undefined): ModelRef | null {
  // Auto picks per action: no one provider's small model stands for it.
  if (!defaultModel || isAutoModel(defaultModel)) return null;
  const small = SMALL_MODELS[defaultModel.provider];
  return small ? { provider: defaultModel.provider, id: small } : defaultModel;
}

export interface ModelOption {
  /** `provider:id`, unique in the list. */
  key: string;
  model: ModelRef;
  label: string;
  provider: ModelProviderKind;
  /**
   * `cloud`: served by Otterflo Cloud's models (W133), and the select says so after the name.
   * `auto`: Auto, which picks the model for each action (contracts/model-routing.md).
   */
  source?: "cloud" | "auto";
}

export function modelKey(model: ModelRef): string {
  return `${model.provider}:${model.id}`;
}

/**
 * The models people can pick: every model of every provider added, once each. The current
 * choice stays in the list even when no provider serves it any more, so the select can show it.
 */
export function modelOptions(providers: readonly ModelProvider[], current: readonly (ModelRef | null | undefined)[] = []): ModelOption[] {
  const options = new Map<string, ModelOption>();
  const add = (provider: string, id: string) => {
    const model = { provider, id };
    const key = modelKey(model);
    if (!options.has(key)) {
      // An endpoint's models are named as they were typed; known providers' get their product names.
      const label = provider === "openai-compatible" ? id : modelName(id);
      options.set(key, { key, model, label, provider: provider as ModelProviderKind });
    }
  };
  for (const provider of providers) {
    // Otterflo Cloud's row serves models of several providers, each with its own name.
    if (provider.cloud) {
      for (const model of provider.cloud.models) {
        const key = modelKey({ provider: model.provider, id: model.id });
        if (!options.has(key)) options.set(key, { key, model: { provider: model.provider, id: model.id }, label: model.name, provider: model.provider, source: "cloud" });
      }
      continue;
    }
    for (const id of provider.models) add(provider.provider, id);
  }
  for (const model of current) if (model && !isAutoModel(model)) add(model.provider, model.id);
  return [...options.values()];
}

/**
 * The default model's options: Auto first when the workspace can use more than one model, or when
 * it is the default already (contracts/model-routing.md, "Auto").
 */
export function defaultModelOptions(options: readonly ModelOption[], current?: ModelRef | null): ModelOption[] {
  if (options.length < 2 && !isAutoModel(current)) return [...options];
  const auto: ModelOption = { key: modelKey(AUTO_MODEL), model: { ...AUTO_MODEL }, label: AUTO_LABEL, provider: "anthropic", source: "auto" };
  return [auto, ...options];
}

/** The gray line under a provider's name: its own label when it differs, and who added it. */
export function providerLine(provider: ModelProvider): string | null {
  if (provider.included) return provider.models.length ? provider.models.join(", ") : "Comes with Otterflo";
  if (isCompatible(provider.provider)) return provider.baseUrl;
  const parts: string[] = [];
  if (provider.label && provider.label !== PROVIDER_NAMES[provider.provider]) parts.push(provider.label);
  if (provider.addedBy) parts.push(`${parts.length ? "added" : "Added"} by ${provider.addedBy.name}`);
  return parts.length ? parts.join(" · ") : null;
}

/** What's saved for a provider: "Key saved", or for an endpoint "3 models · no key". */
export function providerKeyState(provider: ModelProvider): { locked: boolean; text: string } {
  if (provider.included) return { locked: true, text: "No key needed" };
  if (!isCompatible(provider.provider)) return { locked: provider.hasKey, text: provider.hasKey ? "Key saved" : "No key" };
  const count = provider.models.length === 1 ? "1 model" : `${provider.models.length} models`;
  return { locked: false, text: `${count} · ${provider.hasKey ? "key saved" : "no key"}` };
}

/** The models typed for an endpoint: "llama3.3:70b, qwen3" → ["llama3.3:70b", "qwen3"]. */
export function parseModelList(value: string): string[] {
  return [...new Set(value.split(/[\s,]+/).map((part) => part.trim()).filter(Boolean))];
}

export type ProviderField = "apiKey" | "baseUrl" | "models" | "form";

/**
 * Which field of the Add provider form an API refusal belongs under, from its sentence: a private
 * or unknown address goes under Base URL (ALLOW_PRIVATE_MODEL_ENDPOINTS), a missing key under API key.
 */
export function providerErrorField(message: string): ProviderField {
  if (/base ?url|address|private network/i.test(message)) return "baseUrl";
  if (/api ?key|\bkey\b/i.test(message)) return "apiKey";
  if (/models are listed|model id/i.test(message)) return "models";
  return "form";
}

// Budgets -----------------------------------------------------------------------------------

/** Budgets the select offers. The API takes any; a workspace's own value is added when it's another. */
export const BUDGET_PRESETS: readonly RunBudget[] = [
  { maxCostCents: 100, maxMinutes: 10 },
  { maxCostCents: 500, maxMinutes: 30 },
  { maxCostCents: 1000, maxMinutes: 60 },
  { maxCostCents: 2500, maxMinutes: 120 },
  { maxCostCents: 10000, maxMinutes: 480 },
];

function dollars(cents: number): string {
  return cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`;
}

function minutes(total: number): string {
  if (total < 60) return `${total} min`;
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/** "Up to $5 · 30 min". */
export function budgetLabel(budget: RunBudget): string {
  return `Up to ${dollars(budget.maxCostCents)} · ${minutes(budget.maxMinutes)}`;
}

export function budgetKey(budget: RunBudget): string {
  return `${budget.maxCostCents}:${budget.maxMinutes}`;
}

export function budgetOptions(current: RunBudget | null | undefined): RunBudget[] {
  const options = [...BUDGET_PRESETS];
  if (current && !options.some((budget) => budgetKey(budget) === budgetKey(current))) options.push(current);
  return options.sort((a, b) => a.maxCostCents - b.maxCostCents || a.maxMinutes - b.maxMinutes);
}

// Run modes and tool rules --------------------------------------------------------------------

/** The modes from least to most a run may do without asking: the workspace's cap compares by this order. */
export const RUN_MODES: readonly { value: RunMode; label: string }[] = [
  { value: "ask_before_changes", label: "Ask before changes" },
  { value: "accept_edits", label: "Accept edits" },
  { value: "auto", label: "Auto" },
  { value: "full_access", label: "Full access" },
];

/** The mode runs start in unless someone picks another (contracts/agent-runs.md, "Run modes"). */
export const DEFAULT_RUN_MODE: RunMode = "auto";

/** What the default mode does, for the page that says runs start in it. */
export const DEFAULT_RUN_MODE_TEXT = "Changes you can undo run on their own. Deleting, sending, spending and sharing access ask first.";

/** The rules a tool can have, the loosest first. `ruleWords` has their words. */
export const RULE_OPTIONS: readonly { value: ToolRuleValue }[] = [{ value: "allowed" }, { value: "ask" }, { value: "off" }];

/** The rules a tool takes: the API's `takes`, or all three from an older server. */
export function ruleTakes(tool: ToolInfo): readonly ToolRuleValue[] {
  return tool.takes?.length ? tool.takes : RULE_OPTIONS.map((option) => option.value);
}

/**
 * A rule as a tool that doesn't take it runs it: Off (a `*` of Ask, or an Ask stored before it was
 * refused); Ask for a tool that takes only Ask or Off, as secrets in chats do (a `*` of Allowed).
 */
function settle(tool: ToolInfo, rule: ToolRuleValue): ToolRuleValue {
  const takes = ruleTakes(tool);
  if (takes.includes(rule)) return rule;
  if (rule === "allowed" && takes.includes("ask")) return "ask";
  return takes.includes("off") ? "off" : (tool.default ?? takes[0] ?? rule);
}

/**
 * The workspace's rule for a tool, as runs get it (contracts/agent-runs.md, "Rule keys"): its own
 * rule, else the one it follows, else the `*` rule, else its `default`; always one it takes, so a
 * `*` of Ask is Off for Sandbox internet access (`webfetch`). `own` says whether the tool has a rule of its own.
 */
export function workspaceRule(
  tool: ToolInfo,
  rules: readonly ToolRule[],
  tools: readonly ToolInfo[] = [],
): { rule: ToolRuleValue; own: boolean } {
  const byTool = new Map(rules.filter((rule) => !rule.personal).map((rule) => [rule.tool, rule.rule]));
  const own = byTool.get(tool.tool);
  if (own) return { rule: settle(tool, own), own: true };
  if (tool.follows) {
    const followed = tools.find((item) => item.tool === tool.follows);
    if (followed && followed.tool !== tool.tool) return { rule: settle(tool, workspaceRule(followed, rules, []).rule), own: false };
  }
  const all = byTool.get("*");
  if (all) return { rule: settle(tool, all), own: false };
  // An older server sends no default: read-only tools ran, every other tool asked.
  return { rule: settle(tool, tool.default ?? (tool.readOnly ? "allowed" : "ask")), own: false };
}

export type RuleOption = { value: ToolRuleValue };

/** The choices to offer for a tool: the rules it `takes`, in the page's order. */
export function ruleOptionsFor(tool: ToolInfo): readonly RuleOption[] {
  const takes = ruleTakes(tool);
  return RULE_OPTIONS.filter((option) => takes.includes(option.value));
}

export interface ToolGroupTool {
  tool: ToolInfo;
  rule: ToolRuleValue;
  /** It has a rule of its own, not its followed tool's, the `*` rule or the default. */
  own: boolean;
  options: readonly RuleOption[];
}

/** A section of Agent rules (W23): the tools it covers and their rule, together. */
export interface ToolGroup {
  id: string;
  title: string;
  tools: ToolGroupTool[];
  /** The rule all its tools have, or "mixed" when they differ. */
  rule: ToolRuleValue | "mixed";
  /** The rules every tool in it takes. */
  options: readonly RuleOption[];
  /** Every tool in it runs in the sandbox. */
  sandbox: boolean;
}

/**
 * The API's tools as Agent rules' sections, in the API's order and with its titles. A tool
 * without a group (an older server) is a section of its own.
 */
export function toolGroups(tools: readonly ToolInfo[], rules: readonly ToolRule[]): ToolGroup[] {
  const groups = new Map<string, ToolGroup>();
  for (const tool of tools) {
    const id = tool.group?.id ?? `tool:${tool.tool}`;
    let group = groups.get(id);
    if (!group) {
      group = { id, title: tool.group?.title ?? tool.title, tools: [], rule: "allowed", options: RULE_OPTIONS, sandbox: true };
      groups.set(id, group);
    }
    const { rule, own } = workspaceRule(tool, rules, tools);
    group.tools.push({ tool, rule, own, options: ruleOptionsFor(tool) });
  }
  return [...groups.values()].map((group) => {
    const rules = new Set(group.tools.map((item) => item.rule));
    return {
      ...group,
      rule: rules.size === 1 ? group.tools[0]!.rule : "mixed",
      options: RULE_OPTIONS.filter((option) => group.tools.every((item) => item.options.some((choice) => choice.value === option.value))),
      sandbox: group.tools.every((item) => item.tool.source === "sandbox"),
    };
  });
}

/**
 * The requests that give a whole group one rule. Each tool that leads gets the rule when it
 * doesn't have it yet; a tool following another tool in the group goes back to following it
 * (its own rule removed), so it keeps doing so.
 */
export function groupRuleChanges(group: ToolGroup, rule: ToolRuleValue): { tool: string; rule: ToolRuleValue | null }[] {
  const inGroup = new Set(group.tools.map((item) => item.tool.tool));
  const changes: { tool: string; rule: ToolRuleValue | null }[] = [];
  for (const item of group.tools) {
    const follows = item.tool.follows && item.tool.follows !== item.tool.tool && inGroup.has(item.tool.follows);
    if (follows) {
      if (item.own) changes.push({ tool: item.tool.tool, rule: null });
    } else if (item.rule !== rule || !item.own) {
      changes.push({ tool: item.tool.tool, rule });
    }
  }
  return changes;
}

/** The workspace's rules once these changes are saved, for the page to show meanwhile. */
export function rulesAfter(
  rules: readonly ToolRule[],
  changes: readonly { tool: string; rule: ToolRuleValue | null }[],
): ToolRule[] {
  const changed = new Set(changes.map((change) => change.tool));
  return [
    ...rules.filter((rule) => rule.personal || !changed.has(rule.tool)),
    ...changes.flatMap(({ tool, rule }) => (rule === null ? [] : [{ tool, rule, personal: false, updatedAt: "" }])),
  ];
}

/** A group's tools under the category each names, in their order; one part without a category when none does. */
export function toolsByCategory(tools: readonly ToolGroupTool[]): { category: string | null; tools: ToolGroupTool[] }[] {
  const parts = new Map<string | null, ToolGroupTool[]>();
  for (const item of tools) {
    const category = item.tool.category ?? null;
    parts.set(category, [...(parts.get(category) ?? []), item]);
  }
  return [...parts].map(([category, tools]) => ({ category, tools }));
}

/** The people who always allow any of these tools for themselves, each once. */
export function alwaysAllowedByAny(tools: readonly string[], overrides: readonly ToolRuleOverride[]): ToolRuleOverride["user"][] {
  const people = new Map<string, ToolRuleOverride["user"]>();
  for (const item of overrides) {
    if (item.rule === "allowed" && tools.includes(item.tool) && !people.has(item.user.userId)) people.set(item.user.userId, item.user);
  }
  return [...people.values()];
}

/** The people who always allow a tool for themselves, from the owners' and admins' view. */
export function alwaysAllowedBy(tool: string, overrides: readonly ToolRuleOverride[]): ToolRuleOverride["user"][] {
  return overrides.filter((item) => item.tool === tool && item.rule === "allowed").map((item) => item.user);
}

// Task agents --------------------------------------------------------------------------------

export interface AgentRow {
  id: string;
  name: string;
  /** The agents list's logo name (lib/agents draws it); null draws the plain face. */
  logo: string | null;
  kind: AgentKind;
  builtIn: boolean;
  /** Whether it can run here; null when the API doesn't say. */
  available: boolean | null;
  /** On for this workspace; null when the API can't say yet (no agents list). */
  enabled: boolean | null;
  /** `detail`: the whole reason it can't run, for the status's tooltip. */
  status: { ready: boolean; text: string; detail?: string };
}

/**
 * The agents that run on tasks, built-in first, with the status line W23 shows for each. An agent
 * that can't run says why in the pickers' words (lib/agents `unavailableText`).
 */
export function taskAgentRows(agents: readonly AgentEntry[]): AgentRow[] {
  return agents
    .filter((agent) => agent.builtIn || agent.kind !== "mcp")
    .map((agent) => {
      const available = agent.builtIn ? true : agent.available;
      const unavailable = agent.builtIn ? null : unavailableText(agent);
      let status: AgentRow["status"];
      if (agent.builtIn) status = { ready: false, text: "Built in" };
      else if (unavailable) status = { ready: false, text: unavailable.short, detail: unavailable.full };
      else if (agent.personalSignIn) status = { ready: true, text: "Ready · uses each person's plan" };
      else status = { ready: true, text: "Ready on this server" };
      return {
        id: agent.id,
        // "Otterflo agent" in lists of agents, as in the pickers.
        name: agentDisplayName(agent, { list: true }),
        logo: agent.logo,
        kind: agent.kind,
        builtIn: agent.builtIn,
        available,
        enabled: agent.enabled,
        status,
      };
    })
    .sort((a, b) => Number(b.builtIn) - Number(a.builtIn));
}
