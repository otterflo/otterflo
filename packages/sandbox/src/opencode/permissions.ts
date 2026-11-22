// Otterflo rules (Allowed / Ask / Off by tool name) as OpenCode 2 permissions and policies.
//
// Rule keys a coding harness understands:
// - `*`: the default for every tool. Without it, tools ask.
// - Sandbox tools: `shell`, `edit` (also covers OpenCode's write and patch), `read`, `glob`,
//   `grep`, `skill` and `webfetch`. `glob`, `grep` and `skill` follow `read` unless set.
//   `bash`, `write` and `patch` are accepted as other names for `shell` and `edit`.
// - MCP tools: the tool's name, such as `write_file` (on every MCP server), or
//   `<server>:<tool>`, such as `otterflo:write_file`. `<server>:*` covers a whole server.
import type { Rule } from '../types.js';
import type { PermissionEffect, PermissionRule } from './client.js';

export interface McpServerRef {
  name: string;
}

export interface Policy {
  action: string;
  resource: string;
  effect: 'allow' | 'deny';
}

/** Where the harness writes the run's OpenCode config. Root-owned in the sandbox image. */
export const CONFIG_DIR = '/etc/otterflo';

const SANDBOX_TOOLS = ['shell', 'edit', 'read', 'glob', 'grep', 'skill', 'webfetch'] as const;
type SandboxTool = (typeof SANDBOX_TOOLS)[number];
const READ_FAMILY: SandboxTool[] = ['glob', 'grep', 'skill'];
const ALIASES: Record<string, SandboxTool> = { bash: 'shell', write: 'edit', patch: 'edit' };
/** OpenCode tool names that use another tool's permission action. */
const TOOL_ACTIONS: Record<string, string> = { write: 'edit', patch: 'edit' };

/** OpenCode's own tools that make no sense in a run: they never reach the model. */
export const FIXED_RULES: PermissionRule[] = [
  // The sandbox is the boundary, so paths outside the workdir need no extra check.
  { action: 'external_directory', resource: '*', effect: 'allow' },
  // No Code Mode: each tool is called on its own, with its own step and approval.
  { action: 'execute', resource: '*', effect: 'deny' },
  // The browser tools drive the OpenCode desktop app's browser.
  { action: 'browser', resource: '*', effect: 'deny' },
  // Session, worktree, model and MCP resource utilities.
  { action: 'opencode_*', resource: '*', effect: 'deny' },
  // Nobody is there to answer a question; the agent says what it needs in its reply.
  { action: 'question', resource: '*', effect: 'deny' },
  // Subagent sessions follow their own agent's permissions, not the run's rules.
  { action: 'subagent', resource: '*', effect: 'deny' },
  { action: 'todowrite', resource: '*', effect: 'deny' },
];

const effectOf = (rule: Rule): PermissionEffect => (rule === 'allowed' ? 'allow' : rule === 'off' ? 'deny' : 'ask');

/** OpenCode's tool name for a server or tool: anything other than letters, digits, `_` and `-` becomes `_`. */
export function normalizeName(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, '_');
}

