/**
 * What the spend screens read and change (contracts/spend.md): monthly budgets, the month's
 * usage and the prices of OpenAI-compatible models. The single-run caps by role are part of the
 * agent settings (features/settings/api.ts). Everything is read through a parser, so a field the
 * API leaves out shows as nothing rather than as a made-up number.
 */
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { refreshRoleOnForbidden } from "@/features/settings/api";

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;

// Types -----------------------------------------------------------------------------------

export type BudgetScope = "workspace" | "team" | "person";

export interface PersonRef {
  userId: string;
  name: string;
}

export interface Budget {
  id: string;
  scope: BudgetScope;
  team: { id: string; name: string } | null;
  person: PersonRef | null;
  /** How messages name it: the workspace's, the team's or the person's name. */
  name: string;
  /** The monthly limit that was set, in cents. */
  limitCents: number;
  /** What "Raise the budget" added for `month` only, on top of `limitCents`. */
  raisedCents: number;
  /** `2026-11`. */
  month: string;
  /** Spent in the month (hundredths of a cent). */
  spentCents: number;
  /** Borrowed by runs going now, not spent yet. */
  heldCents: number;
  /** Spent over the month's limit, rounded down. */
  percent: number;
  updatedAt: string | null;
  updatedBy: PersonRef | null;
}

export interface BudgetList {
  month: string;
  budgets: Budget[];
}

export interface SetBudgetInput {
  scope: BudgetScope;
  teamId?: string;
  userId?: string;
  limitCents: number;
}

export interface UsageTotals {
  costCents: number;
  heldCents: number;
  inputTokens: number;
  outputTokens: number;
  runs: number;
  /** Runs whose model had no price: they add 0 to `costCents`. */
  unpricedRuns: number;
}

interface UsageCounts {
  costCents: number;
  inputTokens: number;
  outputTokens: number;
  runs: number;
}

export interface TeamUsage extends UsageCounts {
  /** Null for runs that charge no team (chat runs). */
  team: { id: string; name: string } | null;
}

export interface PersonUsage extends UsageCounts {
  person: PersonRef;
}

export interface AgentUsage extends UsageCounts {
  agent: { id: string; name: string };
}

export interface ModelUsage extends UsageCounts {
  model: { provider: string; id: string };
}

export interface UsageRun {
  runId: string;
  /** `fix`: Fix with agent's run on one file (contracts/agent-runs.md, "Fix with agent"). */
  kind: "chat" | "task" | "fix";
  /** Null for someone else's chat run (`contentHidden`). */
  chatId: string | null;
  taskId: string | null;
  agent: { id: string; name: string };
  model: { provider: string; id: string };
  person: PersonRef;
  team: { id: string; name: string } | null;
  status: string;
  costCents: number;
  inputTokens: number;
  outputTokens: number;
  createdAt: string;
  /** Someone else's chat run: an owner or admin sees what it cost, not its chat. */
  contentHidden: boolean;
  /** How many runs its tree started: the agents it started, their retries and follow-ups (contracts/spend.md, "Usage"). 0 for most runs. */
  helpers: number;
  /** What it and every run its tree started cost, whatever month each started in; its own `costCents` when it started none. */
  treeCostCents: number;
}

export interface Usage {
  month: string;
  /** `own`: a member sees only their own runs. */
  scope: "workspace" | "own";
  totals: UsageTotals;
  byTeam: TeamUsage[];
  byPerson: PersonUsage[];
  byAgent: AgentUsage[];
  byModel: ModelUsage[];
  topRuns: UsageRun[];
  /** While the deployment includes models: the workspace's included allowance this month (contracts/spend.md). */
  included?: { allowanceCents: number; spentCents: number; heldCents: number } | null;
  /** Search answers this month (contracts/spend.md, "Search answers"): their cost is in the totals and `byPerson`, never in runs. */
  answers: { count: number; costCents: number; heldCents: number; inputTokens: number; outputTokens: number };
  /** Images agents made (generate_image, contracts/spend.md, "Images"): in the total, never in runs. Older servers leave it out. */
  images?: { count: number; costCents: number; heldCents: number; inputTokens: number; outputTokens: number };
  /**
   * Dictation's transcriptions this month (contracts/spend.md, "Dictation"): in the total and `byPerson`, never in
   * runs. `seconds` of audio. Older servers leave it out.
   */
  dictation?: { count: number; costCents: number; heldCents: number; seconds: number };
}

export interface ModelPrice {
  id: string;
  provider: string;
  model: string;
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
  cachedInputUsdPerMTok: number | null;
  updatedAt: string | null;
  updatedBy: PersonRef | null;
}

export interface SetModelPriceInput {
  provider: "openai-compatible";
  model: string;
  inputUsdPerMTok: number;
  outputUsdPerMTok: number;
  cachedInputUsdPerMTok?: number | null;
}

