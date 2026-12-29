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
import type { Runner } from "@/features/runners/types";
import { chatsOnlyReason, macIdOf, runsOnMac } from "@/features/runners/macs";
import { asWhere, canStartSomewhere, runnerIdOf, settleWhere, whereOptions, type WhereOption, type WhereProviders } from "@/features/runners/where";
import { AUTO_WHERE, ownPlan, pickable, settlePlace, showsPlaces, type PlaceChoices, type PlaceWhere } from "@/features/run-locations/choices";
import { AUTO_DETAIL, AUTO_LABEL, isAutoModel, isEffort, type Effort } from "@/lib/effort";
import { dollars, modelLabel } from "./format";
import type { RunMode, StartRunInput } from "./types";

/*
 * "Start with an agent" (W21): which agent, model, place, approvals mode and budget. The agents
 * come from the agents list (`GET /v1/workspaces/:id/agents`, lib/agents). Plain functions, so
 * the rules (what can start, the workspace's mode cap, Start against Assign) are tested on their
 * own (picker-state.test.ts).
 */

/** The modes from least to most a run may do without asking: the workspace's cap compares by this order. */
export const RUN_MODES: readonly RunMode[] = ["ask_before_changes", "accept_edits", "auto", "full_access"];

/** The mode a run starts in unless someone picks another (contracts/agent-runs.md, "Run modes"). */
export const DEFAULT_RUN_MODE: RunMode = "auto";

export const runModeLabels: Record<RunMode, string> = {
  ask_before_changes: "Ask before changes",
  accept_edits: "Accept edits",
  auto: "Auto",
  full_access: "Full access",
};

export const runModeHints: Record<RunMode, string> = {
  ask_before_changes: "Asks before every change",
  accept_edits: "Edits run, the rest asks",
  auto: "What you can undo runs, the rest asks",
  full_access: "Everything runs, except what's off or always asks",
};

