import { queryOptions } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";
import type { Effort } from "@/lib/effort";
import type { BudgetScope } from "./api";
import { formatCents, monthLabel, resetsOn } from "./money";

/*
 * Asking to go over a monthly budget (contracts/spend.md, "Asking to go over"): the person whose
 * run a budget refused asks; an owner or admin answers with Allow this run, Raise the budget (for
 * this month) or Deny, and the run starts as its person. The Inbox shows both sides.
 */

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;

export type RequestStatus = "pending" | "allowed" | "raised" | "denied" | "expired";

export interface BudgetRef {
  id: string;
  scope: BudgetScope;
  name: string;
  teamId: string | null;
  userId: string | null;
}

export interface SpendRequest {
  id: string;
  status: RequestStatus;
  /** `asker`: the viewer asked. `approver`: the viewer may answer (an owner or admin). */
  role: "asker" | "approver";
  /** The budget as it stands this month; `limitCents` includes this month's raises. */
  budget: BudgetRef & { month: string; limitCents: number; raisedCents: number; spentCents: number; heldCents: number };
  /** Every budget that was spent and charged the run when its person asked, `budget` first: Allow this run goes past each. */
  budgets: BudgetRef[];
  /** The month the budget refused the run in. */
  month: string;
  askedBy: { userId: string; name: string };
  run: {
    kind: "task" | "chat";
    taskId: string | null;
    chatId: string | null;
    title: string | null;
    folder: string | null;
    agent: { id: string; name: string };
    model: { provider: string; id: string } | null;
    maxCostCents: number;
    maxMinutes: number;
    stoppedRunId: string | null;
    /** The message a chat request sends once allowed: the asker's only (null for approvers and task runs). */
    content: string | null;
  };
  /** What Allow this run lets the run go over by: its person's single-run cap. */
  allowCents: number;
  spenders: Array<{ userId: string; name: string; spentCents: number }>;
  createdAt: string;
  expiresAt: string;
  decidedBy: { userId: string; name: string } | null;
  decidedAt: string | null;
  raisedCents: number | null;
  startedRunId: string | null;
  startError: string | null;
  doneAt: string | null;
}

/** A `budget_spent` refusal the person can ask to go over (`requestable: true`). */
export interface BudgetRefusal {
  budget: BudgetRef;
  month: string;
  limitCents: number;
  spentCents: number;
  heldCents: number;
  message: string;
}

export interface RunSpendState {
  runId: string;
  kind: "task" | "chat";
  refusedBy: BudgetRef | null;
  requestable: boolean;
  request: SpendRequest | null;
}

/**
 * What a request starts once allowed: the refused start as it was sent (its model, Auto included,
 * and effort), or a stopped run, which the API carries on the same way.
 */
export type AskInput =
  | { task: { taskId: string; agent: string; model?: { provider: string; id: string }; effort?: Effort; where?: string; budget?: { maxCostCents?: number; maxMinutes?: number }; mode?: string } }
  | { chat: { chatId: string; content: string; attachments?: Array<{ nodeId: string }>; agent?: { id: string; model?: { provider: string; id: string }; effort?: Effort } } }
  | { runId: string };

export type Decision = { decision: "allow" } | { decision: "deny" } | { decision: "raise"; amountCents: number };

// Parsing -------------------------------------------------------------------------------

type Data = Record<string, unknown>;
const obj = (value: unknown): Data | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Data) : null);
const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const SCOPES: readonly BudgetScope[] = ["workspace", "team", "person"];
const STATUSES: readonly RequestStatus[] = ["pending", "allowed", "raised", "denied", "expired"];

function budgetRef(value: unknown): BudgetRef | null {
  const data = obj(value);
  const id = str(data?.id);
  const scope = data?.scope as BudgetScope;
  if (!data || !id || !SCOPES.includes(scope)) return null;
  return { id, scope, name: str(data.name) ?? "", teamId: str(data.teamId), userId: str(data.userId) };
}