// Parsers ---------------------------------------------------------------------------------

type Data = Record<string, unknown>;
const obj = (value: unknown): Data | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Data) : null);
const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function personRef(value: unknown): PersonRef | null {
  const data = obj(value);
  const userId = str(data?.userId);
  return userId ? { userId, name: str(data?.name) ?? "Former member" } : null;
}

function idName(value: unknown): { id: string; name: string } | null {
  const data = obj(value);
  const id = str(data?.id);
  return id ? { id, name: str(data?.name) ?? id } : null;
}

const SCOPES: readonly BudgetScope[] = ["workspace", "team", "person"];

export function parseBudget(value: unknown): Budget | null {
  const data = obj(value);
  const id = str(data?.id);
  const scope = data?.scope as BudgetScope;
  if (!data || !id || !SCOPES.includes(scope)) return null;
  const limitCents = num(data.limitCents);
  const raisedCents = num(data.raisedCents);
  const spentCents = num(data.spentCents);
  const monthLimit = limitCents + raisedCents;
  return {
    id,
    scope,
    team: idName(data.team),
    person: personRef(data.person),
    name: str(data.name) ?? "",
    limitCents,
    raisedCents,
    month: str(data.month) ?? "",
    spentCents,
    heldCents: num(data.heldCents),
    percent: typeof data.percent === "number" ? data.percent : monthLimit > 0 ? Math.floor((spentCents * 100) / monthLimit) : 0,
    updatedAt: str(data.updatedAt),
    updatedBy: personRef(data.updatedBy),
  };
}

export function parseBudgetList(value: unknown): BudgetList {
  const data = obj(value);
  return {
    month: str(data?.month) ?? "",
    budgets: list(data?.budgets)
      .map(parseBudget)
      .filter((budget): budget is Budget => budget !== null),
  };
}

function counts(data: Data): UsageCounts {
  return { costCents: num(data.costCents), inputTokens: num(data.inputTokens), outputTokens: num(data.outputTokens), runs: num(data.runs) };
}

function groups<T>(value: unknown, read: (data: Data) => T | null): T[] {
  return list(value)
    .map((entry) => {
      const data = obj(entry);
      return data ? read(data) : null;
    })
    .filter((entry): entry is T => entry !== null);
}

export function parseUsage(value: unknown): Usage {
  const data = obj(value) ?? {};
  const totals = obj(data.totals) ?? {};
  return {
    month: str(data.month) ?? "",
    scope: data.scope === "own" ? "own" : "workspace",
    totals: { ...counts(totals), heldCents: num(totals.heldCents), unpricedRuns: num(totals.unpricedRuns) },
    byTeam: groups(data.byTeam, (group) => ({ ...counts(group), team: idName(group.team) })),
    byPerson: groups(data.byPerson, (group) => {
      const person = personRef(group.person);
      return person ? { ...counts(group), person } : null;
    }),
    byAgent: groups(data.byAgent, (group) => {
      const agent = idName(group.agent);
      return agent ? { ...counts(group), agent } : null;
    }),
    byModel: groups(data.byModel, (group) => {
      const model = obj(group.model);
      const id = str(model?.id);
      return id ? { ...counts(group), model: { provider: str(model?.provider) ?? "", id } } : null;
    }),
    topRuns: groups(data.topRuns, (run) => {
      const runId = str(run.runId);
      const person = personRef(run.person);
      if (!runId || !person) return null;
      const model = obj(run.model);
      return {
        runId,
        kind: run.kind === "task" || run.kind === "fix" ? run.kind : "chat",
        chatId: str(run.chatId),
        taskId: str(run.taskId),
        agent: idName(run.agent) ?? { id: "", name: "Agent" },
        model: { provider: str(model?.provider) ?? "", id: str(model?.id) ?? "" },
        person,
        team: idName(run.team),
        status: str(run.status) ?? "finished",
        costCents: num(run.costCents),
        inputTokens: num(run.inputTokens),
        outputTokens: num(run.outputTokens),
        createdAt: str(run.createdAt) ?? "",
        contentHidden: run.contentHidden === true,
        // Servers from before runs started runs send neither: a run alone.
        helpers: Math.max(0, Math.floor(num(run.helpers))),
        treeCostCents: typeof run.treeCostCents === "number" && Number.isFinite(run.treeCostCents) ? run.treeCostCents : num(run.costCents),
      } satisfies UsageRun;
    }),
    included: parseIncluded(data.included),
    answers: parseAnswers(data.answers),
    ...(obj(data.images) ? { images: parseAnswers(data.images) } : {}),
    ...(obj(data.dictation) ? { dictation: parseDictation(data.dictation) } : {}),
  };
}

