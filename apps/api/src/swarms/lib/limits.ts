// A workspace's settings for runs that start runs (contracts/agent-swarms.md, "Limits"): the agent
// settings' `helpers` field, owners and admins. Framework-free.
import { higher, switchedOn } from '../../auth/lib/looser.js';
import type { SwarmLimits } from './swarm-types.js';

export const HELPER_PLANS = ['allowed', 'off'] as const;
export type HelperPlans = (typeof HELPER_PLANS)[number];

export interface HelpersSettings {
  /** Whether runs and local agents get the helper tools at all. */
  enabled: boolean;
  /** Helper runs a tree may start, retries and follow-up runs included. */
  maxPerLead: number;
  /** Helpers working at once in a tree; more wait, `pending`, and start in order as one ends. */
  maxAtOnce: number;
  /** How deep a tree may go. At 1, helpers get no helper tools. */
  maxDepth: number;
  /** Runs of one helper task after its first. */
  retries: number;
  /** A routine-led tree's limits. */
  routines: { maxPerLead: number; maxAtOnce: number };
  /** Whether helpers may ever use a person's own plan. */
  plans: HelperPlans;
}

/** The decided defaults (contracts/agent-swarms.md, "Decided", 5 and 6). */
export const DEFAULT_HELPERS_SETTINGS: HelpersSettings = {
  enabled: true,
  maxPerLead: 8,
  maxAtOnce: 4,
  maxDepth: 1,
  retries: 2,
  routines: { maxPerLead: 4, maxAtOnce: 2 },
  plans: 'allowed',
};

/** The most a workspace may set, and the least. */
export const HELPERS_SETTINGS_RANGE = {
  maxPerLead: { min: 1, max: 50 },
  maxAtOnce: { min: 1, max: 16 },
  maxDepth: { min: 1, max: 2 },
  retries: { min: 0, max: 5 },
  routines: { maxPerLead: { min: 0, max: 50 }, maxAtOnce: { min: 1, max: 16 } },
} as const;

/** What a PATCH may send: any part, `null` to go back to the default. */
export interface HelpersSettingsPatch {
  enabled?: boolean | null;
  maxPerLead?: number | null;
  maxAtOnce?: number | null;
  maxDepth?: number | null;
  retries?: number | null;
  routines?: { maxPerLead?: number | null; maxAtOnce?: number | null } | null;
  plans?: HelperPlans | null;
}

/** The values a workspace changed from the defaults, as stored (`agent_settings.helpers`). */
export type StoredHelpersSettings = Partial<Omit<HelpersSettings, 'routines'>> & { routines?: Partial<HelpersSettings['routines']> };

const wholeIn = (value: unknown, range: { min: number; max: number }): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= range.min && value <= range.max;

/** The settings with the defaults filled in. A stored value out of range (from an older build) is ignored. */
export function resolveHelpersSettings(stored: StoredHelpersSettings | null | undefined): HelpersSettings {
  const value = stored ?? {};
  const pick = (key: 'maxPerLead' | 'maxAtOnce' | 'maxDepth' | 'retries') =>
    wholeIn(value[key], HELPERS_SETTINGS_RANGE[key]) ? (value[key] as number) : DEFAULT_HELPERS_SETTINGS[key];
  const routines = value.routines ?? {};
  return {
    enabled: typeof value.enabled === 'boolean' ? value.enabled : DEFAULT_HELPERS_SETTINGS.enabled,
    maxPerLead: pick('maxPerLead'),
    maxAtOnce: pick('maxAtOnce'),
    maxDepth: pick('maxDepth'),
    retries: pick('retries'),
    routines: {
      maxPerLead: wholeIn(routines.maxPerLead, HELPERS_SETTINGS_RANGE.routines.maxPerLead) ? routines.maxPerLead : DEFAULT_HELPERS_SETTINGS.routines.maxPerLead,
      maxAtOnce: wholeIn(routines.maxAtOnce, HELPERS_SETTINGS_RANGE.routines.maxAtOnce) ? routines.maxAtOnce : DEFAULT_HELPERS_SETTINGS.routines.maxAtOnce,
    },
    plans: value.plans === 'off' || value.plans === 'allowed' ? value.plans : DEFAULT_HELPERS_SETTINGS.plans,
  };
}