/** What each mode does, in a sentence or two: under a picker, where there's room. */
export const runModeDescriptions: Record<RunMode, string> = {
  ask_before_changes: "Asks before every change, even ones you can undo.",
  accept_edits: "File, task and code edits run on their own. Commands, restores and other changes ask.",
  auto: "Changes you can undo run on their own. Deleting, sending, spending and sharing access ask first.",
  full_access: "Everything that isn't off runs on its own. A few things always ask, such as deleting a whole artboard.",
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
  /** Gray text after the name: where it comes from. */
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
    // Auto (contracts/model-routing.md): the built-in agent picks the model for each action.
    const auto = isAutoModel(model);
    choices.push({
      key,
      provider: model.provider,
      id: model.id,
      label: auto ? AUTO_LABEL : model.name || modelLabel(model.id),
      detail: auto ? AUTO_DETAIL : providerName(model.provider, defaults.providers),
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
  /** The agents list's entry, for the "where" picker's checks (features/runners/where.ts). */
  entry: AgentEntry;
}

/**
 * The picker's agents, from the agents list: the ones that run on the task (the built-in agent,
 * then the coding agents) and the assistants that work over MCP, each in the list's order.
 * Agents the workspace turned off are left out.
 */
export function pickerAgents(
  list: readonly AgentEntry[] | null | undefined,
  defaults: ModelDefaults = {},
  /** The person's remote runners: an agent only one of them has can start too, on it. */
  remoteRunners: readonly Runner[] = [],
  /** The person's own Macs (W119): Claude Code can start there too. */
  macs: readonly Runner[] = [],
): { runners: PickerAgent[]; assistants: PickerAgent[] } {
  const offered = offeredAgents(list);
  const assistant = (agent: AgentEntry) => agent.kind === "mcp" && !isBuiltInAgent(agent);
  const runners = [...offered.filter(isBuiltInAgent), ...offered.filter((agent) => !isBuiltInAgent(agent) && !assistant(agent))];
  const assistants = offered.filter(assistant);
  const toPicker = (agent: AgentEntry, index: number, shown: number): PickerAgent => {
    const mcp = assistant(agent);
    const startable = mcp || canStartAgent(agent) || canStartSomewhere(agent, remoteRunners, macs);
    return {
      id: agent.id,
      name: agentDisplayName(agent, { list: true }),
      kind: isBuiltInAgent(agent) ? "builtin" : agent.kind,
      logo: agent.logo,
      available: startable,
      // Antigravity runs on a Mac only for chats the person types: the API's sentence says so.
      reason: mcp || startable ? null : (chatsOnlyReason(agent, "task") ?? unavailableText(agent)),
      more: index >= shown,
      models: mcp ? [] : modelChoices(agent.models ?? [], defaults),
      entry: agent,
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

/**
 * Where a run goes (W102, W119): `docker`, Otterflo cloud (this deployment's own sandboxes), one
 * of the person's remote runners as `runner:<id>` (owners and admins), or their own Mac as
 * `mac:<id>` (Claude Code only).
 */
export type PickerWhere = "docker" | `runner:${string}` | `mac:${string}`;

const asPickerWhere = (where: string): PickerWhere => {
  if (runnerIdOf(where)) return where as `runner:${string}`;
  return macIdOf(where) ? (where as `mac:${string}`) : "docker";
};

// State ------------------------------------------------------------------------------------

export interface PickerState {
  agentId: string | null;
  modelKey: string | null;
  where: PickerWhere;
  /**
   * The place wanted from the run-locations list (contracts/run-locations.md, "The run picker"):
   * `auto`, `cloud` or a place's `where`, or null before one is picked. What the run gets is it
   * settled against the agent's places (`pickerPlace`); a server without places uses `where`.
   */
  place: string | null;
  mode: RunMode;
  /** How hard the built-in agent thinks (contracts/model-routing.md); null: the defaults decide. */
  effort: Effort | null;
  /** Plan first (`planFirstOff`): no changes until the person approves the run's plan. */
  planFirst: boolean;
  budgetKey: string | null;
  query: string;
  showMoreRunners: boolean;
  showMoreAssistants: boolean;
}

/** What the person picked last time, remembered per workspace. */
export interface PickerMemory {
  agentId?: string;
  mode?: RunMode;
  /**
   * PICKER_MEMORY_VERSION when the memory was saved with Auto as the default. Before it, Ask
   * before changes was the default, so a memory without it that holds that mode reads as Auto.
   */
  v?: number;
  budgetKey?: string;
  modelKey?: string;
  /** The effort picked last, for the built-in agent. */
  effort?: Effort;
  /** `runner:<id>` or `mac:<id>`, or left out for Otterflo cloud; with run locations also `auto`, `cloud` or `server:<id>`. */
  where?: string;
  /** Left out: off. */
  planFirst?: boolean;
}

export interface PickerContext {
  agents: readonly PickerAgent[];
  budgets: readonly BudgetChoice[];
  maxRunMode: RunMode;
  defaultAgent: string | null;
  defaultBudgetKey: string | null;
  /** The person's remote runners: none for members, who don't see runners. */
  runners?: readonly Runner[];
  /** The person's own Macs (W119): every member may have some. */
  macs?: readonly Runner[];
  /** The workspace's model providers: a runner can't run the deployment's included models. */
  providers?: WhereProviders | null;
  /**
   * The picked agent's places with the person's run order (features/run-locations), which replace
   * `runners` and `macs` for where the run goes. Null on a server without run locations.
   */
  places?: PlaceChoices | null;
}

/** The places this run can go, each with why it can't take the run picked (features/runners/where.ts). */
export function pickerWhereOptions(state: Pick<PickerState, "agentId" | "modelKey">, context: PickerContext): WhereOption[] {
  const agent = context.agents.find((candidate) => candidate.id === state.agentId);
  const model = agent?.models.find((choice) => choice.key === state.modelKey);
  return whereOptions(
    context.runners ?? [],
    {
      agent: agent?.entry,
      model: model ? { provider: model.provider, id: model.id } : null,
      providers: context.providers,
    },
    context.macs ?? [],
  );
}

/**
 * Where the run goes from the run-locations list: the place picked while it can take this agent,
 * else Automatic or the run order's first (`settlePlace`). Null on a server without places.
 */
export function pickerPlace(state: Pick<PickerState, "place">, context: Pick<PickerContext, "places">): PlaceWhere | null {
  return context.places ? settlePlace(context.places, state.place) : null;
}

/** The place the run goes: the one picked while it can take this agent and model, else the first that can. */
function settledWhere(state: Pick<PickerState, "agentId" | "modelKey">, context: PickerContext, wanted: string): PickerWhere {
  const settled = settleWhere(pickerWhereOptions(state, context), asWhere(wanted));
  return asPickerWhere(settled);
}

const startable = (agent: PickerAgent | undefined): agent is PickerAgent => Boolean(agent?.available) && agent?.kind !== "mcp";

/** The model for an agent: the one wanted when the agent offers it, else its first (the default comes first). */
function modelFor(agent: PickerAgent | undefined, wanted: string | null | undefined): string | null {
  if (!agent?.models.length) return null;
  return wanted && agent.models.some((model) => model.key === wanted) ? wanted : agent.models[0]!.key;
}

/** What a memory saved now says: Auto became the default mode with it. */
export const PICKER_MEMORY_VERSION = 2;

/**
 * The mode a memory holds: Ask before changes saved before Auto was the default was the default
 * then, not a choice, so it gives way to Auto. A choice saved since is kept.
 */
export function rememberedMode(memory: PickerMemory): RunMode | undefined {
  const mode = memory.mode && RUN_MODES.includes(memory.mode) ? memory.mode : undefined;
  if (mode === "ask_before_changes" && (memory.v ?? 1) < PICKER_MEMORY_VERSION) return undefined;
  return mode;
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
  const modelKey = modelFor(agent, memory.modelKey);
  return {
    agentId: agent?.id ?? null,
    modelKey,
    where: settledWhere({ agentId: agent?.id ?? null, modelKey }, context, memory.where ?? "docker"),
    place: memory.where ?? null,
    mode: clampMode(rememberedMode(memory) ?? DEFAULT_RUN_MODE, context.maxRunMode),
    effort: isEffort(memory.effort) ? memory.effort : null,
    planFirst: memory.planFirst === true,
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
  | { type: "where"; where: string }
  | { type: "mode"; mode: RunMode }
  | { type: "effort"; effort: Effort | null }
  | { type: "planFirst"; on: boolean }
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
      const next = { agentId: agent.id, modelKey: modelFor(agent, state.modelKey) };
      // A place that can't take the new agent gives way to one that can.
      return { ...state, ...next, where: settledWhere(next, context, state.where) };
    }
    case "model": {
      if (!byId(state.agentId)?.models.some((model) => model.key === action.key)) return state;
      const next = { agentId: state.agentId, modelKey: action.key };
      return { ...state, modelKey: action.key, where: settledWhere(next, context, state.where) };
    }
    case "where": {
      if (context.places) {
        const wanted = action.where === "docker" ? "cloud" : action.where;
        if (wanted === AUTO_WHERE) return showsPlaces(context.places) ? { ...state, place: AUTO_WHERE } : state;
        const place = context.places.places.find((candidate) => candidate.where === wanted);
        return place && pickable(place) ? { ...state, place: place.where } : state;
      }
      const wanted = runnerIdOf(action.where) || macIdOf(action.where) ? asWhere(action.where) : action.where === "docker" || action.where === "cloud" ? "cloud" : null;
      const option = pickerWhereOptions(state, context).find((candidate) => candidate.where === wanted);
      return option && !option.reason ? { ...state, where: asPickerWhere(option.where) } : state;
    }
    case "mode":
      return modeAllowed(action.mode, context.maxRunMode) ? { ...state, mode: action.mode } : state;
    case "effort":
      return { ...state, effort: action.effort };
    case "planFirst":
      return { ...state, planFirst: action.on };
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

/**
 * The settings rows apply to agents Otterflo runs: the model only when it offers models, `where`
 * (W102's list) only when the person has a runner to pick (members have none, so their runs go to
 * the cloud), and `runsOn` (W119's Otterflo cloud | Alex's Mac) for Claude Code when the person has
 * a Mac and no runners. On a Mac the run uses the person's own Claude Code and plan, so the model
 * and budget rows don't apply there. With run locations (`places`), `where` is their list whenever
 * there is a place besides Otterflo cloud, and every place on the person's own plan (a Mac, their
 * server, their cloud machine) drops the model and budget rows.
 */
export function pickerRows(
  state: PickerState,
  agents: readonly PickerAgent[],
  runners: readonly unknown[] = [],
  macs: readonly unknown[] = [],
  places: PlaceChoices | null = null,
): { settings: boolean; model: boolean; effort: boolean; where: boolean; runsOn: boolean; budget: boolean } {
  const agent = agents.find((candidate) => candidate.id === state.agentId);
  if (!agent || agent.kind === "mcp") return { settings: false, model: false, effort: false, where: false, runsOn: false, budget: false };
  // Effort is the built-in agent's (contracts/model-routing.md); a place on the person's own plan drops it, as it drops the model.
  const builtIn = agent.kind === "builtin";
  if (places) {
    const own = ownPlan(settlePlace(places, state.place));
    return { settings: true, model: agent.models.length > 0 && !own, effort: builtIn && !own, where: showsPlaces(places), runsOn: false, budget: !own };
  }
  const onMac = Boolean(macIdOf(state.where));
  const mac = runsOnMac(agent) && macs.length > 0;
  return {
    settings: true,
    model: agent.models.length > 0 && !onMac,
    effort: builtIn && !onMac,
    where: runners.length > 0,
    runsOn: runners.length === 0 && mac,
    budget: !onMac,
  };
}

/** The body of `POST /v1/tasks/:taskId/runs`. Null when nothing can start. */
export function startRunInput(state: PickerState, context: PickerContext): StartRunInput | null {
  const agent = context.agents.find((candidate) => candidate.id === state.agentId);
  if (!startable(agent)) return null;
  const model = agent.models.find((choice) => choice.key === state.modelKey);
  const placed = pickerPlace(state, context);
  if (agent.models.length > 0 && !model && !(placed ? ownPlan(placed) : macIdOf(state.where))) return null;
  const budget = context.budgets.find((choice) => choice.key === state.budgetKey);
  if (placed) {
    const mode = clampMode(state.mode, context.maxRunMode);
    // A place on the person's own plan: their CLI picks the model, and no budget applies (contracts/run-locations.md).
    if (ownPlan(placed)) return { agent: agent.id, where: placed as Exclude<PlaceWhere, "auto" | "cloud">, mode };
    // Otterflo cloud as before; Automatic (`auto`) and a team server by name as they are.
    const where = placed === "cloud" ? (agent.kind === "coding" ? "docker" : undefined) : placed;
    return {
      agent: agent.id,
      ...(model ? { model: { provider: model.provider, id: model.id } } : {}),
      ...effortOf(state, agent),
      ...(where ? { where } : {}),
      ...(budget ? { budget: { maxCostCents: budget.maxCostCents, maxMinutes: budget.maxMinutes } } : {}),
      mode,
      ...(state.planFirst ? { planFirst: true } : {}),
    };
  }
  // A person's own Mac runs Claude Code on their plan: no model, no budget (contracts/remote-runners.md).
  if (macIdOf(state.where)) return { agent: agent.id, where: state.where as `mac:${string}`, mode: clampMode(state.mode, context.maxRunMode) };
  // A runner takes any agent; the cloud's Docker sandboxes are named for coding agents only.
  const where = runnerIdOf(state.where) ? state.where : agent.kind === "coding" ? "docker" : undefined;
  return {
    agent: agent.id,
    ...(model ? { model: { provider: model.provider, id: model.id } } : {}),
    ...effortOf(state, agent),
    ...(where ? { where } : {}),
    ...(budget ? { budget: { maxCostCents: budget.maxCostCents, maxMinutes: budget.maxMinutes } } : {}),
    mode: clampMode(state.mode, context.maxRunMode),
    ...(state.planFirst ? { planFirst: true } : {}),
  };
}

/** The effort a run starts with: the one picked, for the built-in agent only; else the API's defaults. */
function effortOf(state: Pick<PickerState, "effort">, agent: PickerAgent): { effort?: Effort } {
  return state.effort && agent.kind === "builtin" ? { effort: state.effort } : {};
}

/**
 * Plan first (contracts/agent-runs.md, "Plan first") can't run where this run goes: a place on the
 * person's own plan (their Mac, server or cloud machine), which the API refuses. `startRunInput`
 * leaves it out there, and the picker shows it off.
 */
export function planFirstOff(state: Pick<PickerState, "where" | "place">, context: Pick<PickerContext, "places">): boolean {
  const placed = pickerPlace(state, context);
  return placed ? ownPlan(placed) : Boolean(macIdOf(state.where));
}

/**
 * The change that hands a task to an assistant. It holds the agent's registry id, which is the id
 * an MCP client acts as when the registry knows it, so `next_task` gives the task to that client.
 * Null for agents that run.
 */
export function assignInput(agent: PickerAgent | undefined): { assignee: string } | null {
  return agent?.kind === "mcp" && agent.available ? { assignee: `agent:${agent.id}` } : null;
}