/** Dictation's month (contracts/spend.md, "Dictation"). */
function parseDictation(value: unknown): NonNullable<Usage["dictation"]> {
  const data = obj(value) ?? {};
  return { count: num(data.count), costCents: num(data.costCents), heldCents: num(data.heldCents), seconds: num(data.seconds) };
}

/** Search answers' month (contracts/spend.md, "Search answers"); none from an API from before them. */
function parseAnswers(value: unknown): Usage["answers"] {
  const data = obj(value) ?? {};
  return { count: num(data.count), costCents: num(data.costCents), heldCents: num(data.heldCents), inputTokens: num(data.inputTokens), outputTokens: num(data.outputTokens) };
}

/** The included allowance (contracts/spend.md, "Included AI"), or null without included models. */
function parseIncluded(value: unknown): Usage["included"] {
  const data = obj(value);
  if (!data || typeof data.allowanceCents !== "number") return null;
  return { allowanceCents: num(data.allowanceCents), spentCents: num(data.spentCents), heldCents: num(data.heldCents) };
}

export function parseModelPrices(value: unknown): ModelPrice[] {
  return groups(value, (data) => {
    const id = str(data.id);
    const model = str(data.model);
    if (!id || !model) return null;
    return {
      id,
      provider: str(data.provider) ?? "openai-compatible",
      model,
      inputUsdPerMTok: num(data.inputUsdPerMTok),
      outputUsdPerMTok: num(data.outputUsdPerMTok),
      cachedInputUsdPerMTok: typeof data.cachedInputUsdPerMTok === "number" ? data.cachedInputUsdPerMTok : null,
      updatedAt: str(data.updatedAt),
      updatedBy: personRef(data.updatedBy),
    };
  });
}

// Queries ---------------------------------------------------------------------------------

export const spendKeys = {
  /** Everything spend reads for a workspace: invalidate it after a raise or a new budget. */
  all: (workspaceId: string) => ["workspaces", workspaceId, "spend"] as const,
  budgets: (workspaceId: string, month: string | null) => ["workspaces", workspaceId, "spend", "budgets", month ?? "current"] as const,
  usage: (workspaceId: string, month: string) => ["workspaces", workspaceId, "spend", "usage", month] as const,
  modelPrices: (workspaceId: string) => ["workspaces", workspaceId, "spend", "model-prices"] as const,
};

/** The month's budgets with their spend: every one for owners and admins, those that charge a member for them. */
export const budgetsQuery = (workspaceId: string, month: string | null = null) =>
  queryOptions({
    queryKey: spendKeys.budgets(workspaceId, month),
    queryFn: async () =>
      parseBudgetList(await api.request<unknown>("GET", `${ws(workspaceId)}/budgets${month ? `?month=${encodeURIComponent(month)}` : ""}`)),
  });

/** What the month's runs cost: the workspace for owners and admins, their own runs for members. */
export const usageQuery = (workspaceId: string, month: string) =>
  queryOptions({
    queryKey: spendKeys.usage(workspaceId, month),
    queryFn: async () => parseUsage(await api.request<unknown>("GET", `${ws(workspaceId)}/usage?month=${encodeURIComponent(month)}`)),
  });

export const modelPricesQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: spendKeys.modelPrices(workspaceId),
    queryFn: async () => parseModelPrices(await api.request<unknown>("GET", `${ws(workspaceId)}/model-prices`)),
  });

// Mutations -------------------------------------------------------------------------------

/** Sets a scope's monthly budget, or changes its limit (owners and admins). */
export function useSetBudget(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: async (input: SetBudgetInput) => parseBudget(await api.request<unknown>("PUT", `${ws(workspaceId)}/budgets`, input)),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: spendKeys.all(workspaceId) }),
  });
}

/** Removes a monthly budget (owners and admins). */
export function useRemoveBudget(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (budgetId: string) => api.request<void>("DELETE", `${ws(workspaceId)}/budgets/${encodeURIComponent(budgetId)}`),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: spendKeys.all(workspaceId) }),
  });
}

/** Sets an OpenAI-compatible model's price, in US dollars per million tokens (owners and admins). */
export function useSetModelPrice(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (input: SetModelPriceInput) => api.request<unknown>("PUT", `${ws(workspaceId)}/model-prices`, input),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: spendKeys.modelPrices(workspaceId) }),
  });
}

/** Removes a model's price (owners and admins). */
export function useRemoveModelPrice(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    onError: (error) => refreshRoleOnForbidden(queryClient, error),
    mutationFn: (priceId: string) => api.request<void>("DELETE", `${ws(workspaceId)}/model-prices/${encodeURIComponent(priceId)}`),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: spendKeys.modelPrices(workspaceId) }),
  });
}