function person(value: unknown): { userId: string; name: string } | null {
  const data = obj(value);
  const userId = str(data?.userId);
  return userId ? { userId, name: str(data?.name) ?? "Former member" } : null;
}

export function parseSpendRequest(value: unknown): SpendRequest | null {
  const data = obj(value);
  const id = str(data?.id);
  const budget = budgetRef(data?.budget);
  const run = obj(data?.run);
  const askedBy = person(data?.askedBy);
  if (!data || !id || !budget || !run || !askedBy) return null;
  const b = obj(data.budget)!;
  const agent = obj(run.agent);
  const model = obj(run.model);
  return {
    id,
    status: STATUSES.includes(data.status as RequestStatus) ? (data.status as RequestStatus) : "pending",
    role: data.role === "asker" ? "asker" : "approver",
    budget: { ...budget, month: str(b.month) ?? "", limitCents: num(b.limitCents), raisedCents: num(b.raisedCents), spentCents: num(b.spentCents), heldCents: num(b.heldCents) },
    budgets: Array.isArray(data.budgets) ? data.budgets.map(budgetRef).filter((ref): ref is BudgetRef => ref !== null) : [budget],
    month: str(data.month) ?? "",
    askedBy,
    run: {
      kind: run.kind === "chat" ? "chat" : "task",
      taskId: str(run.taskId),
      chatId: str(run.chatId),
      title: str(run.title),
      folder: str(run.folder),
      agent: { id: str(agent?.id) ?? "", name: str(agent?.name) ?? str(agent?.id) ?? "The agent" },
      model: model && str(model.provider) && str(model.id) ? { provider: str(model.provider)!, id: str(model.id)! } : null,
      maxCostCents: num(run.maxCostCents),
      maxMinutes: num(run.maxMinutes),
      stoppedRunId: str(run.stoppedRunId),
      content: str(run.content),
    },
    allowCents: num(data.allowCents),
    spenders: (Array.isArray(data.spenders) ? data.spenders : [])
      .map((entry) => {
        const spender = person(entry);
        return spender ? { ...spender, spentCents: num(obj(entry)?.spentCents) } : null;
      })
      .filter((entry): entry is { userId: string; name: string; spentCents: number } => entry !== null),
    createdAt: str(data.createdAt) ?? "",
    expiresAt: str(data.expiresAt) ?? "",
    decidedBy: person(data.decidedBy),
    decidedAt: str(data.decidedAt),
    raisedCents: typeof data.raisedCents === "number" ? data.raisedCents : null,
    startedRunId: str(data.startedRunId),
    startError: str(data.startError),
    doneAt: str(data.doneAt),
  };
}

export function parseSpendRequests(value: unknown): SpendRequest[] {
  return (Array.isArray(value) ? value : []).map(parseSpendRequest).filter((request): request is SpendRequest => request !== null);
}

/** The refusal in a failed start, when the person can ask to go over it. */
export function budgetRefusal(error: unknown): BudgetRefusal | null {
  if (!isApiError(error, "budget_spent")) return null;
  const detail = obj(obj(error.body)?.error);
  const budget = budgetRef(detail?.budget);
  if (!detail || !budget || detail.requestable !== true) return null;
  return {
    budget,
    month: str(detail.month) ?? "",
    limitCents: num(detail.limitCents),
    spentCents: num(detail.spentCents),
    heldCents: num(detail.heldCents),
    message: error.message,
  };
}

export function parseRunSpendState(value: unknown): RunSpendState | null {
  const data = obj(value);
  const runId = str(data?.runId);
  if (!data || !runId) return null;
  return {
    runId,
    kind: data.kind === "chat" ? "chat" : "task",
    refusedBy: budgetRef(data.refusedBy),
    requestable: data.requestable === true,
    request: data.request ? parseSpendRequest(data.request) : null,
  };
}