/** Whether new settings let runs start more helpers, on more tries, deeper, or on a person's own plan. */
export function looserHelpers(before: HelpersSettings, after: HelpersSettings): boolean {
  const limits = (settings: HelpersSettings) => [settings.maxPerLead, settings.maxAtOnce, settings.maxDepth, settings.retries, settings.routines.maxPerLead, settings.routines.maxAtOnce];
  const had = limits(before);
  return switchedOn(before.enabled, after.enabled) || switchedOn(before.plans === 'allowed', after.plans === 'allowed') || limits(after).some((limit, at) => higher(had[at]!, limit));
}

/** A PATCH's problem, in plain words, or null when it is fine. Values above a column's most answer `400`. */
export function helpersPatchProblem(patch: HelpersSettingsPatch): string | null {
  const check = (name: string, value: unknown, range: { min: number; max: number }): string | null => {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'number' || !Number.isInteger(value)) return `helpers.${name} must be a whole number.`;
    if (value > range.max) return `helpers.${name} can be at most ${range.max}.`;
    if (value < range.min) return `helpers.${name} must be at least ${range.min}.`;
    return null;
  };
  if (patch.enabled !== undefined && patch.enabled !== null && typeof patch.enabled !== 'boolean') return 'helpers.enabled must be true or false.';
  if (patch.plans !== undefined && patch.plans !== null && patch.plans !== 'allowed' && patch.plans !== 'off') return 'helpers.plans must be allowed or off.';
  for (const key of ['maxPerLead', 'maxAtOnce', 'maxDepth', 'retries'] as const) {
    const problem = check(key, patch[key], HELPERS_SETTINGS_RANGE[key]);
    if (problem) return problem;
  }
  if (patch.routines !== undefined && patch.routines !== null) {
    if (typeof patch.routines !== 'object') return 'helpers.routines must be { maxPerLead, maxAtOnce }.';
    for (const key of ['maxPerLead', 'maxAtOnce'] as const) {
      const problem = check(`routines.${key}`, patch.routines[key], HELPERS_SETTINGS_RANGE.routines[key]);
      if (problem) return problem;
    }
  }
  return null;
}

/**
 * The stored settings after a PATCH: each value given replaces the stored one, `null` takes it back
 * to the default (and `helpers: null` takes them all back). Call `helpersPatchProblem` first.
 */
export function mergeHelpersSettings(stored: StoredHelpersSettings | null | undefined, patch: HelpersSettingsPatch | null): StoredHelpersSettings | null {
  if (patch === null) return null;
  const next: StoredHelpersSettings = { ...(stored ?? {}), routines: { ...(stored?.routines ?? {}) } };
  for (const key of ['enabled', 'maxPerLead', 'maxAtOnce', 'maxDepth', 'retries', 'plans'] as const) {
    const value = patch[key];
    if (value === undefined) continue;
    if (value === null) delete next[key];
    else (next as Record<string, unknown>)[key] = value;
  }
  if (patch.routines === null) {
    delete next.routines;
  } else if (patch.routines) {
    for (const key of ['maxPerLead', 'maxAtOnce'] as const) {
      const value = patch.routines[key];
      if (value === undefined) continue;
      if (value === null) delete next.routines![key];
      else next.routines![key] = value;
    }
  }
  if (next.routines && !Object.keys(next.routines).length) delete next.routines;
  return Object.keys(next).length ? next : null;
}

/**
 * The limits a tree follows now. A routine-led tree takes the routines' limits, never above the
 * workspace's own, and its routine's `limits.maxHelpers` when the routines module gives one
 * (contracts/agent-swarms.md, "Routines"). A setting lowered while trees run applies to their next start.
 */
export function limitsFor(settings: HelpersSettings, lead: { routine: boolean; routineMaxHelpers?: number | null }): SwarmLimits {
  if (!lead.routine) return { maxPerLead: settings.maxPerLead, maxAtOnce: settings.maxAtOnce, maxDepth: settings.maxDepth, retries: settings.retries };
  const routineCap = Math.min(settings.routines.maxPerLead, settings.maxPerLead);
  const maxPerLead = lead.routineMaxHelpers === undefined || lead.routineMaxHelpers === null ? routineCap : Math.max(0, Math.min(lead.routineMaxHelpers, routineCap));
  return {
    maxPerLead,
    maxAtOnce: Math.min(settings.routines.maxAtOnce, settings.maxAtOnce),
    maxDepth: settings.maxDepth,
    retries: settings.retries,
  };
}
