import {
  agentDisplayName,
  BUILT_IN_AGENT_ID,
  canStartAgent,
  isBuiltInAgent,
  offeredAgents,
  unavailableText,
  type AgentEntry,
  type AgentKind,
  type AgentModel,
  type UnavailableText,
} from "@/lib/agents";
import { dollars, modelLabel } from "./format";
import type { RunMode, SandboxKind, StartRunInput } from "./types";

/*
 * "Start with an agent" (W21): which agent, model, place, approvals mode and budget. The agents
 * come from the agents list (`GET /v1/workspaces/:id/agents`, lib/agents). Plain functions, so
 * the rules (what can start, the workspace's mode cap, Start against Assign) are tested on their
 * own (picker-state.test.ts).
 */

export const RUN_MODES: readonly RunMode[] = ["ask_before_changes", "accept_edits", "full_access"];

export const runModeLabels: Record<RunMode, string> = {
  ask_before_changes: "Ask before changes",
  accept_edits: "Accept edits",
  full_access: "Full access",
};

export const runModeHints: Record<RunMode, string> = {
  ask_before_changes: "Asks before every change",
  accept_edits: "Edits files without asking",
  full_access: "Nothing asks, except tools that are off",
};

/** Whether a mode is within the workspace's cap. */
export function modeAllowed(mode: RunMode, cap: RunMode): boolean {
  return RUN_MODES.indexOf(mode) <= RUN_MODES.indexOf(cap);
}

/** The mode, lowered to the cap when it is above it. */
export function clampMode(mode: RunMode, cap: RunMode): RunMode {
  return modeAllowed(mode, cap) ? mode : cap;
}

// Models -----------------------------------------------------------------------------------

export interface ModelChoice {
  /** `provider/id`. */
  key: string;
  provider: string;
  id: string;
  label: string;
  /** Grey text after the name: where it comes from. */
  detail: string;
}

export const modelKey = (model: { provider: string; id: string }) => `${model.provider}/${model.id}`;

/** What the picker needs from the agent settings and the model providers to name models. */
export interface ModelDefaults {
  /** The workspace's default model. */
  defaultModel?: { provider: string; id: string } | null;
  /** The workspace's model providers, for the names it gave them. */
  providers?: ReadonlyArray<{ provider: string; label: string }> | null;
}

const PROVIDER_NAMES: Readonly<Record<string, string>> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  google: "Google",
  mistral: "Mistral",
  "openai-compatible": "Your endpoint",
};

/** A provider's name: the workspace's label for it, else the company's. */
export function providerName(provider: string, providers?: ModelDefaults["providers"]): string {
  return providers?.find((item) => item.provider === provider)?.label || PROVIDER_NAMES[provider] || provider;
}

/** The models a run of an agent can pick, the workspace's default first. */
export function modelChoices(models: readonly AgentModel[], defaults: ModelDefaults = {}): ModelChoice[] {
  const choices: ModelChoice[] = [];
  const seen = new Set<string>();
  for (const model of models) {
    const key = modelKey(model);
    if (seen.has(key)) continue;
    seen.add(key);
    choices.push({
      key,
      provider: model.provider,
      id: model.id,
      label: model.name || modelLabel(model.id),
      detail: providerName(model.provider, defaults.providers),
    });
  }
  const preferred = defaults.defaultModel ? modelKey(defaults.defaultModel) : null;
  const index = preferred ? choices.findIndex((choice) => choice.key === preferred) : -1;
  if (index > -1) {
    const [choice] = choices.splice(index, 1);
    choices.unshift({ ...choice!, detail: `${choice!.detail} · default` });
  }
  return choices;
}

// Agents -----------------------------------------------------------------------------------

/** How many of each group show before "N more" (W21): ten agents that run, five assistants. */
export const RUNNERS_SHOWN = 10;
export const ASSISTANTS_SHOWN = 5;

/** An agent as the picker shows it. */
export interface PickerAgent {
  id: string;
  /** "Otterflo agent", "Claude Code". */
  name: string;
  /** `builtin` and `coding` agents run on the task; `mcp` assistants are assigned it. */
  kind: AgentKind;
  /** The agents list's `logo`, for AgentLogo. */
  logo: string | null;
  /** An agent that runs: it can start now. An assistant: it can be assigned, which it always can. */
  available: boolean;
  /** Why an agent that runs can't start. Null when it can. */
  reason: UnavailableText | null;
  /** Behind "N more" until its group opens or a search finds it. */
  more: boolean;
  /** The models a run of it can pick, the workspace's default first. Empty: it brings its own. */
  models: ModelChoice[];
}

/**
 * The picker's agents, from the agents list: the ones that run on the task (the built-in agent,
 * then the coding agents) and the assistants that work over MCP, each in the list's order.
 * Agents the workspace turned off are left out.
 */
