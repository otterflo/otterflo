import type { ToolRuleValue } from '../entities/tool-rule.entity.js';

/**
 * The rules a person's runs follow, by tool name, with `*` as the workspace's default when it
 * set one. A person's own rule wins over the workspace's, except that the workspace's Off always
 * holds. Tools with no rule fall back to the catalog's default (defaultRule).
 */
export function mergeRules(
  workspace: Record<string, ToolRuleValue>,
  personal: Record<string, ToolRuleValue>,
): Record<string, ToolRuleValue> {
  const merged: Record<string, ToolRuleValue> = {};
  const tools = new Set([...Object.keys(workspace), ...Object.keys(personal)]);
  tools.delete('*');
  for (const tool of tools) {
    const fromWorkspace = workspace[tool] ?? workspace['*'];
    merged[tool] = fromWorkspace === 'off' ? 'off' : (personal[tool] ?? fromWorkspace)!;
  }
  if (workspace['*']) merged['*'] = workspace['*'];
  return merged;
}
