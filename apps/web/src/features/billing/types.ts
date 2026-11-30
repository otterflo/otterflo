// A hosted workspace's plan and billing in the web app (contracts/plans-and-billing.md, "The B1/B2
// contract", and contracts/product-api.md, "Billing (hosted)"). Money is whole numbers: prices
// and invoices in cents, allowances, usage and credit in micro-dollars. Times are ISO 8601 in UTC.

export type PlanId = "free" | "pro" | "team" | "business" | "enterprise";
export type Interval = "month" | "year";
export type Feature = "agent_edit_approvals" | "saml_sso" | "audit_log" | "priority_support";
/** The deployment's `CONNECT_PLAN`. Anything but `billing` hides buying. */
export type BillingMode = "billing" | "alpha" | "development";

/** The plans a workspace can pick on its own: Enterprise is set by an operator. */
export type BuyablePlanId = Exclude<PlanId, "enterprise">;

export interface PlanOffer {
  id: PlanId;
  name: string;
  /** Cents per seat. Free `{ month: 0, year: 0 }`, Enterprise null. */
  prices: { month: number; year: number } | null;
  /** Per editor (Free: per person); null for Enterprise. */
  allowances: { modelsMicros: number; sandboxSeconds: number; storageBytes: number } | null;
  features: Feature[];
}

/** `GET /v1/billing/plans`. */
export interface Plans {
  mode: BillingMode;
  /** In order: free, pro, team, business, enterprise. */
  plans: PlanOffer[];
  credit: { blockCents: number; maxBlocks: number; autoTopUp: { belowCents: number; maxPerDay: number } };
  overage: { sandboxCentsPerHour: number; storageCentsPer500Gb: number };
}

export type PlanStatus = "free" | "active" | "past_due" | "manual";

export interface ScheduledChange {
  plan: PlanId;
  interval: Interval | null;
  at: string;
}

export interface CreditView {
  /** May be negative after a chargeback. */
  balanceMicros: number;
  /** False on Free, alpha and development. */
  canBuy: boolean;
  autoTopUp: { on: boolean; offReason: "declined" | "daily_limit" | null };
}

export interface Billing {
  mode: BillingMode;
  payer: { kind: "account" | "hosted_workspace" | "hosted_person"; id: string };
  plan: {
    id: PlanId | "alpha" | "development";
    name: string;
    /** Null on Free, Enterprise by invoice, alpha and development. */
    interval: Interval | null;
    status: PlanStatus;
    /** What is billed now (1 on Free). */
    seats: number;
    /** Annual only. */
    committedSeats: number | null;
    /** Distinct editors so far this period. */
    activeEditors: number;
    periodStart: string;
    /** Also when the allowances reset. */
    periodEnd: string;
    /** A downgrade, a cancel (`plan: "free"`) or annual to monthly, at `at`. */
    scheduledChange: ScheduledChange | null;
    /** Set while past due. */
    paymentFailedAt: string | null;
  };
  features: Feature[];
  allowances: {
    /** `limit…` null: no limit (development, Enterprise without one). */
    models: { usedMicros: number; limitMicros: number | null };
    sandboxes: { usedSeconds: number; limitSeconds: number | null };
    storage: { usedBytes: number; limitBytes: number | null };
  };
  credit: CreditView;
  card: { brand: string; last4: string; expMonth: number; expYear: number } | null;
  billingEmail: string | null;
}

/** `GET /v1/workspaces/:id/billing`: the billing and whether the caller is an owner. On Free, the allowances are the caller's own. */
export interface WorkspaceBilling extends Billing {
  canManage: boolean;
}

export type CreditReason = "top_up" | "auto_top_up" | "models" | "sandboxes" | "storage" | "refund" | "grant" | "chargeback" | "adjustment";

export interface CreditEntry {
  id: string;
  /** + in, - out. */
  amountMicros: number;
  reason: CreditReason;
  note: string | null;
  at: string;
}

export interface CreditLedgerPage {
  entries: CreditEntry[];
  /** The `before` of the next (older) page, or null at the end. */
  next: string | null;
}

export interface Invoice {
  id: string;
  number: string | null;
  status: "draft" | "open" | "paid" | "uncollectible" | "void";
  totalCents: number;
  currency: "usd";
  periodStart: string;
  periodEnd: string;
  hostedUrl: string | null;
  pdfUrl: string | null;
  createdAt: string;
}

export type CheckoutInput =
  | { kind: "subscription"; plan: Exclude<BuyablePlanId, "free">; interval: Interval; seats?: number }
  | { kind: "credit"; blocks: number };

/** `POST …/billing/checkout`: send the browser to `url`. */
export interface CheckoutSession {
  id: string;
  url: string;
  expiresAt: string;
}

/** `POST …/billing/credit/top-ups`. */
export interface TopUpResult {
  entry: CreditEntry;
  credit: CreditView;
}

/**
 * `GET /v1/workspaces/:id/plan`. Hosted: the workspace's own plan, `gated: true`. A linked
 * self-hosted server: the account's plan, `status: null`, `gated: false`. Unlinked: `plan: null`.
 */
export interface WorkspacePlan {
  plan: { id: PlanId | "alpha" | "development"; name: string; features: Feature[] } | null;
  status: PlanStatus | null;
  gated: boolean;
  manageUrl: string | null;
}