// Words ---------------------------------------------------------------------------------

const SCOPE_LABELS: Record<BudgetScope, string> = { workspace: "Workspace budget", team: "Team budget", person: "Personal budget" };

/** The chip on a refusal: "Team budget". */
export function scopeLabel(scope: BudgetScope): string {
  return SCOPE_LABELS[scope];
}

/** "Marketing's", "Dana Brooks'", "the Acme Software workspace's". */
export function possessive(budget: Pick<BudgetRef, "name" | "scope">): string {
  if (budget.scope === "workspace") return `the ${budget.name} workspace's`;
  return /s$/i.test(budget.name) ? `${budget.name}'` : `${budget.name}'s`;
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * possessive() for the person a refusal is shown to. A refusal reaches the run's own person, and a
 * person budget only charges that person's runs, so a person budget is always theirs: "your".
 */
export function askerPossessive(budget: Pick<BudgetRef, "name" | "scope">): string {
  return budget.scope === "person" ? "your" : possessive(budget);
}

/** The refusal's heading: "Marketing's November budget is spent", "Your November budget is spent". */
export function refusalTitle(refusal: Pick<BudgetRefusal, "budget" | "month">): string {
  return `${capitalize(askerPossessive(refusal.budget))} ${monthLabel(refusal.month)} budget is spent`;
}

/** Who a refused run belongs with: "New runs in Marketing", "Your new runs", "New runs". */
function newRuns(budget: BudgetRef): string {
  if (budget.scope === "team") return `New runs in ${budget.name}`;
  if (budget.scope === "person") return "Your new runs";
  return "New runs";
}

/** "$600.00 of $600. New runs in Marketing can't start until it resets on Dec 1, or an owner or admin lets one through." */
export function refusalDetail(refusal: Pick<BudgetRefusal, "budget" | "month" | "limitCents" | "spentCents">): string {
  const spent = `${formatCents(refusal.spentCents)} of ${formatCents(refusal.limitCents, { whole: true })}.`;
  return `${spent} ${newRuns(refusal.budget)} can't start until it resets on ${resetsOn(refusal.month)}, or an owner or admin lets one through.`;
}

/** The approver's heading: "Marketing reached its November budget". */
export function requestTitle(request: SpendRequest): string {
  const name = request.budget.scope === "workspace" ? "The workspace" : request.budget.name;
  return `${name} reached ${request.budget.scope === "person" ? "their" : "its"} ${monthLabel(request.month)} budget`;
}

/** Days left in a month (UTC), counting today: "7 days left". */
export function daysLeft(month: string, now: Date = new Date()): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return "";
  const end = Date.UTC(Number(match[1]), Number(match[2]), 1);
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const days = Math.max(0, Math.ceil((end - today) / 86_400_000));
  return days === 1 ? "1 day left" : `${days} days left`;
}

/** "Up to $5 · 30 min". */
export function runLimits(run: Pick<SpendRequest["run"], "maxCostCents" | "maxMinutes">): string {
  const minutes = run.maxMinutes >= 60 && run.maxMinutes % 60 === 0 ? `${run.maxMinutes / 60} h` : `${run.maxMinutes} min`;
  return `Up to ${formatCents(run.maxCostCents, { whole: true })} · ${minutes}`;
}

/** The line under the approver's buttons: how far Allow this run lets the run go, and past which budgets. */
export function allowNote(request: SpendRequest): string {
  const first = request.askedBy.name.split(/\s+/)[0];
  const cap = formatCents(request.allowCents, { whole: true });
  if (request.budgets.length > 1) {
    const names = request.budgets.map((budget) => (budget.scope === "workspace" ? "the workspace's" : possessive(budget)));
    const list = `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
    return `Allow this run lets ${first}'s one run go up to ${cap} past ${list} budgets. Everyone else stays refused.`;
  }
  return `Allow this run lets ${first}'s one run go up to ${cap} over. Everyone else stays refused.`;
}

