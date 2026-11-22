import { ASSISTANT_AGENTS, RUNNER_AGENTS, type CatalogAgent } from "./agent-catalog";
import { dollars, modelLabel } from "./format";
import type { AgentSettings, ModelProvider, RunMode, SandboxKind, StartRunInput } from "./types";

/*
 * "Start with an agent" (W21): which agent, model, place, approvals mode and budget. Plain
 * functions, so the rules (what can start, the workspace's mode cap, Start against Assign) are
 * tested on their own (picker-state.test.ts).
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

/** A catalog agent with what this server can do with it now. */
export interface PickerAgent extends CatalogAgent {
  available: boolean;
  /** Why it can't be picked, in a few words. Null when it can. */
  reason: string | null;
}

/**
 * The picker's agents: the catalog, with `available` from the API's registry. Agents the
 * registry knows that the catalog doesn't are added at the end of their group.
 */
export function pickerAgents(settings: Pick<AgentSettings, "agents"> | undefined): {
  runners: PickerAgent[];
  assistants: PickerAgent[];
} {
  const registry = new Map((settings?.agents ?? []).map((agent) => [agent.id, agent]));
  const runners: PickerAgent[] = RUNNER_AGENTS.map((agent) => {
    const entry = registry.get(agent.id);
    if (!settings) return { ...agent, available: false, reason: "Loading" };
    if (!entry) return { ...agent, available: false, reason: "Not available yet" };
    return { ...agent, available: entry.enabled, reason: entry.enabled ? null : "Not set up on this server" };
  });
  for (const entry of settings?.agents ?? []) {
    if (runners.some((agent) => agent.id === entry.id)) continue;
    runners.push({
      id: entry.id,
      name: entry.name,
      kind: entry.builtIn ? "builtin" : "coding",
      logo: null,
      available: entry.enabled,
      reason: entry.enabled ? null : "Not set up on this server",
    });
  }
  const assistants: PickerAgent[] = ASSISTANT_AGENTS.map((agent) => ({ ...agent, available: true, reason: null }));
  return { runners, assistants };
}

/** Agents whose name matches the search, case-insensitively. */
export function filterAgents<T extends Pick<CatalogAgent, "name">>(agents: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...agents];
  return agents.filter((agent) => agent.name.toLowerCase().includes(q));
}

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

/** The models people can pick, the workspace's default first. */
export function modelChoices(
  providers: readonly ModelProvider[] | undefined,
  defaultModel: { provider: string; id: string } | undefined,
): ModelChoice[] {
  const choices: ModelChoice[] = [];
  const seen = new Set<string>();
  for (const provider of providers ?? []) {
    for (const id of provider.models) {
      const key = modelKey({ provider: provider.provider, id });
      if (seen.has(key)) continue;
      seen.add(key);
      choices.push({ key, provider: provider.provider, id, label: modelLabel(id), detail: provider.label });
    }
  }
  if (defaultModel) {
    const key = modelKey(defaultModel);
    const index = choices.findIndex((choice) => choice.key === key);
    if (index === -1) {
      choices.unshift({ key, provider: defaultModel.provider, id: defaultModel.id, label: modelLabel(defaultModel.id), detail: "Workspace default" });
    } else {
      const [choice] = choices.splice(index, 1);
      choices.unshift({ ...choice!, detail: `${choice!.detail} · default` });
    }
  }
  return choices;
}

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
  models: readonly ModelChoice[];
  budgets: readonly BudgetChoice[];
  maxRunMode: RunMode;
  defaultAgent: string | null;
  defaultBudgetKey: string | null;
}

const canStart = (agent: PickerAgent | undefined): agent is PickerAgent => Boolean(agent?.available) && agent?.kind !== "assistant";

/** The picker as it opens: what was picked last time, else the workspace's defaults. */
export function initialPickerState(context: PickerContext, memory: PickerMemory = {}): PickerState {
  const byId = (id: string | null | undefined) => context.agents.find((agent) => agent.id === id);
  const remembered = byId(memory.agentId);
  const agentId =
    (remembered?.available ? remembered.id : null) ??
    (canStart(byId(context.defaultAgent)) ? context.defaultAgent : null) ??
    (canStart(byId("otterflo")) ? "otterflo" : null) ??
    context.agents.find(canStart)?.id ??
    null;
  const modelKey =
    (memory.modelKey && context.models.some((model) => model.key === memory.modelKey) ? memory.modelKey : null) ??
    context.models[0]?.key ??
    null;
  const budgetKey =
    (memory.budgetKey && context.budgets.some((budget) => budget.key === memory.budgetKey) ? memory.budgetKey : null) ??
    context.defaultBudgetKey ??
    context.budgets[0]?.key ??
    null;
  return {
    agentId,
    modelKey,
    where: "docker",
    mode: clampMode(memory.mode ?? "ask_before_changes", context.maxRunMode),
    budgetKey,
    query: "",
    showMoreRunners: false,
    showMoreAssistants: false,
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
  switch (action.type) {
    case "agent": {
      const agent = context.agents.find((candidate) => candidate.id === action.id);
      if (!agent?.available || state.agentId === agent.id) return state;
      return { ...state, agentId: agent.id };
    }
    case "model":
      return context.models.some((model) => model.key === action.key) ? { ...state, modelKey: action.key } : state;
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
  if (agent?.kind === "assistant") return { kind: "assign", label: "Assign", disabled: !agent.available };
  return { kind: "start", label: "Start", disabled: !agent?.available || !state.modelKey };
}

/** The settings rows apply to agents Otterflo runs; `where` only to coding agents. */
export function pickerRows(state: PickerState, agents: readonly PickerAgent[]): { settings: boolean; where: boolean } {
  const agent = agents.find((candidate) => candidate.id === state.agentId);
  if (!agent || agent.kind === "assistant") return { settings: false, where: false };
  return { settings: true, where: agent.kind === "coding" };
}

/** The body of `POST /v1/tasks/:taskId/runs`. Null when nothing can start. */
export function startRunInput(state: PickerState, context: PickerContext): StartRunInput | null {
  const agent = context.agents.find((candidate) => candidate.id === state.agentId);
  if (!agent?.available || agent.kind === "assistant") return null;
  const model = context.models.find((choice) => choice.key === state.modelKey);
  const budget = context.budgets.find((choice) => choice.key === state.budgetKey);
  return {
    agent: agent.id,
    ...(model ? { model: { provider: model.provider, id: model.id } } : {}),
    ...(agent.kind === "coding" ? { where: state.where } : {}),
    ...(budget ? { budget: { maxCostCents: budget.maxCostCents, maxMinutes: budget.maxMinutes } } : {}),
    mode: clampMode(state.mode, context.maxRunMode),
  };
}
