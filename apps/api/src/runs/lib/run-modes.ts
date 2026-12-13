// Run modes (contracts/agent-runs.md, "Run modes"). Framework-free.
import type { ToolRuleValue } from '../../tool-rules/entities/tool-rule.entity.js';
import {
  askLocks,
  AUTO_BY_DEFAULT,
  offeredToRuns,
  planLocks,
  ruleForTool,
  type RunPlace,
  settleNoAskTools,
  stricterRule,
  TOOL_CATALOG,
  writeSandboxRules,
} from '../../tool-rules/lib/tool-catalog.js';
import { RUN_MODES, type RunMode, type RunSandbox } from './run-types.js';

/**
 * Tools Accept edits lets run without asking: the Otterflo MCP tools that only add versions to
 * files and tasks (which can be kept or rewound; convert_document saves a file as write_file does),
 * and the sandbox's `edit` tool (it changes the sandbox's copy; changed files are saved as versions
 * when the run ends). `restore_version` still asks in Accept edits, and so does the sandbox's `shell`.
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
 * mode on top. Off always holds, and when the workspace's `*` rule is Off, a mode can't open
 * anything the workspace did not allow itself.
 * - `ask_before_changes`: the tools that became Auto (AUTO_BY_DEFAULT) ask when nothing is set
 *   for them, as every change did before Auto: no rule of their own and no `*` rule.
 * - `accept_edits`: the same, then the edit tools run without asking.
 * - `auto` (the default): the rules as they are, with the catalog's defaults.
 * - `full_access`: every tool that isn't Off runs without asking.
 */
export function rulesForMode(mode: RunMode, rules: Record<string, ToolRuleValue>): Record<string, ToolRuleValue> {
  if (rules['*'] === 'off' || mode === 'auto') return { ...rules };
  if (mode === 'full_access') {
    const open: Record<string, ToolRuleValue> = {};
    for (const [tool, rule] of Object.entries(rules)) open[tool] = rule === 'off' ? 'off' : 'allowed';
    return { ...open, '*': 'allowed' };
  }
  const result = { ...rules };
  if (result['*'] === undefined) for (const tool of AUTO_BY_DEFAULT) if (result[tool] === undefined) result[tool] = 'ask';
  if (mode === 'accept_edits') for (const tool of EDIT_TOOLS) if (result[tool] !== 'off') result[tool] = 'allowed';
  return result;
}

/**
 * Everything a run's rules go through, in order: its mode, webfetch settled to Allowed or Off
 * (settled after the mode, which can open it), and every sandbox tool's rule written out for the
 * run's place (contracts/agent-runs.md, "Rule keys").
 */
export function runRules(mode: RunMode, rules: Record<string, ToolRuleValue>, place: RunPlace = 'sandbox'): Record<string, ToolRuleValue> {
  return writeSandboxRules(settleNoAskTools(rulesForMode(mode, rules)), place);
}

/**
 * A run's `rules` in its context, and on a person's Mac its `driveEdits` (contracts/agent-runs.md,
 * "A person's Mac"): edits inside the drive or the conversation's own worktree follow `driveEdits`
 * (the run's `edit` rule: versions or the branch undo them), and `rules.edit` is the rule for edits
 * anywhere else on the Mac, the stricter of `edit` and `shell`, since nothing undoes those. An app
 * from before `driveEdits` reads only `rules.edit`, so it keeps asking before edits.
 */
export function macRules(
  run: { sandbox?: RunSandbox | null },
  rules: Record<string, ToolRuleValue>,
): { rules: Record<string, ToolRuleValue>; driveEdits?: ToolRuleValue } {
  if (run.sandbox?.kind !== 'mac' || !rules.edit || !rules.shell) return { rules };
  return { rules: { ...rules, edit: stricterRule(rules.edit, rules.shell) }, driveEdits: rules.edit };
}

/**
 * The rules of a run that plans first and hasn't had its plan approved (contracts/agent-runs.md,
 * "Plan first"): its rules after approval, with every tool that changes something Off (planLocks),
 * written out by name so the runner and the agents' own settings see each one. What only reads,
 * and the tools a planning run keeps, follow the rules as they are.
 */
export function planningRules(rules: Record<string, ToolRuleValue>): Record<string, ToolRuleValue> {
  const planning = { ...rules };
  for (const tool of TOOL_CATALOG) if (offeredToRuns(tool.tool) && planLocks(tool.tool, tool.readOnly)) planning[tool.tool] = 'off';
  return planning;
}

/** The rule keys the tool catalog knows. */
const CATALOG_KEYS: ReadonlySet<string> = new Set(TOOL_CATALOG.map((tool) => tool.tool));

/**
 * The rules of a run in the Ask permission mode (contracts/agent-runs.md, "Ask"), on top of its
 * mode's: every tool that changes something (askLocks) asks, written out by name so the runner and
 * the agents' own settings see each one; Off stays Off, and what only reads keeps its rule. A rule
 * the catalog doesn't know (another MCP server's tool, an agent's own) that allows its tool asks
 * instead: nothing says it only reads. When `*` lets every tool run (Full access, or a `*` of
 * Allowed), it asks instead, for the same tools, and the catalog's tools that only read (and the
 * ones Ask keeps) keep the rule they had through it, written out; one that follows another (`glob`,
 * `grep` and `skill` follow `read`) gets that tool's rule.
 */
export function askRules(rules: Record<string, ToolRuleValue>): Record<string, ToolRuleValue> {
  const result = { ...rules };
  const openStar = rules['*'] === 'allowed';
  for (const tool of TOOL_CATALOG) {
    if (!offeredToRuns(tool.tool)) continue;
    // A tool that follows another, with no rule of its own, goes on following it once `*` asks.
    if (tool.follows) {
      if (openStar && result[tool.tool] === undefined) result[tool.tool] = ruleForTool(tool.follows, rules, tool.readOnly);
      continue;
    }
    const rule = ruleForTool(tool.tool, rules, tool.readOnly);
    if (askLocks(tool.tool, tool.readOnly)) result[tool.tool] = rule === 'off' ? 'off' : 'ask';
    else if (openStar && result[tool.tool] === undefined) result[tool.tool] = rule;
  }
  for (const [key, rule] of Object.entries(rules)) {
    if (key !== '*' && !CATALOG_KEYS.has(key) && rule === 'allowed') result[key] = 'ask';
  }
  if (openStar) result['*'] = 'ask';
  return result;
}
