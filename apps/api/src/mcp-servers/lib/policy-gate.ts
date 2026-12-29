// The workspace's plugin policy as custom plugins meet it (contracts: workspace policy). The
// policy module answers it; until it is wired in, the default below allows everything and changes
// no rule. A custom plugin's policy key is `mcp:<serverId>`. Framework-free.
import type { EntityManager } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import type { PolicyTools } from '../../plugin-policy/lib/policy.js';
import type { PluginRule } from '../../plugins/lib/abilities.js';

export type PluginMode = 'any' | 'approved';

export interface ToolPolicy {
  kind: 'lock' | 'floor';
  rule: PluginRule;
}

export interface McpPolicyGate {
  /** `approved`: only plugins an owner or admin allowed; a member's new server waits for one. */
  mode(workspaceId: string): Promise<PluginMode>;
  /** Whether the plugin may be used: one that isn't stays, paused (agents' calls refused, connecting refused). */
  isAllowed(workspaceId: string, key: string): Promise<boolean>;
  /** A tool's rule under the workspace's lock or floor, and which applied. */
  apply(workspaceId: string, key: string, api: string, rule: PluginRule): Promise<{ rule: PluginRule; policy: ToolPolicy | null }>;
  /** The locks and floors on its tools, by tool; without this, the lines of what changed say its own rules. */
  tools?(workspaceId: string, key: string, manager?: EntityManager): Promise<PolicyTools>;
  /** Allows a plugin (owners and admins): a server they add, or approve, while only approved plugins are allowed. */
  allow?(actor: Actor, workspaceId: string, key: string): Promise<unknown>;
}

/** The injection token: the policy module provides its service under it. */
export const MCP_POLICY_GATE = Symbol('McpPolicyGate');

/** Every plugin allowed, every rule as it is. */
export const ALLOW_ALL_POLICY: McpPolicyGate = {
  mode: async () => 'any',
  isAllowed: async () => true,
  apply: async (_workspaceId, _key, _api, rule) => ({ rule, policy: null }),
};

/** A custom plugin's policy key. */
export const policyKey = (serverId: string): string => `mcp:${serverId}`;
