import { BUILT_IN_AGENT_ID, canStartAgent, isAssistant, isBuiltInAgent, offeredAgents, type AgentEntry } from "@/lib/agents";
import { AUTO_DETAIL, AUTO_KEY, AUTO_LABEL, isAutoModel } from "@/lib/effort";
import type { ModelRef } from "./run-types";

/*
 * Which agents a chat offers and which model a message goes to, on the shared agents list
 * (@/lib/agents has the catalog, its rules and the logos). A chat starts the built-in agent or a
 * coding agent; assistants work over MCP and are assigned tasks, never started, so a chat
 * doesn't offer them.
 */

/**
 * The composer's agents: the built-in agent first, then the coding agents the workspace offers.
 * Ones that can't start right now stay, so the menu can say why (`unavailableText`).
 */
export function chatAgents(agents: readonly AgentEntry[] | null | undefined): AgentEntry[] {
  const offered = offeredAgents(agents).filter((agent) => !isAssistant(agent));
  return [...offered.filter((agent) => isBuiltInAgent(agent)), ...offered.filter((agent) => !isBuiltInAgent(agent))];
}

/**
 * The agent a message goes to: the first of `wanted` that can start (picked here, the chat's,
 * the last used, the workspace's default), else the built-in agent, else any that can. An agent
 * only one of the person's runners has (Claude Code on their Mac) can start too.
 */
export function pickAgent(
  agents: readonly AgentEntry[],
  wanted: ReadonlyArray<string | null | undefined>,
  /** Whether it can start: on this server by default; with runners, there too (features/runners/where.ts). */
  canStart: (agent: AgentEntry) => boolean = canStartAgent,
): AgentEntry | null {
  for (const id of wanted) {
    const agent = id ? agents.find((candidate) => candidate.id === id) : undefined;
    if (agent && canStart(agent)) return agent;
  }
  return agents.find((agent) => agent.id === BUILT_IN_AGENT_ID && canStart(agent)) ?? agents.find(canStart) ?? null;
}

export interface ModelChoice {
  key: string;
  model: ModelRef;
  label: string;
  /** The provider's label in this workspace: "Anthropic", "Team proxy". */
  detail: string;
  /** Today's price in US dollars per million tokens, when the agents list has one. Null for an included model: nobody pays that. */
  price?: { input: number; output: number } | null;
  /** How many tokens it reads at once, when known. */
  contextWindow?: number | null;
  /** Served by the deployment's included models (the model providers' `included` row). */
  included?: boolean;
}

export const modelKey = (model: ModelRef): string => `${model.provider}/${model.id}`;

/** A model provider as the workspace lists them: what the model menu names. */
export interface ProviderLabel {
  provider: string;
  label: string;
  models: readonly string[];
  /** The deployment's included models (contracts/agent-runs.md): one read-only row. */
  included?: boolean;
}

/**
 * The model menu: the models a run of the agent can pick here (the list's `models`), from the
 * providers it takes (`modelProviders`), the workspace's default first. None for an agent that
 * brings its own models.
 */
export function modelChoices(
  agent: AgentEntry | null,
  providers: readonly ProviderLabel[] | null | undefined,
  defaultModel: ModelRef | null | undefined,
): ModelChoice[] {
  if (!agent || agent.modelProviders.length === 0) return [];
  const choices: ModelChoice[] = [];
  const seen = new Set<string>();
  let auto: ModelChoice | null = null;
  for (const listed of agent.models) {
    // Auto (contracts/model-routing.md): the built-in agent picks the model; listed when the workspace has more than one.
    if (isAutoModel(listed)) {
      auto ??= { key: AUTO_KEY, model: { provider: listed.provider, id: listed.id }, label: AUTO_LABEL, detail: AUTO_DETAIL };
      continue;
    }
    if (!agent.modelProviders.includes(listed.provider)) continue;
    const model = { provider: listed.provider, id: listed.id };
    const key = modelKey(model);
    if (seen.has(key)) continue;
    seen.add(key);
    const sameKind = (providers ?? []).filter((provider) => provider.provider === listed.provider);
    const owner = sameKind.find((provider) => provider.models.includes(listed.id)) ?? sameKind[0];
    const included = Boolean(owner?.included && owner.models.includes(listed.id));
    choices.push({
      key,
      model,
      label: listed.name || modelLabel(listed.id),
      detail: owner?.label ?? "",
      price: included ? null : validPrice(listed.price),
      contextWindow: typeof listed.contextWindow === "number" && listed.contextWindow > 0 ? listed.contextWindow : null,
      included,
    });
  }
  if (defaultModel) {
    const index = choices.findIndex((choice) => choice.key === modelKey(defaultModel));
    if (index > 0) choices.unshift(...choices.splice(index, 1));
  }
  // Auto first, so a new chat starts on it: the API lists it only where it is the default for new chats.
  if (auto) choices.unshift(auto);
  return choices;
}

/** A price the list sent, when both its numbers are prices. */
function validPrice(price: { input?: unknown; output?: unknown } | null | undefined): { input: number; output: number } | null {
  const fine = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
  return price && fine(price.input) && fine(price.output) ? { input: price.input, output: price.output } : null;
}

/** "claude-opus-5-5" → "Opus 5.5", "gpt-6.2-sol" → "GPT-6.2 Sol", others as they are. */
export function modelLabel(id: string): string {
  // Auto's id (contracts/model-routing.md): the built-in agent picks the model.
  if (id === "auto") return "Auto";
  const claude = /^claude-([a-z]+)-(\d+)-(\d+)$/.exec(id);
  if (claude) return `${capitalize(claude[1]!)} ${claude[2]}.${claude[3]}`;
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

function capitalize(word: string): string {
  return word ? word[0]!.toUpperCase() + word.slice(1) : word;
}
