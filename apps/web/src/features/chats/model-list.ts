import { agentDisplayName, isBuiltInAgent, unavailableText, type AgentEntry } from "@/lib/agents";
import { AUTO_KEY, AUTO_LABEL, effortLabels, type Effort } from "@/lib/effort";
import { modelChoices, type ModelChoice, type ProviderLabel } from "./picker";

/*
 * The composer's model picker (./model-picker.tsx): one searchable list of every agent and model
 * a message can go to. Auto and the person's favorites first, then the built-in agent's models by
 * provider, then the other agents, each with its models (or alone, when it brings its own). Plain
 * functions, tested in __tests__/model-list.test.ts.
 */

/** One row: an agent with one of its models, or an agent alone when it picks its own. */
export interface PickerRow {
  /** Unique and stable (favorites keep it): `<agentId>` alone, or `<agentId>|<provider>/<model id>`. */
  key: string;
  agent: AgentEntry;
  /** Null for an agent that brings (or, on the person's own plan, picks) its own model. */
  model: ModelChoice | null;
  /** "Claude Opus 5.5", "Auto", "Claude Code". */
  label: string;
  /** The model's provider id for its logo ("anthropic"); null for an agent alone and for Auto. */
  provider: string | null;
  /** The workspace's name for the provider ("Anthropic", "Team proxy"); "" when there is none. */
  providerLabel: string;
  auto: boolean;
  builtIn: boolean;
  /** Why it can't be picked now: the agent can't start. */
  unavailable: { short: string; full: string } | null;
}

export interface PickerGroup {
  key: string;
  /** Null for the first group (Auto and favorites). */
  heading: string | null;
  /** The agent the group belongs to, for its logo in the heading; null for a provider's or the first group. */
  agent: AgentEntry | null;
  rows: PickerRow[];
}

export const rowKey = (agentId: string, model: Pick<ModelChoice, "key"> | null | undefined): string => (model ? `${agentId}|${model.key}` : agentId);

/** The row for what is picked now. */
export function pickedRowKey(agent: Pick<AgentEntry, "id"> | null, model: Pick<ModelChoice, "key"> | null, ownPlan: boolean): string | null {
  if (!agent) return null;
  return rowKey(agent.id, ownPlan ? null : model);
}

/** A value in the list (Command's rows): favorites show twice, so theirs is marked. */
export const FAVORITE_PREFIX = "favorite:";
export const rowValue = (row: PickerRow, favorite = false) => (favorite ? `${FAVORITE_PREFIX}${row.key}` : row.key);
export const keyOfValue = (value: string | null | undefined): string | null =>
  value ? (value.startsWith(FAVORITE_PREFIX) ? value.slice(FAVORITE_PREFIX.length) : value) : null;

export interface RowsInput {
  /** The chat's agents (./picker.ts, `chatAgents`): the built-in one first. */
  agents: readonly AgentEntry[];
  providers: readonly ProviderLabel[] | null | undefined;
  defaultModel: ModelChoice["model"] | null | undefined;
  /** Whether an agent can start: here, or on one of the person's runners. */
  canStart: (agent: AgentEntry) => boolean;
  /** The run goes to the person's own plan (their Mac, server or cloud machine): agents pick their own model there. */
  ownPlan: boolean;
}

/** Every row, agent by agent in the list's order. */
export function pickerRows({ agents, providers, defaultModel, canStart, ownPlan }: RowsInput): PickerRow[] {
  const rows: PickerRow[] = [];
  for (const agent of agents) {
    const unavailable = canStart(agent) ? null : (unavailableText(agent) ?? { short: "Not available", full: `${agent.name} can't start right now.` });
    const builtIn = isBuiltInAgent(agent);
    const base = { agent, unavailable, builtIn };
    // An agent that can't start shows once, saying why: its models wait until it can.
    const models = ownPlan || unavailable ? [] : modelChoices(agent, providers, defaultModel);
    if (models.length === 0) {
      rows.push({ ...base, key: rowKey(agent.id, null), model: null, label: agentDisplayName(agent, { list: true }), provider: null, providerLabel: "", auto: false });
      continue;
    }
    for (const model of models) {
      const auto = model.key === AUTO_KEY;
      rows.push({
        ...base,
        key: rowKey(agent.id, model),
        model,
        label: model.label,
        provider: auto ? null : model.model.provider,
        // The included models' row is named for what it is ("Included"), which the row's badge says: the provider's own name here.
        providerLabel: auto ? "" : model.included ? providerName(model.model.provider) : model.detail || providerName(model.model.provider),
        auto,
      });
    }
  }
  return rows;
}

const PROVIDER_NAMES: Record<string, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google",
  mistral: "Mistral",
  "openai-compatible": "OpenAI-compatible",
};

/** A provider id's name, where the workspace has no label for it. */
export function providerName(provider: string): string {
  return PROVIDER_NAMES[provider] ?? provider;
}

/** Every word typed is somewhere in the row: its name, provider, agent or model id. */
export function rowMatches(row: PickerRow, query: string): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = [row.label, row.providerLabel, row.provider ?? "", agentDisplayName(row.agent, { list: true }), row.agent.name, row.model?.model.id ?? ""]
    .join(" ")
    .toLowerCase();
  return words.every((word) => haystack.includes(word));
}