export function pickerAgents(
  list: readonly AgentEntry[] | null | undefined,
  defaults: ModelDefaults = {},
): { runners: PickerAgent[]; assistants: PickerAgent[] } {
  const offered = offeredAgents(list);
  const assistant = (agent: AgentEntry) => agent.kind === "mcp" && !isBuiltInAgent(agent);
  const runners = [...offered.filter(isBuiltInAgent), ...offered.filter((agent) => !isBuiltInAgent(agent) && !assistant(agent))];
  const assistants = offered.filter(assistant);
  const toPicker = (agent: AgentEntry, index: number, shown: number): PickerAgent => {
    const mcp = assistant(agent);
    return {
      id: agent.id,
      name: agentDisplayName(agent, { list: true }),
      kind: isBuiltInAgent(agent) ? "builtin" : agent.kind,
      logo: agent.logo,
      available: mcp || canStartAgent(agent),
      reason: mcp ? null : unavailableText(agent),
      more: index >= shown,
      models: mcp ? [] : modelChoices(agent.models ?? [], defaults),
    };
  };
  return {
    runners: runners.map((agent, index) => toPicker(agent, index, RUNNERS_SHOWN)),
    assistants: assistants.map((agent, index) => toPicker(agent, index, ASSISTANTS_SHOWN)),
  };
}

/** Agents whose name matches the search, case-insensitively. */
export function filterAgents<T extends Pick<PickerAgent, "name">>(agents: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...agents];
  return agents.filter((agent) => agent.name.toLowerCase().includes(q));
}

// Budgets and places -----------------------------------------------------------------------

export interface BudgetChoice {
  key: string;
  maxCostCents: number;
  maxMinutes: number;
  label: string;
}

const BUDGET_PRESETS: ReadonlyArray<{ maxCostCents: number; maxMinutes: number }> = [
  { maxCostCents: 100, maxMinutes: 10 },
  { maxCostCents: 200, maxMinutes: 15 },
  { maxCostCents: 500, maxMinutes: 30 },
  { maxCostCents: 1000, maxMinutes: 60 },
  { maxCostCents: 2000, maxMinutes: 120 },
];

export const budgetKey = (budget: { maxCostCents: number; maxMinutes: number }) => `${budget.maxCostCents}/${budget.maxMinutes}`;

const budgetLabel = (budget: { maxCostCents: number; maxMinutes: number }) =>
  `Up to ${dollars(budget.maxCostCents)} · ${budget.maxMinutes} min`;

/** Budget presets, with the workspace's default among them. */
export function budgetChoices(defaultBudget: { maxCostCents: number; maxMinutes: number } | undefined): BudgetChoice[] {
  const budgets = [...BUDGET_PRESETS];
  if (defaultBudget && !budgets.some((budget) => budgetKey(budget) === budgetKey(defaultBudget))) budgets.push(defaultBudget);
  return budgets
    .sort((a, b) => a.maxCostCents - b.maxCostCents || a.maxMinutes - b.maxMinutes)
    .map((budget) => ({ key: budgetKey(budget), ...budget, label: budgetLabel(budget) }));
}

export interface PlaceChoice {
  kind: SandboxKind;
  label: string;
  /** Why it can't be picked, or null. */
  reason: string | null;
}

/**
 * Where a coding agent can run. The API doesn't list connected runners and desktops yet, so
 * only this server's Docker sandboxes can be picked.
 */
export const PLACES: readonly PlaceChoice[] = [
  { kind: "docker", label: "This server", reason: null },
  { kind: "runner", label: "Runner", reason: "No runner is connected" },
  { kind: "desktop", label: "Your Mac", reason: "Open the desktop app" },
];

// State ------------------------------------------------------------------------------------

export interface PickerState {
  agentId: string | null;
  modelKey: string | null;
  where: SandboxKind;
  mode: RunMode;
  budgetKey: string | null;
  query: string;
  showMoreRunners: boolean;
  showMoreAssistants: boolean;
}

/** What the person picked last time, remembered per workspace. */
export interface PickerMemory {
  agentId?: string;
  mode?: RunMode;
  budgetKey?: string;
  modelKey?: string;
}

export interface PickerContext {
  agents: readonly PickerAgent[];
  budgets: readonly BudgetChoice[];
  maxRunMode: RunMode;
  defaultAgent: string | null;
  defaultBudgetKey: string | null;
}

const startable = (agent: PickerAgent | undefined): agent is PickerAgent => Boolean(agent?.available) && agent?.kind !== "mcp";

/** The model for an agent: the one wanted when the agent offers it, else its first (the default comes first). */
function modelFor(agent: PickerAgent | undefined, wanted: string | null | undefined): string | null {
  if (!agent?.models.length) return null;
  return wanted && agent.models.some((model) => model.key === wanted) ? wanted : agent.models[0]!.key;
}

