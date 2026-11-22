// Run rules as Claude Code managed settings (/etc/claude-code/managed-settings.json). Managed
// settings outrank project settings, so a workspace's own .claude/settings.json can't loosen
// them, and Agent SDK sessions read them. Claude Code checks deny, then ask, then allow.
// https://code.claude.com/docs/en/permissions, https://code.claude.com/docs/en/managed-settings
import { mcpServerNames, ruleFor, type McpServerRef, type ToolRef } from '../opencode/permissions.js';
import type { Rule } from '../types.js';

export const CLAUDE_MANAGED_SETTINGS_PATH = '/etc/claude-code/managed-settings.json';

const sandbox = (name: string, ruleKey = name): ToolRef => ({ ruleKey, tool: { name, server: 'sandbox' } });

/** Claude Code's built-in tools and the Otterflo tool each one is. */
const CLAUDE_TOOLS: [string, ToolRef][] = [
  ['Bash', sandbox('shell')],
  ['Edit', sandbox('edit')],
  ['Write', sandbox('write', 'edit')],
  ['NotebookEdit', sandbox('edit')],
  ['Read', sandbox('read')],
  ['Glob', sandbox('glob')],
  ['Grep', sandbox('grep')],
  ['WebFetch', sandbox('webfetch')],
  ['WebSearch', sandbox('websearch')],
  ['Skill', sandbox('skill')],
];

/** Rule keys for sandbox tools, so the other keys are MCP tool names. */
const SANDBOX_KEYS = new Set(['shell', 'bash', 'edit', 'write', 'patch', 'read', 'glob', 'grep', 'skill', 'webfetch', 'websearch', 'external_directory']);

/** Claude Code's name for an MCP server: characters such as `.` or spaces become `_`. */
function claudeServerName(name: string): string {
  return name.replace(/[^A-Za-z0-9_-]/g, '_');
}

export function claudeManagedSettings(rules: Record<string, Rule>, servers: McpServerRef[]): Record<string, unknown> {
  const lists: Record<Rule, string[]> = { allowed: [], ask: [], off: [] };
  for (const [tool, ref] of CLAUDE_TOOLS) lists[ruleFor(ref, rules)].push(tool);

  // MCP tools with a rule of their own. The rest fall to Claude Code's default, which asks in
  // the "default" mode, and the harness answers by the run's rules. A server-wide ask or deny
  // would beat every allow for one of its tools, because Claude Code checks deny and ask
  // first, so only a server-wide allow is written.
  for (const [original] of mcpServerNames(servers)) {
    const server = claudeServerName(original);
    const tools = new Set<string>();
    for (const key of Object.keys(rules)) {
      const colon = key.indexOf(':');
      if (colon > 0) {
        if (key.slice(0, colon).toLowerCase() === original.toLowerCase()) tools.add(key.slice(colon + 1));
      } else if (key !== '*' && !SANDBOX_KEYS.has(key.toLowerCase())) {
        tools.add(key);
      }
    }
    for (const tool of tools) {
      const rule = ruleFor({ ruleKey: tool, tool: { name: tool, server: original } }, rules);
      if (tool === '*') {
        if (rule === 'allowed') lists.allowed.push(`mcp__${server}__*`);
      } else {
        lists[rule].push(`mcp__${server}__${tool}`);
      }
    }
  }

  return {
    permissions: {
      allow: lists.allowed,
      ask: lists.ask,
      // Nobody can answer Claude's questions during a run; it says what it needs instead.
      deny: [...lists.off, 'AskUserQuestion'],
      defaultMode: 'default',
      disableBypassPermissionsMode: 'disable',
      disableAutoMode: 'disable',
    },
    // Only these rules count: a workspace's .claude/settings.json can't add allow rules or hooks.
    allowManagedPermissionRulesOnly: true,
    allowManagedHooksOnly: true,
  };
}