/**
 * The list's groups. With no query: Auto and the favorites first (with no heading), then the
 * built-in agent's models by provider, then each other agent with models under its name, then
 * the agents that bring their own models together. With a query: the same groups, only the rows
 * that match, and no favorites group (a favorite shows once, in its own group).
 */
export function pickerGroups(rows: readonly PickerRow[], favorites: readonly string[], query = ""): PickerGroup[] {
  const searching = query.trim() !== "";
  const shown = searching ? rows.filter((row) => rowMatches(row, query)) : [...rows];
  const groups: PickerGroup[] = [];

  const auto = shown.filter((row) => row.auto);
  const favored = searching ? [] : favoriteRows(shown, favorites);
  if (auto.length || favored.length) groups.push({ key: "top", heading: null, agent: null, rows: [...auto, ...favored] });

  // The built-in agent's models, by provider, in the list's order.
  const builtInRows = shown.filter((row) => row.builtIn && !row.auto);
  const byProvider = new Map<string, PickerRow[]>();
  for (const row of builtInRows) {
    const heading = row.model ? row.providerLabel || providerName(row.provider ?? "") : agentDisplayName(row.agent, { list: true });
    byProvider.set(heading, [...(byProvider.get(heading) ?? []), row]);
  }
  for (const [heading, group] of byProvider) groups.push({ key: `provider:${heading}`, heading, agent: null, rows: group });

  // The other agents: each with models under its name; the ones that bring their own together.
  const others = shown.filter((row) => !row.builtIn);
  const alone: PickerRow[] = [];
  const byAgent = new Map<string, PickerRow[]>();
  for (const row of others) {
    if (!row.model) alone.push(row);
    else byAgent.set(row.agent.id, [...(byAgent.get(row.agent.id) ?? []), row]);
  }
  for (const [agentId, group] of byAgent) {
    const agent = group[0]!.agent;
    groups.push({ key: `agent:${agentId}`, heading: agentDisplayName(agent, { list: true }), agent, rows: group });
  }
  if (alone.length) groups.push({ key: "agents", heading: "Other agents", agent: null, rows: alone });
  return groups;
}

/** The favorites that are still here, in the order they were added; never Auto, which is always first. */
export function favoriteRows(rows: readonly PickerRow[], favorites: readonly string[]): PickerRow[] {
  const byKey = new Map(rows.map((row) => [row.key, row]));
  return favorites.flatMap((key) => {
    const row = byKey.get(key);
    return row && !row.auto ? [row] : [];
  });
}

/** The trigger's words: "Auto · Medium" for the built-in agent, the agent's name for others. */
export interface TriggerLabel {
  /** "Auto", "Claude Opus 5.5", "Claude Code". */
  name: string;
  /** "Medium": the built-in agent's effort, shown muted after the name. */
  detail: string | null;
  /** "Auto · Medium". */
  text: string;
  /** For screen readers: "Model: Auto, effort Medium", "Agent: Codex, model GPT-6.2 Sol". */
  aria: string;
}

export function triggerLabel({
  agent,
  model,
  effort,
  ownPlan,
}: {
  agent: AgentEntry | null;
  model: ModelChoice | null;
  /** The built-in agent's effort; null for agents that don't take one. */
  effort: Effort | null;
  ownPlan: boolean;
}): TriggerLabel {
  if (!agent) return { name: "Pick an agent", detail: null, text: "Pick an agent", aria: "Pick an agent" };
  if (isBuiltInAgent(agent) && !ownPlan) {
    const name = model?.label ?? agentDisplayName(agent);
    const detail = effort ? effortLabels[effort] : null;
    return {
      name,
      detail,
      text: detail ? `${name} · ${detail}` : name,
      aria: `Model: ${name}${detail ? `, effort ${detail}` : ""}`,
    };
  }
  const name = agentDisplayName(agent);
  const withModel = model && !ownPlan ? `, model ${model.label}` : "";
  return { name, detail: null, text: name, aria: `Agent: ${name}${withModel}` };
}

/**
 * What the message box says of it, where it stands without its logo: "Sonnet 5.6", not "Claude
 * Sonnet 5.6" (Claude Code keeps its name). Auto says of what: the mode beside it can be Auto too.
 */
export function boxModelName({ name }: Pick<TriggerLabel, "name">): string {
  return name === AUTO_LABEL ? "Auto model" : name.replace(/^Claude (?=\S+ \d)/, "");
}

/** "$4", "$0.10", "$1.50", "$0.042": a price per million tokens, whole dollars without cents. */
export function dollars(value: number): string {
  const digits = Number.isInteger(value) ? 0 : 2;
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: Math.max(digits, 3) }).format(value);
}

/** "$4 / $20": input and output per million tokens. */
export function priceLabel(price: { input: number; output: number } | null | undefined): string | null {
  return price ? `${dollars(price.input)} / ${dollars(price.output)}` : null;
}

/** "1M", "200K", "272K": a context window in tokens. */
export function contextLabel(tokens: number | null | undefined): string | null {
  if (!tokens || tokens <= 0) return null;
  if (tokens >= 1_000_000) return `${Number((tokens / 1_000_000).toFixed(1))}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`;
  return String(tokens);
}