/** What the asker reads once it is answered: "Dana allowed your run", "Alex raised Marketing's budget by $100". */
export function outcomeTitle(request: SpendRequest): string {
  const by = request.decidedBy?.name.split(/\s+/)[0] ?? "An owner";
  const what = request.run.stoppedRunId ? "your run to carry on" : "your run";
  switch (request.status) {
    case "allowed":
      return `${by} allowed ${what}`;
    case "raised":
      return `${by} raised ${possessive(request.budget)} budget by ${formatCents(request.raisedCents ?? 0, { whole: true })}`;
    case "denied":
      return `${by} didn't let ${what} go over ${possessive(request.budget)} budget`;
    case "expired":
      return `Your request to go over ${possessive(request.budget)} budget expired`;
    default:
      return `Asked to go over ${possessive(request.budget)} budget`;
  }
}

/** The run a request is about: "MKT-15 Finish the pricing FAQ", the chat's title, or "A chat run". */
export function runLabel(run: SpendRequest["run"]): string {
  if (run.kind === "task") return [run.taskId, run.title].filter(Boolean).join(" ");
  return run.title ?? (run.chatId ? "New chat" : "A chat run");
}

/** A refused chat message its person asked to go over a budget for, as the chat shows it above the composer. */
export interface ChatAsk {
  requestId: string;
  content: string;
  /** `waiting` for an answer; `not_sent` once denied, expired, or raised without the run starting. */
  state: "waiting" | "not_sent";
  /** Why it wasn't sent: "Dana didn't let it go over Marketing's budget". */
  reason: string | null;
}

/**
 * The person's asks in one chat, oldest first, from their open requests (the Inbox's list): what
 * waits for an answer, and what wasn't sent, until they take it back or mark it done. One that
 * was sent is in the chat itself, and one that carries on a stopped run shows under that run.
 */
export function chatAsks(requests: readonly SpendRequest[], chatId: string | null | undefined): ChatAsk[] {
  if (!chatId) return [];
  return requests
    .filter((request) => request.role === "asker" && request.run.kind === "chat" && request.run.chatId === chatId && !request.run.stoppedRunId && !request.doneAt)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .flatMap((request): ChatAsk[] => {
      const content = request.run.content;
      if (!content) return [];
      if (request.status === "pending") return [{ requestId: request.id, content, state: "waiting", reason: null }];
      if (request.startedRunId) return [];
      const by = request.decidedBy?.name.split(/\s+/)[0] ?? "An owner";
      const reason =
        request.status === "denied"
          ? `${by} didn't let it go over ${askerPossessive(request.budget)} budget`
          : request.status === "expired"
            ? "Nobody answered within 7 days"
            : `${by} raised the budget, but it couldn't start${request.startError ? `: ${request.startError}` : ""}`;
      return [{ requestId: request.id, content, state: "not_sent", reason }];
    });
}

/**
 * Whether the request that came back carries the message just asked about. Asking again in a chat
 * while an earlier request waits answers that one, with its own message. A server that doesn't
 * say (`content` null) is taken at its word.
 */
export function carriesMessage(request: Pick<SpendRequest, "run">, content: string): boolean {
  return request.run.content === null || request.run.content.trim() === content.trim();
}

/** The open list with a request that just came back in it, for the screens that show it at once. */
export function withRequest(list: readonly SpendRequest[] | undefined, request: SpendRequest): SpendRequest[] | undefined {
  if (!list) return list;
  return list.some((item) => item.id === request.id) ? list.map((item) => (item.id === request.id ? request : item)) : [request, ...list];
}

/**
 * Suggested raises for a month's limit, as the board offers them: about a sixth, about two
 * fifths, and the limit again, each rounded to a plain amount ($100, $250, $600 for $600).
 */
