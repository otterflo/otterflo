// A workspace's plugin policy (contracts/plugins.md, "Workspace policy"): which plugins its teams
// can use, and per tool a rule no account can loosen. Keys are a catalog provider id (`hubspot`)
// or a custom server's `mcp:<serverId>`: nothing here reads which. Framework-free.

import { type AbilityId, abilityTakes, isPluginRule, type PluginRule, stricter } from '../../plugins/lib/abilities.js';

export const POLICY_MODES = ['any', 'approved'] as const;
/** `any`: every app unless turned off. `approved`: only the apps an owner or admin approved. */
export type PolicyMode = (typeof POLICY_MODES)[number];
export const isPolicyMode = (value: unknown): value is PolicyMode => typeof value === 'string' && (POLICY_MODES as readonly string[]).includes(value);

export const POLICY_KINDS = ['lock', 'floor'] as const;
/** `lock`: the tool's rule for every account. `floor`: the least strict rule an account may have. */
export type PolicyKind = (typeof POLICY_KINDS)[number];

export interface ToolPolicy {
  kind: PolicyKind;
  rule: PluginRule;
}

/** `tools` of a policy row: by API id; an API not listed is up to whoever manages each account ("Teams decide"). */
export type PolicyTools = Record<string, ToolPolicy>;

/** A row of `plugin_policies`, as the service reads it. */
export interface PolicyRow {
  key: string;
  allowed: boolean;
  tools: PolicyTools;
}

/**
 * A tool's lock or floor, null when it has none. A custom plugin names its own tools, and every
 * object answers to "constructor". `ability`: what a call of the tool is, for a tool that has one.
 * Money never moves without a person, so a lock that would let it counts as Ask first: one can be
 * there, saved while the app's tools couldn't be listed or before the tool came to spend.
 */
export function policyOf(tools: PolicyTools | null | undefined, api: string, ability?: AbilityId): ToolPolicy | null {
  const policy = tools && Object.hasOwn(tools, api) ? tools[api]! : null;
  return policy && ability && !abilityTakes(ability).includes(policy.rule) ? { kind: policy.kind, rule: 'ask' } : policy;
}

/** The most tools one app's policy holds. */
export const MAX_POLICY_TOOLS = 500;
/** A key: a provider id, or `mcp:` and a server's id. */
export const POLICY_KEY = /^(?:[a-z0-9][a-z0-9-]{0,39}|mcp:[0-9a-f-]{36})$/;
export const isPolicyKey = (value: unknown): value is string => typeof value === 'string' && POLICY_KEY.test(value);

/**
 * Whether teams can use an app: in `any` mode unless a row says no; in `approved` mode only with a
 * row that says yes.
 */
export function allowedIn(mode: PolicyMode, row: Pick<PolicyRow, 'allowed'> | null | undefined): boolean {
  return mode === 'any' ? row?.allowed !== false : row?.allowed === true;
}

/**
 * A call's rule under a tool's policy (contracts/plugins.md, "Workspace policy"): a lock's rule,
 * else the stricter of the account's and a floor's, else the account's. Needs approval is still to
 * be settled by the caller's mode (settleRule) after this.
 */
export function applyPolicy(rule: PluginRule, policy: ToolPolicy | null | undefined): PluginRule {
  if (!policy) return rule;
  return policy.kind === 'lock' ? policy.rule : stricter(rule, policy.rule);
}

const STRICT: Record<PluginRule, number> = { allowed: 0, needs_approval: 1, ask: 2, off: 3 };

/** Whether an account may set `rule` on a tool with this policy: never on a lock, and nothing looser than a floor. */
export function permits(policy: ToolPolicy | null | undefined, rule: PluginRule): boolean {
  if (!policy) return true;
  if (policy.kind === 'lock') return false;
  return STRICT[rule] >= STRICT[policy.rule];
}

/** Reads a stored `tools` value, dropping anything that isn't a policy. */
export function readTools(value: unknown): PolicyTools {
  const tools: PolicyTools = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return tools;
  for (const [api, raw] of Object.entries(value as Record<string, unknown>)) {
    const policy = raw as { kind?: unknown; rule?: unknown } | null;
    if (policy && (policy.kind === 'lock' || policy.kind === 'floor') && isPluginRule(policy.rule)) tools[api] = { kind: policy.kind, rule: policy.rule };
  }
  return tools;
}

