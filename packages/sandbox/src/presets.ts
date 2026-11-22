// Run modes (docs/architecture.md, "Approvals and budgets") as Allowed / Ask / Off rules. A
// mode sets the run's starting point; the workspace's own rules still apply on top. They follow
// T3 Code's permission modes; its "Auto", which leans on each vendor's AI reviewer, has no
// counterpart here (see docs/specs/coding-harness-spike.md).
import type { Rule } from './types.js';

export type ApprovalPreset = 'ask-before-changes' | 'accept-edits' | 'full-access';

/** Otterflo MCP tools that only read. */
const WORKSPACE_READS: Record<string, Rule> = {
  list_files: 'allowed',
  read_file: 'allowed',
  search_files: 'allowed',
  list_versions: 'allowed',
};

const ASK_BEFORE_CHANGES: Record<string, Rule> = { '*': 'ask', read: 'allowed', ...WORKSPACE_READS };

export const APPROVAL_PRESETS: Record<ApprovalPreset, Readonly<Record<string, Rule>>> = {
  /** The default. Reads run; edits, commands, web access and workspace writes ask. (T3 Code: Supervised.) */
  'ask-before-changes': ASK_BEFORE_CHANGES,
  /** Edits in the sandbox run; commands, web access and workspace writes ask. (T3 Code: Auto-accept edits.) */
  'accept-edits': { ...ASK_BEFORE_CHANGES, edit: 'allowed' },
  /** Nothing asks. Tools the workspace turned off stay off. (T3 Code: Full access.) */
  'full-access': { '*': 'allowed' },
};

/**
 * A mode with the workspace's rules on top. Off in the workspace always wins; otherwise a
 * tool runs if either allows it, and asks if neither does. When the workspace's default is
 * Off, the mode can't open anything the workspace did not allow itself.
 */
export function rulesForPreset(preset: ApprovalPreset, workspace: Record<string, Rule>): Record<string, Rule> {
  if (workspace['*'] === 'off') return { ...workspace };
  const base = APPROVAL_PRESETS[preset];
  const result: Record<string, Rule> = {};
  for (const key of new Set([...Object.keys(base), ...Object.keys(workspace)])) {
    const mine = workspace[key];
    const theirs = base[key] ?? (key === '*' ? undefined : base['*']);
    if (mine === 'off') result[key] = 'off';
    else if (mine === 'allowed' || theirs === 'allowed') result[key] = 'allowed';
    else result[key] = 'ask';
  }
  return result;
}
