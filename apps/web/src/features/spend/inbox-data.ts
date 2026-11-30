import { queryOptions } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { BudgetScope } from "./api";
import type { BudgetRef, SpendRequest } from "./requests";

/*
 * Spend's Inbox items (contracts/product-api.md, "Inbox"): a budget's 80% and 100% items for owners
 * and admins (`budget_warning`, `budget_spent`), requests to go over a budget they can answer
 * (`spend_request`), and each person's own requests once answered (`spend_outcome`).
 */

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;

export interface BudgetNotice {
  id: string;
  kind: "budget_warning" | "budget_spent";
  budget: BudgetRef;
  month: string;
  limitCents: number;
  spentCents: number;
  createdAt: string;
  doneAt: string | null;
}

export type SpendInboxItem =
  | { kind: "spend_request"; key: string; at: string; request: SpendRequest }
  | { kind: "spend_outcome"; key: string; at: string; request: SpendRequest }
  | { kind: "budget_notice"; key: string; at: string; notice: BudgetNotice };

type Data = Record<string, unknown>;
const obj = (value: unknown): Data | null => (value && typeof value === "object" && !Array.isArray(value) ? (value as Data) : null);
const str = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const SCOPES: readonly BudgetScope[] = ["workspace", "team", "person"];

export function parseBudgetNotices(value: unknown): BudgetNotice[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry): BudgetNotice[] => {
    const data = obj(entry);
    const budget = obj(data?.budget);
    const id = str(data?.id);
    const budgetId = str(budget?.id);
    const scope = budget?.scope as BudgetScope;
    if (!data || !id || !budget || !budgetId || !SCOPES.includes(scope)) return [];
    return [
      {
        id,
        kind: data.kind === "budget_warning" ? "budget_warning" : "budget_spent",
        budget: { id: budgetId, scope, name: str(budget.name) ?? "", teamId: str(budget.teamId), userId: str(budget.userId) },
        month: str(data.month) ?? "",
        limitCents: num(data.limitCents),
        spentCents: num(data.spentCents),
        createdAt: str(data.createdAt) ?? "",
        doneAt: str(data.doneAt),
      },
    ];
  });
}

export const budgetNoticesApi = {
  list: async (workspaceId: string, query: { status: "open" | "handled" | "all"; since?: string | null }): Promise<BudgetNotice[]> => {
    const params = new URLSearchParams({ status: query.status });
    if (query.since) params.set("since", query.since);
    return parseBudgetNotices(await api.request<unknown>("GET", `${ws(workspaceId)}/inbox/budgets?${params}`));
  },
  markDone: (workspaceId: string, noticeIds: string[]) => api.request<unknown>("POST", `${ws(workspaceId)}/inbox/budgets/done`, { noticeIds }),
};

export const budgetNoticeKeys = {
  list: (workspaceId: string, status: "open" | "handled" | "all", since: string | null) =>
    ["workspaces", workspaceId, "spend-requests", "notices", status, since ?? "all"] as const,
};

export function budgetNoticesQuery(workspaceId: string, status: "open" | "handled" | "all", since: string | null = null) {
  return queryOptions({
    queryKey: budgetNoticeKeys.list(workspaceId, status, since),
    queryFn: () => budgetNoticesApi.list(workspaceId, { status, since }),
  });
}

/**
 * Puts spend's items in the Inbox's two lists. Needs you: requests the viewer can answer, their
 * own answered requests not marked done, and open budget items, except a budget's item while a
 * request about the same budget waits (the request's card shows the budget). Handled: requests
 * they answered, outcomes and budget items they marked done. Their own pending requests wait on
 * others, so neither list has them. Each list is newest first, without repeats.
 */
export function spendInboxItems(input: { requests: readonly SpendRequest[]; notices: readonly BudgetNotice[] }): {
  needsYou: SpendInboxItem[];
  handled: SpendInboxItem[];
} {
  const needsYou = new Map<string, SpendInboxItem>();
  const handled = new Map<string, SpendInboxItem>();
  const asked = new Set<string>();
  for (const request of input.requests) {
    if (request.role === "approver") {
      if (request.status === "pending") {
        needsYou.set(`spend_request:${request.id}`, { kind: "spend_request", key: `spend_request:${request.id}`, at: request.createdAt, request });
        asked.add(request.budget.id);
      } else if (request.decidedAt) {
        handled.set(`spend_request:${request.id}`, { kind: "spend_request", key: `spend_request:${request.id}`, at: request.decidedAt, request });
      }
    } else if (request.status !== "pending") {
      const item: SpendInboxItem = { kind: "spend_outcome", key: `spend_outcome:${request.id}`, at: request.doneAt ?? request.decidedAt ?? request.expiresAt, request };
      (request.doneAt ? handled : needsYou).set(item.key, item);
    }
  }
  for (const notice of input.notices) {
    const item: SpendInboxItem = { kind: "budget_notice", key: `budget_notice:${notice.id}`, at: notice.doneAt ?? notice.createdAt, notice };
    if (notice.doneAt) handled.set(item.key, item);
    else if (!asked.has(notice.budget.id)) needsYou.set(item.key, item);
  }
  const newestFirst = (a: SpendInboxItem, b: SpendInboxItem) => b.at.localeCompare(a.at);
  return { needsYou: [...needsYou.values()].sort(newestFirst), handled: [...handled.values()].sort(newestFirst) };
}

/** The open budget items a request's answer covers: the same budget's, for the month it asked in. */
export function noticesCoveredBy(request: Pick<SpendRequest, "budget" | "month">, notices: readonly BudgetNotice[]): string[] {
  return notices.filter((notice) => !notice.doneAt && notice.budget.id === request.budget.id && notice.month === request.month).map((notice) => notice.id);
}
