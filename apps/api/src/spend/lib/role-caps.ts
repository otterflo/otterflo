// Role caps for one run (contracts/spend.md, "Role caps for one run"): the largest
// `maxCostCents` a run may start with, by the role of the person it acts for.

import { BUDGET_LIMITS } from '../../runs/lib/run-types.js';
import { ADMIN_RUN_CAP_CENTS, CAP_ROLES, type CapRole, type RunBudgetCaps, type RunBudgetCapsSetting } from './spend-types.js';
import { dollars } from './budget-math.js';

/** Each role's cap: what owners set, else the default (members: the workspace's default run budget). */
export function resolveCaps(setting: RunBudgetCapsSetting | null | undefined, defaultMaxCostCents: number): RunBudgetCaps {
  const defaults: RunBudgetCaps = {
    member: Math.min(defaultMaxCostCents, BUDGET_LIMITS.maxCostCents),
    admin: ADMIN_RUN_CAP_CENTS,
    owner: BUDGET_LIMITS.maxCostCents,
  };
  const caps = { ...defaults };
  for (const role of CAP_ROLES) {
    const value = setting?.[role];
    if (typeof value === 'number' && Number.isInteger(value) && value >= 1) caps[role] = Math.min(value, BUDGET_LIMITS.maxCostCents);
  }
  return caps;
}

/** A change to the caps, merged over what is set: null for a role, or for all, goes back to the default. */
export function mergeCaps(current: RunBudgetCapsSetting | null, change: RunBudgetCapsSetting | null): RunBudgetCapsSetting | null {
  if (change === null) return null;
  const merged: RunBudgetCapsSetting = { ...(current ?? {}) };
  for (const role of CAP_ROLES) {
    const value = change[role];
    if (value === undefined) continue;
    if (value === null) delete merged[role];
    else merged[role] = value;
  }
  return Object.keys(merged).length ? merged : null;
}

const ROLE_NAMES: Record<CapRole, string> = { member: 'Members', admin: 'Admins', owner: 'Owners' };

export type CapCheck = { maxCostCents: number } | { overCap: { role: CapRole; capCents: number; requestedCents: number; message: string } };

/**
 * A run's `maxCostCents`: what it asked for, which must be within its role's cap, or the
 * workspace's default cut to the cap when it asked for none.
 */
export function checkCap(role: CapRole, caps: RunBudgetCaps, requested: number | null | undefined, defaultMaxCostCents: number): CapCheck {
  const cap = caps[role];
  if (requested === null || requested === undefined) return { maxCostCents: Math.max(1, Math.min(defaultMaxCostCents, cap)) };
  const asked = Math.round(requested);
  if (asked <= cap) return { maxCostCents: Math.max(1, asked) };
  const who = ROLE_NAMES[role];
  const raise = role === 'owner' ? 'That is the most a run may have' : 'Ask an owner to raise the cap';
  return {
    overCap: {
      role,
      capCents: cap,
      requestedCents: asked,
      message: `${who} can start runs of up to ${dollars(cap)}, so this run can't have ${dollars(asked)}. ${raise}, or start this one with less.`,
    },
  };
}
