/**
 * The rules behind Models (W22) and Agent rules (W23): model names, budgets, the workspace's
 * rule for each tool, and what each task agent's status line says.
 */
import type {
  ModelProvider,
  ModelProviderKind,
  ModelRef,
  RegistryAgent,
  RunBudget,
  RunMode,
  ToolInfo,
  ToolRule,
  ToolRuleOverride,
  ToolRuleValue,
  WorkspaceAgent,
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

export interface ModelOption {
  /** `provider:id`, unique in the list. */
  key: string;
  model: ModelRef;
  label: string;
  provider: ModelProviderKind;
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
  for (const provider of providers) for (const id of provider.models) add(provider.provider, id);
  for (const model of current) if (model) add(model.provider, model.id);
  return [...options.values()];
}

/** The grey line under a provider's name: its own label when it differs, and who added it. */
export function providerLine(provider: ModelProvider): string | null {
  if (isCompatible(provider.provider)) return provider.baseUrl;
  const parts: string[] = [];
  if (provider.label && provider.label !== PROVIDER_NAMES[provider.provider]) parts.push(provider.label);
  if (provider.addedBy) parts.push(`${parts.length ? "added" : "Added"} by ${provider.addedBy.name}`);
  return parts.length ? parts.join(" · ") : null;
}

/** What's saved for a provider: "Key saved", or for an endpoint "3 models · no key". */
export function providerKeyState(provider: ModelProvider): { locked: boolean; text: string } {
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

export const RUN_MODES: readonly { value: RunMode; label: string }[] = [
  { value: "ask_before_changes", label: "Ask before changes" },
  { value: "accept_edits", label: "Accept edits" },
  { value: "full_access", label: "Full access" },
];

export const RULE_OPTIONS: readonly { value: ToolRuleValue; label: string }[] = [
  { value: "allowed", label: "Allowed" },
  { value: "ask", label: "Ask" },
  { value: "off", label: "Off" },
];

/**
 * The workspace's rule for a tool, as the API decides it (contracts/agent-runs.md, "Rule keys"):
 * its own rule, else the one it follows, else the `*` rule, else read-only tools are allowed and
 * every other tool asks. `own` says whether the tool has a rule of its own.
 */
export function workspaceRule(
  tool: ToolInfo,
  rules: readonly ToolRule[],
  tools: readonly ToolInfo[] = [],
): { rule: ToolRuleValue; own: boolean } {
  const byTool = new Map(rules.filter((rule) => !rule.personal).map((rule) => [rule.tool, rule.rule]));
  const own = byTool.get(tool.tool);
  if (own) return { rule: own, own: true };
  if (tool.follows) {
    const followed = tools.find((item) => item.tool === tool.follows);
    if (followed && followed.tool !== tool.tool) return { rule: workspaceRule(followed, rules, []).rule, own: false };
  }
  const all = byTool.get("*");
  if (all) return { rule: all, own: false };
  return { rule: tool.readOnly ? "allowed" : "ask", own: false };
}

/** The people who always allow a tool for themselves, from the owners' and admins' view. */
export function alwaysAllowedBy(tool: string, overrides: readonly ToolRuleOverride[]): ToolRuleOverride["user"][] {
  return overrides.filter((item) => item.tool === tool && item.rule === "allowed").map((item) => item.user);
}

// Task agents --------------------------------------------------------------------------------

export interface AgentRow {
  id: string;
  name: string;
  builtIn: boolean;
  /** Whether it can run here; null when the API doesn't say. */
  available: boolean | null;
  /** On for this workspace; null when the API can't say yet (no agents list). */
  enabled: boolean | null;
  status: { ready: boolean; text: string };
}

const UNAVAILABLE: Record<NonNullable<WorkspaceAgent["unavailableReason"]>, string> = {
  unverified: "Coming soon",
  not_installed: "Not installed",
  no_sandbox: "Needs Docker",
};

/** The agents that run on tasks, built-in first, with the status line W23 shows for each. */
export function taskAgentRows(agents: readonly WorkspaceAgent[]): AgentRow[] {
  return agents
    .filter((agent) => agent.builtIn || agent.kind === undefined || agent.kind === "builtin" || agent.kind === "coding")
    .map((agent) => {
      const available = agent.builtIn ? true : (agent.available ?? null);
      let status: AgentRow["status"];
      if (agent.builtIn) status = { ready: false, text: "Built in" };
      else if (available === false) status = { ready: false, text: UNAVAILABLE[agent.unavailableReason ?? "not_installed"] };
      else if (agent.personalSignIn) status = { ready: true, text: "Ready · uses each person's plan" };
      else status = { ready: true, text: "Ready on this server" };
      return { id: agent.id, name: agent.name, builtIn: agent.builtIn, available, enabled: agent.enabled, status };
    })
    .sort((a, b) => Number(b.builtIn) - Number(a.builtIn));
}

/**
 * Before the API lists agents per workspace, the registry in agent-settings says only what this
 * server can run. There is no on/off to show yet, so `enabled` is null.
 */
export function registryAgentRows(agents: readonly RegistryAgent[]): AgentRow[] {
  return agents
    .map((agent) => ({
      id: agent.id,
      name: agent.builtIn ? "Otterflo agent" : agent.name,
      builtIn: agent.builtIn,
      available: agent.builtIn ? true : agent.enabled,
      enabled: null,
      status: agent.builtIn
        ? { ready: false, text: "Built in" }
        : agent.enabled
          ? { ready: true, text: "Ready on this server" }
          : { ready: false, text: "Not installed" },
    }))
    .sort((a, b) => Number(b.builtIn) - Number(a.builtIn));
}