export function raiseSteps(limitCents: number): number[] {
  const dollars = Math.max(1, limitCents / 100);
  const steps = [plain(dollars * 0.15), plain(dollars * 0.4), Math.round(dollars)];
  return [...new Set(steps.filter((step) => step >= 1))].sort((a, b) => a - b).map((step) => step * 100);
}

/** The nearest of 1, 2, 2.5 and 5 times a power of ten, at least 1. */
function plain(value: number): number {
  if (value <= 1) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  const candidates = [1, 2, 2.5, 5, 10].map((step) => step * power);
  return candidates.reduce((best, step) => (Math.abs(step - value) < Math.abs(best - value) ? step : best), candidates[0]!);
}

// Queries -------------------------------------------------------------------------------

export const spendRequestKeys = {
  all: (workspaceId: string) => ["workspaces", workspaceId, "spend-requests"] as const,
  inbox: (workspaceId: string, status: "open" | "handled" | "all", since: string | null) =>
    ["workspaces", workspaceId, "spend-requests", "inbox", status, since ?? "all"] as const,
  run: (workspaceId: string, runId: string) => ["workspaces", workspaceId, "spend-requests", "run", runId] as const,
};

export const spendRequestsApi = {
  ask: async (workspaceId: string, input: AskInput): Promise<SpendRequest> => {
    const request = parseSpendRequest(await api.request<unknown>("POST", `${ws(workspaceId)}/spend/requests`, input));
    if (!request) throw new Error("The request came back in a shape this app doesn't know.");
    return request;
  },
  decide: async (workspaceId: string, requestId: string, decision: Decision): Promise<SpendRequest | null> =>
    parseSpendRequest(await api.request<unknown>("POST", `${ws(workspaceId)}/spend/requests/${encodeURIComponent(requestId)}/decision`, decision)),
  inbox: async (workspaceId: string, query: { status: "open" | "handled" | "all"; since?: string | null }): Promise<SpendRequest[]> => {
    const params = new URLSearchParams({ status: query.status });
    if (query.since) params.set("since", query.since);
    return parseSpendRequests(await api.request<unknown>("GET", `${ws(workspaceId)}/inbox/spend-requests?${params}`));
  },
  markDone: async (workspaceId: string, which: { requestIds: string[] } | { all: true }): Promise<string[]> => {
    const answer = await api.request<{ requestIds?: unknown }>("POST", `${ws(workspaceId)}/inbox/spend-requests/done`, which);
    return Array.isArray(answer?.requestIds) ? answer.requestIds.filter((id): id is string => typeof id === "string") : [];
  },
  runState: async (workspaceId: string, runId: string): Promise<RunSpendState | null> =>
    parseRunSpendState(await api.request<unknown>("GET", `${ws(workspaceId)}/spend/runs/${encodeURIComponent(runId)}`)),
  raise: (workspaceId: string, budgetId: string, amountCents: number) =>
    api.request<unknown>("POST", `${ws(workspaceId)}/budgets/${encodeURIComponent(budgetId)}/raise`, { amountCents }),
};

export function spendInboxQuery(workspaceId: string, status: "open" | "handled" | "all", since: string | null = null) {
  return queryOptions({
    queryKey: spendRequestKeys.inbox(workspaceId, status, since),
    queryFn: () => spendRequestsApi.inbox(workspaceId, { status, since }),
  });
}

export function runSpendQuery(workspaceId: string, runId: string) {
  return queryOptions({
    queryKey: spendRequestKeys.run(workspaceId, runId),
    queryFn: () => spendRequestsApi.runState(workspaceId, runId),
    retry: false,
    staleTime: 15_000,
  });
}

/** A stopped run's summary says when a budget stopped it ("Stopped: Marketing's budget for November is spent."). */
export function stoppedByBudget(summary: string | null | undefined): boolean {
  return Boolean(summary && /budget/i.test(summary) && /^stopped/i.test(summary.trim()));
}