/** What an app's tools say, in short: how many are locked and how many have a floor. */
export function toolCounts(tools: PolicyTools): { locked: number; floors: number } {
  const values = Object.values(tools);
  return { locked: values.filter((policy) => policy.kind === 'lock').length, floors: values.filter((policy) => policy.kind === 'floor').length };
}

/** The one policy every API of a group shares (an ability's), or null when they differ or one has none. */
export function sharedPolicy(policies: ReadonlyArray<ToolPolicy | null>): ToolPolicy | null {
  const first = policies[0];
  if (!first) return null;
  return policies.every((policy) => policy?.kind === first.kind && policy.rule === first.rule) ? { ...first } : null;
}

/** A tool the policy can name, with the rules its ability takes (`spend` never runs on its own). */
export interface PolicyTool {
  api: string;
  title: string;
  takes: readonly PluginRule[];
  /** What a call of it is; a custom plugin's tools have none. */
  ability?: AbilityId;
}

export class PolicyInputError extends Error {
  constructor(message: string) {
    super(message);
  }
}

/**
 * A PUT's `tools` merged into the row's: `{ [api]: { kind, rule } | null }`, null putting a tool
 * back to "Teams decide". `known`: the app's tools when they can be listed (an API it doesn't have,
 * or a rule its ability doesn't take, is refused); null when they can't, so only the shapes are checked.
 */
export function mergeTools(current: PolicyTools, input: unknown, known: readonly PolicyTool[] | null): PolicyTools {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new PolicyInputError('tools is an object of API and policy.');
  const next: PolicyTools = { ...current };
  for (const [api, raw] of Object.entries(input as Record<string, unknown>)) {
    if (!api || api.length > 200) throw new PolicyInputError('Name each tool by its API id.');
    const tool = known?.find((candidate) => candidate.api === api);
    if (known && !tool) throw new PolicyInputError(`This app has no tool ${api}.`);
    if (raw === null) {
      delete next[api];
      continue;
    }
    const policy = raw as { kind?: unknown; rule?: unknown };
    if (!policy || typeof policy !== 'object' || (policy.kind !== 'lock' && policy.kind !== 'floor')) throw new PolicyInputError(`${tool?.title ?? api}: kind is "lock" or "floor".`);
    if (!isPluginRule(policy.rule)) throw new PolicyInputError(`${tool?.title ?? api}: rule is allowed, needs_approval, ask or off.`);
    if (tool && !tool.takes.includes(policy.rule)) throw new PolicyInputError(`${tool.title} takes ${tool.takes.join(' or ')}.`);
    // "At least Runs" holds nothing back: the tool is left to each account.
    if (policy.kind === 'floor' && policy.rule === 'allowed') {
      delete next[api];
      continue;
    }
    next[api] = { kind: policy.kind, rule: policy.rule };
  }
  if (Object.keys(next).length > MAX_POLICY_TOOLS) throw new PolicyInputError(`At most ${MAX_POLICY_TOOLS} tools have a policy.`);
  return next;
}

/**
 * Switching to `approved`: the keys in use (an account connected, a custom server added) that need
 * a row saying yes, so nothing in use stops. A row already there keeps what it says: an app turned
 * off stays off.
 */
export function keysToSeed(inUse: Iterable<string>, rows: ReadonlyArray<Pick<PolicyRow, 'key'>>): string[] {
  const have = new Set(rows.map((row) => row.key));
  return [...new Set(inUse)].filter((key) => !have.has(key)).sort();
}

/** A policy snapshot of one workspace: one read, then any number of checks. */
export class PolicySnapshot {
  private readonly byKey: Map<string, PolicyRow>;

  constructor(
    readonly mode: PolicyMode,
    rows: readonly PolicyRow[],
    readonly allowLocal = true,
  ) {
    this.byKey = new Map(rows.map((row) => [row.key, row]));
  }

  row(key: string): PolicyRow | null {
    return this.byKey.get(key) ?? null;
  }

  rows(): PolicyRow[] {
    return [...this.byKey.values()];
  }

  isAllowed(key: string): boolean {
    return allowedIn(this.mode, this.byKey.get(key));
  }

  toolPolicy(key: string, api: string, ability?: AbilityId): ToolPolicy | null {
    return policyOf(this.byKey.get(key)?.tools, api, ability);
  }

  tools(key: string): PolicyTools {
    return this.byKey.get(key)?.tools ?? {};
  }

  apply(key: string, api: string, rule: PluginRule, ability?: AbilityId): { rule: PluginRule; policy: ToolPolicy | null } {
    const policy = this.toolPolicy(key, api, ability);
    return { rule: applyPolicy(rule, policy), policy };
  }
}
