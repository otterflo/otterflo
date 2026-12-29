/**
 * A hosted workspace's billing through the product API (contracts/product-api.md, "Billing
 * (hosted)" and "A workspace's plan and features"): the plans, the workspace's billing, Checkout,
 * plan changes, the Customer Portal, credit (top-ups, auto top-up, the ledger) and invoices.
 * Every route but the plan answers `404 not_found` off hosted.
 */
import { infiniteQueryOptions, queryOptions, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { saveAtOnce } from "@/features/settings/api";
import { nextLedgerCursor } from "./format";
import type {
  BuyablePlanId,
  CheckoutInput,
  CheckoutSession,
  CreditLedgerPage,
  Interval,
  Invoice,
  Plans,
  TopUpResult,
  WorkspaceBilling,
  WorkspacePlan,
} from "./types";

/** What a request needs: the app's client by default, a fake in tests. */
export type Requester = <T>(method: string, path: string, body?: unknown, options?: { headers?: Record<string, string> }) => Promise<T>;

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;
const billing = (workspaceId: string) => `${ws(workspaceId)}/billing`;

export function createBillingApi(request: Requester) {
  return {
    plans: () => request<Plans>("GET", "/v1/billing/plans"),
    billing: (workspaceId: string) => request<WorkspaceBilling>("GET", billing(workspaceId)),
    /** Owners. A first subscription, or credit paid on Stripe's page: send the browser to `url`. */
    checkout: (workspaceId: string, input: CheckoutInput) => request<CheckoutSession>("POST", `${billing(workspaceId)}/checkout`, input),
    /** Owners. Higher: now; lower, Free or annual to monthly: at the period's end. The current plan clears a scheduled change. */
    setPlan: (workspaceId: string, plan: BuyablePlanId, interval: Interval | null) =>
      request<WorkspaceBilling>("PUT", `${billing(workspaceId)}/plan`, { plan, interval }),
    /** Owners. Stripe's Customer Portal: the card, billing details and invoices. */
    portal: (workspaceId: string) => request<{ url: string }>("POST", `${billing(workspaceId)}/portal`),
    /** Owners. Paid on the saved card; a repeat with the same key answers the first answer. */
    topUp: (workspaceId: string, blocks: number, idempotencyKey: string) =>
      request<TopUpResult>("POST", `${billing(workspaceId)}/credit/top-ups`, { blocks }, { headers: { "Idempotency-Key": idempotencyKey } }),
    /** Owners. */
    setAutoTopUp: (workspaceId: string, on: boolean) => request<WorkspaceBilling>("PUT", `${billing(workspaceId)}/credit/auto-top-up`, { on }),
    /** Newest first. `before`: the last page's `next`. */
    ledger: (workspaceId: string, page: { before?: string | null; limit?: number } = {}) => {
      const params = new URLSearchParams();
      if (page.before) params.set("before", page.before);
      if (page.limit) params.set("limit", String(page.limit));
      const query = params.toString();
      return request<CreditLedgerPage>("GET", `${billing(workspaceId)}/credit/ledger${query ? `?${query}` : ""}`);
    },
    invoices: (workspaceId: string, limit?: number) =>
      request<{ invoices: Invoice[] }>("GET", `${billing(workspaceId)}/invoices${limit ? `?limit=${limit}` : ""}`),
    /** Members. Every server answers it: hosted, linked self-hosted or unlinked. */
    plan: (workspaceId: string) => request<WorkspacePlan>("GET", `${ws(workspaceId)}/plan`),
  };
}

export const billingApi = createBillingApi((method, path, body, options) => api.request(method, path, body, options));

export const billingKeys = {
  plans: ["billing", "plans"] as const,
  all: (workspaceId: string) => ["workspaces", workspaceId, "billing"] as const,
  billing: (workspaceId: string) => [...billingKeys.all(workspaceId), "view"] as const,
  ledger: (workspaceId: string) => [...billingKeys.all(workspaceId), "ledger"] as const,
  invoices: (workspaceId: string) => [...billingKeys.all(workspaceId), "invoices"] as const,
  plan: (workspaceId: string) => ["workspaces", workspaceId, "plan"] as const,
};

/** A page of the ledger. */
export const LEDGER_PAGE = 20;

export const plansQuery = () => queryOptions({ queryKey: billingKeys.plans, queryFn: () => billingApi.plans(), staleTime: 5 * 60_000 });

/** Read again on focus: a payment, a webhook or another owner changes it from elsewhere. */
export const billingQuery = (workspaceId: string) =>
  queryOptions({ queryKey: billingKeys.billing(workspaceId), queryFn: () => billingApi.billing(workspaceId), staleTime: 15_000, refetchOnWindowFocus: true });

export const ledgerQuery = (workspaceId: string) =>
  infiniteQueryOptions({
    queryKey: billingKeys.ledger(workspaceId),
    queryFn: ({ pageParam }) => billingApi.ledger(workspaceId, { before: pageParam, limit: LEDGER_PAGE }),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => nextLedgerCursor(page),
    staleTime: 15_000,
  });

export const invoicesQuery = (workspaceId: string) =>
  queryOptions({ queryKey: billingKeys.invoices(workspaceId), queryFn: () => billingApi.invoices(workspaceId), staleTime: 60_000 });

/** The workspace's plan and features, for `useFeature`. */
export const workspacePlanQuery = (workspaceId: string) =>
  queryOptions({ queryKey: billingKeys.plan(workspaceId), queryFn: () => billingApi.plan(workspaceId), staleTime: 60_000 });

/** After anything that changes billing: the view, the ledger, the invoices and the plan's features. */
export function invalidateBilling(queryClient: QueryClient, workspaceId: string) {
  void queryClient.invalidateQueries({ queryKey: billingKeys.all(workspaceId) });
  void queryClient.invalidateQueries({ queryKey: billingKeys.plan(workspaceId) });
}

/** A change that answers the new billing: shown at once, then everything read again. */
function useBillingChange<TInput>(workspaceId: string, mutationFn: (input: TInput) => Promise<WorkspaceBilling>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (next) => queryClient.setQueryData(billingKeys.billing(workspaceId), next),
    onSettled: () => invalidateBilling(queryClient, workspaceId),
  });
}

