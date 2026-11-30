// Billing as Otterflo Cloud answers it (contracts/plans-and-billing.md, "The B1/B2 contract"): the
// product's own copy of the contract's shapes, as it keeps one for the other cloud routes. Money is
// integers: prices and invoices in cents, allowances, usage and credit in micro-dollars. The product
// never holds a Stripe key or calls Stripe. Framework-free.

export const PLAN_IDS = ['free', 'pro', 'team', 'business', 'enterprise'] as const;
export type PlanId = (typeof PLAN_IDS)[number];
/** A plan a person can choose on the billing page (Enterprise is assigned by an operator). */
export const CHOOSABLE_PLANS = ['free', 'pro', 'team', 'business'] as const;
export type ChoosablePlan = (typeof CHOOSABLE_PLANS)[number];
export const PAID_PLANS = ['pro', 'team', 'business'] as const;
export type PaidPlan = (typeof PAID_PLANS)[number];

export const INTERVALS = ['month', 'year'] as const;
export type Interval = (typeof INTERVALS)[number];

export const FEATURES = ['agent_edit_approvals', 'saml_sso', 'audit_log', 'priority_support'] as const;
export type Feature = (typeof FEATURES)[number];
export const isFeature = (value: unknown): value is Feature => typeof value === 'string' && (FEATURES as readonly string[]).includes(value);

/** What each Business feature is called in a refusal. */
export const FEATURE_NAMES: Record<Feature, string> = {
  agent_edit_approvals: 'Agent-edit approvals and undo',
  saml_sso: 'SAML single sign-on',
  audit_log: 'The audit log',
  priority_support: 'Priority support',
};

export type Mode = 'billing' | 'alpha' | 'development';

/** A plan as the product is told it: `GET /v1/instance`'s `plan`, `instance.updated`, `billing.updated`. */
export interface PlanRef {
  /** A PlanId, `alpha` or `development`. */
  id: string;
  name: string;
  features: Feature[];
}

/**
 * A plan the cloud sent, read leniently: `{ id, name, features }`, or the older `{ name }` (its id
 * then the name in lower case, no features). Unknown features are dropped. Null for anything else.
 */
export function readPlanRef(value: unknown): PlanRef | null {
  if (!value || typeof value !== 'object') return null;
  const plan = value as { id?: unknown; name?: unknown; features?: unknown };
  const name = typeof plan.name === 'string' && plan.name.trim() ? plan.name.trim() : null;
  const id = typeof plan.id === 'string' && plan.id.trim() ? plan.id.trim() : name?.toLowerCase() ?? null;
  if (!id || !name) return null;
  const features = Array.isArray(plan.features) ? [...new Set(plan.features.filter(isFeature))] : [];
  return { id, name, features };
}

export interface PlanOffer {
  id: PlanId;
  name: string;
  prices: { month: number; year: number } | null;
  allowances: { modelsMicros: number; sandboxSeconds: number; storageBytes: number } | null;
  features: Feature[];
}

export interface Plans {
  mode: Mode;
  plans: PlanOffer[];
  credit: { blockCents: number; maxBlocks: number; autoTopUp: { belowCents: number; maxPerDay: number } };
  overage: { sandboxCentsPerHour: number; storageCentsPer500Gb: number };
}

export type PlanStatus = 'free' | 'active' | 'past_due' | 'manual';

export interface Billing {
  mode: Mode;
  payer: { kind: 'account' | 'hosted_workspace' | 'hosted_person'; id: string };
  plan: {
    id: PlanId | 'alpha' | 'development';
    name: string;
    interval: Interval | null;
    status: PlanStatus;
    seats: number;
    committedSeats: number | null;
    activeEditors: number;
    periodStart: string;
    periodEnd: string;
    scheduledChange: { plan: PlanId; interval: Interval | null; at: string } | null;
    paymentFailedAt: string | null;
  };
  features: Feature[];
  allowances: {
    models: { usedMicros: number; limitMicros: number | null };
    sandboxes: { usedSeconds: number; limitSeconds: number | null };
    storage: { usedBytes: number; limitBytes: number | null };
  };
  credit: { balanceMicros: number; canBuy: boolean; autoTopUp: { on: boolean; offReason: 'declined' | 'daily_limit' | null } };
  card: { brand: string; last4: string; expMonth: number; expYear: number } | null;
  billingEmail: string | null;
}

export type CreditReason = 'top_up' | 'auto_top_up' | 'models' | 'sandboxes' | 'storage' | 'refund' | 'grant' | 'chargeback' | 'adjustment';

export interface CreditEntry {
  id: string;
  amountMicros: number;
  reason: CreditReason;
  note: string | null;
  at: string;
}

export interface Invoice {
  id: string;
  number: string | null;
  status: 'draft' | 'open' | 'paid' | 'uncollectible' | 'void';
  totalCents: number;
  currency: 'usd';
  periodStart: string;
  periodEnd: string;
  hostedUrl: string | null;
  pdfUrl: string | null;
  createdAt: string;
}

/** The cloud's `409 conflict` reasons on the billing routes. */
export const BILLING_CONFLICTS = ['billing_off', 'has_subscription', 'no_subscription', 'no_customer', 'no_card', 'free_cannot_buy_credit', 'enterprise'] as const;
export type BillingConflict = (typeof BILLING_CONFLICTS)[number];

/** The cloud's routes for a hosted workspace's billing (hosted's service token only). */
export const hostedBillingPath = (workspaceId: string, rest = ''): string => `/v1/billing/workspaces/${encodeURIComponent(workspaceId)}${rest}`;
export const PLANS_PATH = '/v1/billing/plans';

/** `billing.updated` (hosted): `{ workspaceId, plan: { id, name, features }, status }`. */
export function readBillingUpdated(data: unknown): { workspaceId: string; plan: PlanRef; status: PlanStatus | null } | null {
  if (!data || typeof data !== 'object') return null;
  const value = data as { workspaceId?: unknown; plan?: unknown; status?: unknown };
  const plan = readPlanRef(value.plan);
  if (typeof value.workspaceId !== 'string' || !plan) return null;
  const status = typeof value.status === 'string' && ['free', 'active', 'past_due', 'manual'].includes(value.status) ? (value.status as PlanStatus) : null;
  return { workspaceId: value.workspaceId, plan, status };
}
