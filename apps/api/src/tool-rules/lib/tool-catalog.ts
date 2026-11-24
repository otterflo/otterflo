// The tools an agent run can use, for the tool rules settings page, and how a rule is found for
// one. Framework-free. One set of rules covers both kinds of tool:
// - The Otterflo MCP tools (files, tasks), enforced by the API's MCP server for run tokens.
// - The sandbox's own tools, used by coding agents inside their sandbox and enforced by the
//   runner (apps/runner/src/rules.rs, "Rule keys").
import type { ToolRuleValue } from '../entities/tool-rule.entity.js';

/**
 * The groups of the agent rules settings page, in the order it shows them. A group with no tools
 * (Move, rename and delete, until a tool does that) is left out.
 */
export const TOOL_GROUPS = [
  { id: 'read', title: 'Read files and tasks' },
  { id: 'write', title: 'Write files' },
  { id: 'move', title: 'Move, rename and delete' },
  { id: 'restore', title: 'Restore old versions' },
  { id: 'tasks', title: 'Create and update tasks' },
  { id: 'data', title: 'Query data sources' },
  { id: 'automations', title: 'Automations' },
  { id: 'shell', title: 'Run shell commands' },
  { id: 'code', title: 'Edit code' },
  { id: 'web', title: 'Fetch web pages' },
  { id: 'post', title: 'Post to people' },
] as const;

export type ToolGroupId = (typeof TOOL_GROUPS)[number]['id'];
export interface ToolGroup {
  id: ToolGroupId;
  title: string;
}

export interface ToolInfo {
  /** The rule key, as in `PUT /v1/workspaces/:id/tool-rules`. */
  tool: string;
  title: string;
  /** `otterflo`: the Otterflo MCP server. `sandbox`: a coding agent's own tool, in its sandbox. */
  source: 'otterflo' | 'sandbox';
  /** Tools that only read run by default; every other tool asks. */
  readOnly: boolean;
  /** Set when the tool has no rule of its own and follows another tool's rule instead. */
  follows?: string;
  /** Its group on the settings page (TOOL_GROUPS). */
  group: ToolGroupId;
}

/**
 * The Otterflo MCP server's tools (src/mcp/lib/mcp-server.ts). `readOnly` is their `readOnlyHint`;
 * a unit test keeps this list in step with the server.
 */
export const OTTERFLO_TOOLS: readonly ToolInfo[] = [
  { tool: 'list_files', title: 'List files', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'read_file', title: 'Read a file', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'write_file', title: 'Write a file', source: 'otterflo', readOnly: false, group: 'write' },
  { tool: 'search_files', title: 'Search files', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'list_versions', title: 'List versions', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'restore_version', title: 'Restore a version', source: 'otterflo', readOnly: false, group: 'restore' },
  // contracts/search.md. `grep_files`, not `grep`: that key is the sandbox's own grep, which follows `read`.
  { tool: 'search', title: 'Search', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'grep_files', title: 'Grep files', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'list_tasks', title: 'List tasks', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'get_task', title: 'Get a task', source: 'otterflo', readOnly: true, group: 'read' },
  { tool: 'create_task', title: 'Create a task', source: 'otterflo', readOnly: false, group: 'tasks' },
  { tool: 'update_task', title: 'Update a task', source: 'otterflo', readOnly: false, group: 'tasks' },
  { tool: 'next_task', title: 'Next task', source: 'otterflo', readOnly: true, group: 'read' },
];

/**
 * A coding agent's own tools in its sandbox, by the rule keys the harness reads. `edit` covers
 * writing and patching files; `glob`, `grep` and `skill` follow `read` unless they have a rule.
 */
export const SANDBOX_TOOLS: readonly ToolInfo[] = [
  { tool: 'shell', title: 'Run commands', source: 'sandbox', readOnly: false, group: 'shell' },
  { tool: 'edit', title: 'Edit files', source: 'sandbox', readOnly: false, group: 'code' },
  { tool: 'read', title: 'Read files', source: 'sandbox', readOnly: true, group: 'read' },
  { tool: 'glob', title: 'Find files', source: 'sandbox', readOnly: true, follows: 'read', group: 'read' },
  { tool: 'grep', title: 'Search in files', source: 'sandbox', readOnly: true, follows: 'read', group: 'read' },
  { tool: 'skill', title: 'Use skills', source: 'sandbox', readOnly: true, follows: 'read', group: 'read' },
  { tool: 'webfetch', title: 'Fetch web pages', source: 'sandbox', readOnly: false, group: 'web' },
];

/**
 * The data source tools (src/sources/lib/source-tools.ts, contracts/data-sources.md), served by
 * the same MCP server. All three only read; `query_source` still asks by default (ASK_BY_DEFAULT).
 */
export const SOURCE_TOOLS: readonly ToolInfo[] = [
  { tool: 'list_sources', title: 'List data sources', source: 'otterflo', readOnly: true, group: 'data' },
  { tool: 'describe_source', title: 'Describe a data source', source: 'otterflo', readOnly: true, group: 'data' },
  { tool: 'query_source', title: 'Query a data source', source: 'otterflo', readOnly: true, group: 'data' },
];

