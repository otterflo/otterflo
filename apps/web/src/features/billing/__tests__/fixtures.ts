import type { Plans, WorkspaceBilling } from "../types";

/** The plans as contracts/plans-and-billing.md prices them. */
export const PLANS: Plans = {
  mode: "billing",
  plans: [
    { id: "free", name: "Free", prices: { month: 0, year: 0 }, allowances: { modelsMicros: 250_000, sandboxSeconds: 3_600, storageBytes: 2e9 }, features: [] },
    { id: "pro", name: "Pro", prices: { month: 1400, year: 14000 }, allowances: { modelsMicros: 3_000_000, sandboxSeconds: 54_000, storageBytes: 1e12 }, features: [] },
    { id: "team", name: "Team", prices: { month: 3200, year: 32000 }, allowances: { modelsMicros: 5_000_000, sandboxSeconds: 54_000, storageBytes: 2e12 }, features: [] },
    {
      id: "business",
      name: "Business",
      prices: { month: 4900, year: 49000 },
      allowances: { modelsMicros: 5_000_000, sandboxSeconds: 54_000, storageBytes: 5e12 },
      features: ["agent_edit_approvals", "saml_sso", "audit_log", "priority_support"],
    },
    { id: "enterprise", name: "Enterprise", prices: null, allowances: null, features: ["agent_edit_approvals", "saml_sso", "audit_log", "priority_support"] },
  ],
  credit: { blockCents: 2500, maxBlocks: 40, autoTopUp: { belowCents: 500, maxPerDay: 4 } },
  overage: { sandboxCentsPerHour: 20, storageCentsPer500Gb: 2500 },
};

/** Acme on Team, monthly, as its owner Alex Morgan sees it. */
export function teamBilling(overrides: Partial<WorkspaceBilling> = {}, plan: Partial<WorkspaceBilling["plan"]> = {}): WorkspaceBilling {
  return {
    mode: "billing",
    payer: { kind: "hosted_workspace", id: "ws-acme" },
    plan: {
      id: "team",
      name: "Team",
      interval: "month",
      status: "active",
      seats: 4,
      committedSeats: null,
      activeEditors: 3,
      periodStart: "2026-11-30T00:00:00.000Z",
      periodEnd: "2026-12-30T00:00:00.000Z",
      scheduledChange: null,
      paymentFailedAt: null,
      ...plan,
    },
    features: [],
    allowances: {
      models: { usedMicros: 4_200_000, limitMicros: 20_000_000 },
      sandboxes: { usedSeconds: 9_000, limitSeconds: 216_000 },
      storage: { usedBytes: 640e6, limitBytes: 8e12 },
    },
    credit: { balanceMicros: 25_000_000, canBuy: true, autoTopUp: { on: false, offReason: null } },
    card: { brand: "visa", last4: "4242", expMonth: 8, expYear: 2028 },
    billingEmail: "alex@acme.example",
    canManage: true,
    ...overrides,
  };
}

/** Free, as a member (Sam Taylor) sees it: their own allowances. */
export function freeBilling(overrides: Partial<WorkspaceBilling> = {}): WorkspaceBilling {
  return teamBilling(
    {
      payer: { kind: "hosted_person", id: "user-sam" },
      allowances: {
        models: { usedMicros: 250_000, limitMicros: 250_000 },
        sandboxes: { usedSeconds: 2_520, limitSeconds: 3_600 },
        storage: { usedBytes: 1.7e9, limitBytes: 2e9 },
      },
      credit: { balanceMicros: 0, canBuy: false, autoTopUp: { on: false, offReason: null } },
      card: null,
      billingEmail: null,
      ...overrides,
    },
    { id: "free", name: "Free", interval: null, status: "free", seats: 1, activeEditors: 1, periodStart: "2026-11-01T00:00:00.000Z", periodEnd: "2026-12-01T00:00:00.000Z" },
  );
}