/** MCP server names as OpenCode will see them. Keeps them unique and off OpenCode's own `opencode_` tools. */
export function mcpServerNames(servers: McpServerRef[]): Map<string, string> {
  const names = new Map<string, string>();
  const used = new Set<string>();
  for (const server of servers) {
    let base = normalizeName(server.name) || 'mcp';
    if (base.toLowerCase() === 'opencode' || base.toLowerCase() === 'browser') base = `${base}-mcp`;
    let name = base;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base}-${i}`;
    used.add(name.toLowerCase());
    names.set(server.name, name);
  }
  return names;
}

export interface PermissionPlan {
  /** Ordered rules for the session (the last match wins). */
  permissions: PermissionRule[];
  /** Hard denies for every agent in the sandbox, including any OpenCode starts on its own. */
  policies: Policy[];
}

/** Turns a run's rules into OpenCode permissions. */
export function planPermissions(rules: Record<string, Rule>, servers: McpServerRef[]): PermissionPlan {
  const names = mcpServerNames(servers);
  // Tools nobody named: '*', or ask.
  const ordered: PermissionRule[] = [{ action: '*', resource: '*', effect: effectOf(isRule(rules['*']) ? rules['*'] : 'ask') }];

  // Every sandbox tool, by its resolved rule: its own, another name for it, read, '*' or the default.
  for (const tool of SANDBOX_TOOLS) {
    ordered.push({ action: tool, resource: '*', effect: effectOf(ruleFor({ ruleKey: tool, tool: { name: tool, server: 'sandbox' } }, rules)) });
  }

  // MCP tools with a rule of their own, and the Otterflo tools that only read. A server-wide
  // rule comes first, so the rules for single tools after it win.
  for (const [original, normalized] of names) {
    const wide = rules[`${original}:*`];
    if (isRule(wide)) ordered.push({ action: `${normalized}_*`, resource: '*', effect: effectOf(wide) });
    const tools = new Set<string>(original === 'otterflo' ? OTTERFLO_READ_ONLY : []);
    for (const key of Object.keys(rules)) {
      if (!isRule(rules[key])) continue;
      const colon = key.indexOf(':');
      if (colon > 0) {
        if (key.slice(0, colon).toLowerCase() === original.toLowerCase() && key.slice(colon + 1) !== '*') tools.add(key.slice(colon + 1));
      } else if (key !== '*' && !isSandboxKey(key)) {
        tools.add(key);
      }
    }
    for (const tool of tools) {
      const rule = ruleFor({ ruleKey: tool, tool: { name: tool, server: original } }, rules);
      ordered.push({ action: `${normalized}_${normalizeName(tool)}`, resource: '*', effect: effectOf(rule) });
    }
  }

  ordered.push(...FIXED_RULES);
  // Keep the run's config out of the agent's file tools, unless the tool is off anyway.
  for (const action of ['read', 'edit']) {
    if (effective(ordered, action) !== 'deny') ordered.push({ action, resource: `${CONFIG_DIR}/*`, effect: 'deny' });
  }

  // The same order as policies, which also hold for anything OpenCode runs outside the session.
  // A policy `allow` only lifts an earlier deny; it never grants anything.
  const policies: Policy[] = [];
  let denied = false;
  for (const rule of ordered) {
    const resource = rule.action === '*' && rule.resource === '*' ? '*' : `${rule.action}:${rule.resource}`;
    if (rule.effect === 'deny') {
      policies.push({ action: 'tool.use', resource, effect: 'deny' });
      denied = true;
    } else if (denied) {
      policies.push({ action: 'tool.use', resource, effect: 'allow' });
    }
  }
  return { permissions: ordered, policies };
}

/** The effect OpenCode will use for `action` on every resource, from the last matching rule. */
function effective(rules: PermissionRule[], action: string): PermissionEffect {
  const rule = [...rules].reverse().find((item) => item.resource === '*' && wildcard(action, item.action));
  return rule?.effect ?? 'ask';
}

function wildcard(value: string, pattern: string): boolean {
  const source = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${source}$`, 's').test(value);
}

function isRule(value: unknown): value is Rule {
  return value === 'allowed' || value === 'ask' || value === 'off';
}

/**
 * The rule for one tool: its own key (or another name for it), then `read` for glob, grep and
 * skill, then the default. MCP tools look up `<server>:<tool>`, `<server>:*` and the bare name.
 */
export function ruleFor(ref: ToolRef, rules: Record<string, Rule>): Rule {
  const get = (key: string): Rule | undefined => {
    const value = rules[key];
    return isRule(value) ? value : undefined;
  };
  const { name, server } = ref.tool;
  // A tool with no rule at all runs when it only reads, and asks otherwise (contracts/agent-runs.md).
  const fallback = (): Rule => get('*') ?? (readsOnly(ref) ? 'allowed' : 'ask');
  if (server === 'sandbox') {
    const key = ref.ruleKey;
    const others = Object.entries(ALIASES)
      .filter(([, tool]) => tool === key)
      .map(([alias]) => alias);
    const own = get(key) ?? others.map(get).find((rule) => rule !== undefined);
    const family = (READ_FAMILY as string[]).includes(key) ? get('read') : undefined;
    return own ?? family ?? fallback();
  }
  if (server === 'opencode' || server === 'agent') return get(name) ?? fallback();
  return get(`${server}:${name}`) ?? get(`${server}:*`) ?? get(name) ?? fallback();
}

/**
 * Tools that only read: the sandbox's read tools, and the Otterflo MCP tools marked
 * `readOnlyHint`. The worker can name other tools in the rules to change this.
 */
export const OTTERFLO_READ_ONLY = ['list_files', 'read_file', 'search_files', 'list_versions'];

function readsOnly(ref: ToolRef): boolean {
  if (ref.tool.server === 'sandbox') return ref.ruleKey === 'read' || (READ_FAMILY as string[]).includes(ref.ruleKey);
  return ref.tool.server === 'otterflo' && OTTERFLO_READ_ONLY.includes(ref.tool.name);
}

function isSandboxKey(key: string): boolean {
  const lower = key.toLowerCase();
  return (SANDBOX_TOOLS as readonly string[]).includes(lower) || lower in ALIASES || lower === 'websearch' || lower === 'external_directory';
}

/** The rule keys of the sandbox's own tools (`shell`, `edit`, `read`, `glob`, `grep`, `skill`, `webfetch`). */
export const SANDBOX_RULE_KEYS: readonly string[] = SANDBOX_TOOLS;

/** Whether a rule key names a sandbox tool (or another name for one), rather than an MCP tool. */
export const isSandboxRuleKey = isSandboxKey;

export interface ToolRef {
  /** The rule key: what `always_allow` saves a rule for. */
  ruleKey: string;
  /** For step events: the tool and where it comes from (`sandbox`, an MCP server, or `opencode`). */
  tool: { name: string; server: string };
}

/** Which Otterflo tool an OpenCode tool name or permission action is. */
export function toolRef(name: string, servers: McpServerRef[]): ToolRef {
  const lower = name.toLowerCase();
  if ((SANDBOX_TOOLS as readonly string[]).includes(lower) || lower in TOOL_ACTIONS || lower === 'websearch') {
    const action = TOOL_ACTIONS[lower] ?? lower;
    return { ruleKey: action, tool: { name: lower, server: 'sandbox' } };
  }
  if (lower === 'external_directory') return { ruleKey: 'external_directory', tool: { name: 'external_directory', server: 'sandbox' } };
  for (const [original, normalized] of mcpServerNames(servers)) {
    const prefix = `${normalized}_`;
    if (name.startsWith(prefix) && name.length > prefix.length) {
      const tool = name.slice(prefix.length);
      return { ruleKey: tool, tool: { name: tool, server: original } };
    }
  }
  return { ruleKey: name, tool: { name, server: 'opencode' } };
}