/** The picker as it opens: what was picked last time, else the workspace's defaults. */
export function initialPickerState(context: PickerContext, memory: PickerMemory = {}): PickerState {
  const byId = (id: string | null | undefined) => (id ? context.agents.find((agent) => agent.id === id) : undefined);
  const remembered = byId(memory.agentId);
  const defaultAgent = byId(context.defaultAgent);
  const builtIn = byId(BUILT_IN_AGENT_ID);
  const agent =
    (remembered?.available ? remembered : undefined) ??
    (startable(defaultAgent) ? defaultAgent : undefined) ??
    (startable(builtIn) ? builtIn : undefined) ??
    context.agents.find(startable);
  const budgetKey =
    (memory.budgetKey && context.budgets.some((budget) => budget.key === memory.budgetKey) ? memory.budgetKey : null) ??
    context.defaultBudgetKey ??
    context.budgets[0]?.key ??
    null;
  return {
    agentId: agent?.id ?? null,
    modelKey: modelFor(agent, memory.modelKey),
    where: "docker",
    mode: clampMode(memory.mode ?? "ask_before_changes", context.maxRunMode),
    budgetKey,
    query: "",
    // An agent picked from behind "N more" opens with its group shown.
    showMoreRunners: Boolean(agent?.more && agent.kind !== "mcp"),
    showMoreAssistants: Boolean(agent?.more && agent.kind === "mcp"),
  };
}

export type PickerAction =
  | { type: "agent"; id: string }
  | { type: "model"; key: string }
  | { type: "where"; where: SandboxKind }
  | { type: "mode"; mode: RunMode }
  | { type: "budget"; key: string }
  | { type: "query"; query: string }
  | { type: "more"; group: "runners" | "assistants" };

/** The picker's state after an action. Choices that aren't allowed change nothing. */
export function pickerReducer(state: PickerState, action: PickerAction, context: PickerContext): PickerState {
  const byId = (id: string | null) => context.agents.find((candidate) => candidate.id === id);
  switch (action.type) {
    case "agent": {
      const agent = byId(action.id);
      if (!agent?.available || state.agentId === agent.id) return state;
      return { ...state, agentId: agent.id, modelKey: modelFor(agent, state.modelKey) };
    }
    case "model":
      return byId(state.agentId)?.models.some((model) => model.key === action.key) ? { ...state, modelKey: action.key } : state;
    case "where": {
      const place = PLACES.find((candidate) => candidate.kind === action.where);
      return place && !place.reason ? { ...state, where: action.where } : state;
    }
    case "mode":
      return modeAllowed(action.mode, context.maxRunMode) ? { ...state, mode: action.mode } : state;
    case "budget":
      return context.budgets.some((budget) => budget.key === action.key) ? { ...state, budgetKey: action.key } : state;
    case "query":
      return { ...state, query: action.query };
    case "more":
      return action.group === "runners"
        ? { ...state, showMoreRunners: !state.showMoreRunners }
        : { ...state, showMoreAssistants: !state.showMoreAssistants };
  }
}

/** The main button: Start for agents Otterflo runs, Assign for assistants that work over MCP. */
export interface PrimaryAction {
  kind: "start" | "assign";
  label: "Start" | "Assign";
  disabled: boolean;
}

export function primaryAction(state: PickerState, agents: readonly PickerAgent[]): PrimaryAction {
  const agent = agents.find((candidate) => candidate.id === state.agentId);
  if (agent?.kind === "mcp") return { kind: "assign", label: "Assign", disabled: !agent.available };
  const needsModel = Boolean(agent?.models.length);
  return { kind: "start", label: "Start", disabled: !agent?.available || (needsModel && !state.modelKey) };
}

/** The settings rows apply to agents Otterflo runs: the model only when it offers models, `where` only for coding agents. */
export function pickerRows(state: PickerState, agents: readonly PickerAgent[]): { settings: boolean; model: boolean; where: boolean } {
  const agent = agents.find((candidate) => candidate.id === state.agentId);
  if (!agent || agent.kind === "mcp") return { settings: false, model: false, where: false };
  return { settings: true, model: agent.models.length > 0, where: agent.kind === "coding" };
}

/** The body of `POST /v1/tasks/:taskId/runs`. Null when nothing can start. */
export function startRunInput(state: PickerState, context: PickerContext): StartRunInput | null {
  const agent = context.agents.find((candidate) => candidate.id === state.agentId);
  if (!startable(agent)) return null;
  const model = agent.models.find((choice) => choice.key === state.modelKey);
  if (agent.models.length > 0 && !model) return null;
  const budget = context.budgets.find((choice) => choice.key === state.budgetKey);
  return {
    agent: agent.id,
    ...(model ? { model: { provider: model.provider, id: model.id } } : {}),
    ...(agent.kind === "coding" ? { where: state.where } : {}),
    ...(budget ? { budget: { maxCostCents: budget.maxCostCents, maxMinutes: budget.maxMinutes } } : {}),
    mode: clampMode(state.mode, context.maxRunMode),
  };
}

/**
 * The change that hands a task to an assistant. It holds the agent's registry id, which is the id
 * an MCP client acts as when the registry knows it, so `next_task` gives the task to that client.
 * Null for agents that run.
 */
export function assignInput(agent: PickerAgent | undefined): { assignee: string } | null {
  return agent?.kind === "mcp" && agent.available ? { assignee: `agent:${agent.id}` } : null;
}
