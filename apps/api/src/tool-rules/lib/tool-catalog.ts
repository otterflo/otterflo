// The tools an agent run can use, for the tool rules settings page, and how a rule is found for
// one. Framework-free. One set of rules covers both kinds of tool:
// - The Otterflo MCP tools (files, tasks), enforced by the API's MCP server for run tokens.
// - The sandbox's own tools, used by coding agents inside their sandbox and enforced by the
//   harness (packages/sandbox, "Rule keys a harness reads").
import type { ToolRuleValue } from '../entities/tool-rule.entity.js';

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
}

/**
 * The Otterflo MCP server's tools (src/mcp/lib/mcp-server.ts). `readOnly` is their `readOnlyHint`;
 * a unit test keeps this list in step with the server.
 */
export const OTTERFLO_TOOLS: readonly ToolInfo[] = [
  { tool: 'list_files', title: 'List files', source: 'otterflo', readOnly: true },
  { tool: 'read_file', title: 'Read a file', source: 'otterflo', readOnly: true },
  { tool: 'write_file', title: 'Write a file', source: 'otterflo', readOnly: false },
  { tool: 'search_files', title: 'Search files', source: 'otterflo', readOnly: true },
  { tool: 'list_versions', title: 'List versions', source: 'otterflo', readOnly: true },
  { tool: 'restore_version', title: 'Restore a version', source: 'otterflo', readOnly: false },
  { tool: 'list_tasks', title: 'List tasks', source: 'otterflo', readOnly: true },
  { tool: 'get_task', title: 'Get a task', source: 'otterflo', readOnly: true },
  { tool: 'create_task', title: 'Create a task', source: 'otterflo', readOnly: false },
  { tool: 'update_task', title: 'Update a task', source: 'otterflo', readOnly: false },
  { tool: 'next_task', title: 'Next task', source: 'otterflo', readOnly: true },
];

/**
 * A coding agent's own tools in its sandbox, by the rule keys the harness reads. `edit` covers
 * writing and patching files; `glob`, `grep` and `skill` follow `read` unless they have a rule.
 */
export const SANDBOX_TOOLS: readonly ToolInfo[] = [
  { tool: 'shell', title: 'Run commands', source: 'sandbox', readOnly: false },
  { tool: 'edit', title: 'Edit files', source: 'sandbox', readOnly: false },
  { tool: 'read', title: 'Read files', source: 'sandbox', readOnly: true },
  { tool: 'glob', title: 'Find files', source: 'sandbox', readOnly: true, follows: 'read' },
  { tool: 'grep', title: 'Search in files', source: 'sandbox', readOnly: true, follows: 'read' },
  { tool: 'skill', title: 'Use skills', source: 'sandbox', readOnly: true, follows: 'read' },
  { tool: 'webfetch', title: 'Fetch web pages', source: 'sandbox', readOnly: false },
];

export const TOOL_CATALOG: readonly ToolInfo[] = [...OTTERFLO_TOOLS, ...SANDBOX_TOOLS];

/**
 * The rule for a tool call: the tool's own rule, else the workspace's `*` rule, else the default,
 * where tools that only read (MCP `readOnlyHint`) are allowed and every other tool asks. The
 * agent worker decides the same way (apps/agents/src/otterflo/tools.ts).
 */
export function ruleForTool(tool: string, rules: Record<string, ToolRuleValue>, readOnly: boolean): ToolRuleValue {
  return rules[tool] ?? rules['*'] ?? (readOnly ? 'allowed' : 'ask');
}