export const useSetPlan = (workspaceId: string) =>
  useBillingChange(workspaceId, ({ plan, interval }: { plan: BuyablePlanId; interval: Interval | null }) => billingApi.setPlan(workspaceId, plan, interval));

/** The switch moves at once, and back when it is refused. */
export function useSetAutoTopUp(workspaceId: string) {
  const queryClient = useQueryClient();
  const queryKey = billingKeys.billing(workspaceId);
  return useMutation(
    saveAtOnce(queryClient, {
      queryKey,
      change: (view: WorkspaceBilling, on: boolean) => ({ ...view, credit: { ...view.credit, autoTopUp: { on, offReason: null } } }),
      save: (on) => billingApi.setAutoTopUp(workspaceId, on),
      onSaved: (next) => {
        queryClient.setQueryData(queryKey, next);
        invalidateBilling(queryClient, workspaceId);
      },
    }),
  );
}

export function useTopUp(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ blocks, idempotencyKey }: { blocks: number; idempotencyKey: string }) => billingApi.topUp(workspaceId, blocks, idempotencyKey),
    onSuccess: ({ credit }) =>
      queryClient.setQueryData<WorkspaceBilling>(billingKeys.billing(workspaceId), (previous) => (previous ? { ...previous, credit } : previous)),
    onSettled: () => invalidateBilling(queryClient, workspaceId),
  });
}

/** Checkout and the Portal answer a Stripe page: the browser goes there and comes back to Settings › Billing. */
export function useCheckout(workspaceId: string) {
  return useMutation({ mutationFn: (input: CheckoutInput) => billingApi.checkout(workspaceId, input) });
}

export function usePortal(workspaceId: string) {
  return useMutation({ mutationFn: () => billingApi.portal(workspaceId) });
}
