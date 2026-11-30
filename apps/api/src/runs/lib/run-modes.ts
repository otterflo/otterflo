// Run modes (contracts/agent-runs.md, "Run modes"). Framework-free.
import type { ToolRuleValue } from '../../tool-rules/entities/tool-rule.entity.js';
import { RUN_MODES, type RunMode } from './run-types.js';

/**
 * Tools Accept edits lets run without asking: the Otterflo MCP tools that only add versions to
 * files and tasks (which can be kept or rewound; convert_document saves a file as write_file does),
 * and the sandbox's `edit` tool (it changes the
 * sandbox's copy; changed files are saved as versions when the run ends). `restore_version`
 * still asks, because it rewinds someone's work, and so does the sandbox's `shell`.
 */
export const EDIT_TOOLS: readonly string[] = ['write_file', 'convert_document', 'create_task', 'update_task', 'edit'];

/** The modes from least to most a run may do without asking. */
export function modeRank(mode: RunMode): number {
  return RUN_MODES.indexOf(mode);
}

/** The lower of two modes: what a run gets when the workspace caps its mode. */
export function cappedMode(mode: RunMode, cap: RunMode): RunMode {
  return modeRank(mode) <= modeRank(cap) ? mode : cap;
}

/**
 * The rules a run follows: the person's rules (workspace and personal, merged), with the run's
 * mode on top. A mode only lets more run. Off always holds, and when the workspace's `*` rule
 * is Off, a mode can't open anything the workspace did not allow itself.
 * - `ask_before_changes`: the rules as they are.
 * - `accept_edits`: edit tools run without asking.
 * - `full_access`: every tool that isn't Off runs without asking.
 */
export function rulesForMode(mode: RunMode, rules: Record<string, ToolRuleValue>): Record<string, ToolRuleValue> {
  if (mode === 'ask_before_changes' || rules['*'] === 'off') return { ...rules };
  if (mode === 'full_access') {
    const open: Record<string, ToolRuleValue> = {};
    for (const [tool, rule] of Object.entries(rules)) open[tool] = rule === 'off' ? 'off' : 'allowed';
    return { ...open, '*': 'allowed' };
  }
  const result = { ...rules };
  for (const tool of EDIT_TOOLS) if (result[tool] !== 'off') result[tool] = 'allowed';
  return result;
}
