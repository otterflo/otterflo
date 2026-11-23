// Which Otterflo tool an ACP tool call is. Agents name their tools differently (OpenCode:
// `shell`, `otterflo_read_file`; Claude Code: `Bash`, `mcp__otterflo__read_file`), so this
// tries the call's name (MCP names, then known built-in names), then ACP's tool `kind`, and
// only then a title that looks like an MCP tool. A title can be what the agent runs: a shell
// command named `otterflo_read_file` must not pass for that MCP tool.
import { mcpServerNames, type McpServerRef, type ToolRef } from '../opencode/permissions.js';
import type { PermissionOption, ToolCall } from './protocol.js';

type SandboxTool = 'shell' | 'edit' | 'write' | 'patch' | 'read' | 'glob' | 'grep' | 'webfetch' | 'websearch' | 'skill';

const NAMES: Record<string, SandboxTool> = {
  shell: 'shell',
  bash: 'shell',
  exec: 'shell',
  exec_command: 'shell',
  shell_command: 'shell',
  local_shell: 'shell',
  run_command: 'shell',
  terminal: 'shell',
  edit: 'edit',
  multiedit: 'edit',
  str_replace: 'edit',
  notebookedit: 'edit',
  delete: 'edit',
  move: 'edit',
  write: 'write',
  create: 'write',
  patch: 'patch',
  apply_patch: 'patch',
  read: 'read',
  view: 'read',
  glob: 'glob',
  ls: 'glob',
  list: 'glob',
  grep: 'grep',
  search: 'grep',
  webfetch: 'webfetch',
  web_fetch: 'webfetch',
  fetch: 'webfetch',
  websearch: 'websearch',
  web_search: 'websearch',
  skill: 'skill',
};

const KINDS: Record<string, SandboxTool> = {
  execute: 'shell',
  edit: 'edit',
  delete: 'edit',
  move: 'edit',
  read: 'read',
  search: 'grep',
  fetch: 'webfetch',
};

/** Tool kinds that are the agent thinking or changing its own mode: no rule applies. */
export const INTERNAL_KINDS = new Set(['think', 'switch_mode']);

/** Agent tools that only look things up for the agent itself, such as Claude Code loading MCP tool schemas. */
export const INTERNAL_NAMES = new Set(['ToolSearch']);

/** Whether the call is the agent thinking, or looking up its own tools. A title counts only for calls of no known kind. */
export function isInternal(call: Pick<ToolCall, 'name' | 'kind' | 'title'>): boolean {
  if (INTERNAL_KINDS.has(call.kind ?? '')) return true;
  if (call.name) return INTERNAL_NAMES.has(call.name);
  return (!call.kind || call.kind === 'other') && INTERNAL_NAMES.has(call.title ?? '');
}

function sandbox(tool: SandboxTool): ToolRef {
  const ruleKey = tool === 'write' || tool === 'patch' ? 'edit' : tool;
  return { ruleKey, tool: { name: tool, server: 'sandbox' } };
}

/** The MCP tool a name stands for, such as `mcp__otterflo__read_file` or `otterflo_read_file`. */
function mcpTool(candidate: string | null | undefined, names: Map<string, string>): ToolRef | undefined {
  if (!candidate) return undefined;
  for (const [original, normalized] of names) {
    const prefixes = [`mcp__${normalized}__`, `mcp__${original}__`, `${normalized}_`, `${original}/`, `${original}.`, `${original}:`];
    for (const prefix of prefixes) {
      if (candidate.startsWith(prefix) && candidate.length > prefix.length) {
        const tool = candidate.slice(prefix.length);
        return { ruleKey: tool, tool: { name: tool, server: original } };
      }
    }
  }
  return undefined;
}

export function acpToolRef(call: Pick<ToolCall, 'name' | 'title' | 'kind'>, servers: McpServerRef[]): ToolRef {
  const names = mcpServerNames(servers);
  const byName = mcpTool(call.name, names);
  if (byName) return byName;
  const known = call.name ? NAMES[call.name.toLowerCase()] : undefined;
  if (known) return sandbox(known);
  const byKind = call.kind ? KINDS[call.kind] : undefined;
  if (byKind) return sandbox(byKind);
  // Some agents name an MCP tool only in the title. Trusted last, for calls of no known kind.
  const byTitle = call.name ? undefined : mcpTool(call.title, names);
  if (byTitle) return byTitle;
  const name = call.name || call.kind || 'tool';
  return { ruleKey: name, tool: { name, server: 'agent' } };
}

/** The option of a kind, falling back from `allow_always` to `allow_once` and back, and the same for rejects. */
export function pickOption(options: PermissionOption[], kind: 'allow_once' | 'allow_always' | 'reject_once'): PermissionOption | undefined {
  const order: PermissionOption['kind'][] =
    kind === 'reject_once' ? ['reject_once', 'reject_always'] : kind === 'allow_always' ? ['allow_always', 'allow_once'] : ['allow_once', 'allow_always'];
  for (const wanted of order) {
    const option = options.find((item) => item.kind === wanted);
    if (option) return option;
  }
  return undefined;
}