/**
 * The automations tools (src/automations/lib/automation-tools.ts, contracts/automations.md), served
 * by the same MCP server. Listing only reads; making and changing an automation asks by default.
 */
export const AUTOMATION_TOOLS: readonly ToolInfo[] = [
  { tool: 'list_automations', title: 'List automations', source: 'otterflo', readOnly: true, group: 'automations' },
  { tool: 'create_automation', title: 'Create an automation', source: 'otterflo', readOnly: false, group: 'automations' },
  { tool: 'update_automation', title: 'Update an automation', source: 'otterflo', readOnly: false, group: 'automations' },
];

/**
 * post_message (src/chats/lib/post-tools.ts, contracts/agent-runs.md, "Posts and the session"), for
 * runs with posts. It writes, but only where the run already works, so it runs by default
 * (ALLOW_BY_DEFAULT).
 */
export const POST_TOOLS: readonly ToolInfo[] = [{ tool: 'post_message', title: 'Post a message', source: 'otterflo', readOnly: false, group: 'post' }];

export const TOOL_CATALOG: readonly ToolInfo[] = [...OTTERFLO_TOOLS, ...SOURCE_TOOLS, ...AUTOMATION_TOOLS, ...SANDBOX_TOOLS, ...POST_TOOLS];

/**
 * Tools that change something but run when no rule is set: post_message writes only to the run's
 * own chat or task. A workspace or a person can set it to Ask or Off.
 */
export const ALLOW_BY_DEFAULT: ReadonlySet<string> = new Set(['post_message']);

/**
 * Tools that only read but ask when no rule is set: a query sends rows of the workspace's data to
 * the agent's model provider. A workspace or a person can set them to Allowed.
 */
export const ASK_BY_DEFAULT: ReadonlySet<string> = new Set(['query_source']);

/**
 * Tools whose rule can only be Allowed or Off: a sandbox can't ask before each connection. With no
 * rule they are Off, and a rule that would make them ask (a `*` of Ask) makes them Off too.
 */
export const NO_ASK_TOOLS: ReadonlySet<string> = new Set(['webfetch']);

const ALL_RULES: readonly ToolRuleValue[] = ['allowed', 'ask', 'off'];

/** The rules a tool can be set to. */
export function rulesTaken(tool: string): ToolRuleValue[] {
  return NO_ASK_TOOLS.has(tool) ? ['allowed', 'off'] : [...ALL_RULES];
}

/** The rule a tool follows with no rule of its own and no `*` rule. */
export function defaultRule(tool: string, readOnly: boolean): ToolRuleValue {
  if (NO_ASK_TOOLS.has(tool)) return 'off';
  if (ASK_BY_DEFAULT.has(tool)) return 'ask';
  if (ALLOW_BY_DEFAULT.has(tool)) return 'allowed';
  return readOnly ? 'allowed' : 'ask';
}

/**
 * The tools for the settings page, by group in TOOL_GROUPS' order (the catalog's order within a
 * group), each with its group's id and title, its `default` (no rule set) and the rules it `takes`.
 * Groups without tools don't appear.
 */
export function toolsByGroup(
  catalog: readonly ToolInfo[] = TOOL_CATALOG,
): Array<Omit<ToolInfo, 'group'> & { group: ToolGroup; default: ToolRuleValue; takes: ToolRuleValue[] }> {
  return TOOL_GROUPS.flatMap((group) =>
    catalog
      .filter((tool) => tool.group === group.id)
      .map((tool) => ({
        ...tool,
        group: { id: group.id, title: group.title },
        default: defaultRule(tool.tool, tool.readOnly),
        takes: rulesTaken(tool.tool),
      })),
  );
}

/**
 * The rules a run gets, with the tools that take only Allowed or Off settled: one that would ask
 * (no rule and no `*`, a `*` of Ask, or an old stored Ask) is Off, written out, so the runner, the
 * runner and the harnesses never fall back to Ask for it. One that follows a `*` of Allowed or Off
 * (Full access, or the workspace's own) is left to follow it.
 */
export function settleNoAskTools(rules: Record<string, ToolRuleValue>): Record<string, ToolRuleValue> {
  const settled = { ...rules };
  for (const tool of NO_ASK_TOOLS) {
    const rule = settled[tool] ?? settled['*'];
    if (rule === undefined || rule === 'ask') settled[tool] = 'off';
  }
  return settled;
}

/**
 * The rule for a tool call: the tool's own rule, else the workspace's `*` rule, else the default,
 * where tools that only read (MCP `readOnlyHint`) are allowed, webfetch is off and every other
 * tool asks. The runner decides the same way for a coding agent's own tools; runs get
 * webfetch settled in their rules (settleNoAskTools), so no one falls back to Ask for it.
 */
export function ruleForTool(tool: string, rules: Record<string, ToolRuleValue>, readOnly: boolean): ToolRuleValue {
  const rule = rules[tool] ?? rules['*'] ?? defaultRule(tool, readOnly);
  // webfetch never asks: Ask means Off for it.
  return NO_ASK_TOOLS.has(tool) && rule === 'ask' ? 'off' : rule;
}
