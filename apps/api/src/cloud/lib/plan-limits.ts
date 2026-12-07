// Otterflo Cloud's plan limits as the server reads them (contracts/plans-and-billing.md, "What the
// product is told"; "The alpha's spend guard"): whose limit a refusal or an event names, when it
// resets, and the plan the deployment is on, which picks the words: credit and upgrades are sold only
// once billing is on. Framework-free.

/** Whose limit: the payer's plan, and in the alpha a person's own, the payer's share of the day, or the deployment's day. */
export type PlanLimitScope = 'payer' | 'person' | 'share' | 'deployment';

/** The deployment's plan, as `plan_limit` and `usage.limit` carry it (`mode`): only `billing` sells credit and plans. */
export type CloudPlanMode = 'billing' | 'alpha' | 'development';

/** What a `plan_limit` refusal says of itself, read leniently: whose limit, when it resets, and the deployment's plan. */
export interface PlanLimitDetails {
  scope: PlanLimitScope;
  resetsAt: string | null;
  mode: CloudPlanMode | null;
}

const SCOPES: readonly string[] = ['payer', 'person', 'share', 'deployment'];
const MODES: readonly string[] = ['billing', 'alpha', 'development'];

/** The plan a cloud said, or null when it said none (a cloud from before 2026-12-06) or one it doesn't know. */
export function readMode(value: unknown): CloudPlanMode | null {
  return typeof value === 'string' && MODES.includes(value) ? (value as CloudPlanMode) : null;
}

/** A refusal's details as the cloud sent them; anything unknown reads as the payer's own limit, with no plan said. */
export function readPlanLimit(details: Record<string, unknown> | null | undefined): PlanLimitDetails {
  const scope = typeof details?.scope === 'string' && SCOPES.includes(details.scope) ? (details.scope as PlanLimitScope) : 'payer';
  const resetsAt = typeof details?.resetsAt === 'string' && !Number.isNaN(Date.parse(details.resetsAt)) ? details.resetsAt : null;
  return { scope, resetsAt, mode: readMode(details?.mode) };
}

/** "Jan 1": the day a limit resets, in UTC, as the words before billing say it. */
export function resetsOn(resetsAt: string | Date): string {
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(resetsAt));
}
