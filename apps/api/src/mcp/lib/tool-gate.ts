// Rules on the MCP server for agent runs (contracts/agent-runs.md, "Approvals"). A run token's
// calls follow the run's Allowed / Ask / Off rules, with its mode applied: Off tools are not
// listed and are refused, Ask tools wait for the person's approval, Allowed tools run. Local
// sessions (OAuth connections and API keys) follow their person's rules the same way: LocalToolGate.
import type { CallToolResult, InputRequiredResult, RegisteredTool, ServerContext } from '@modelcontextprotocol/server';
import type { ToolRuleValue } from '../../tool-rules/entities/tool-rule.entity.js';
import { askLocks, OWN_BRANCH_TOOLS, planLocks, ruleForTool, ruleKeyOf } from '../../tool-rules/lib/tool-catalog.js';
import { PLAN_TOOL, planLockedText } from '../../plans/lib/plan-words.js';
import type { HeldRun, McpApprovalsService } from '../services/mcp-approvals.service.js';
import type { CardText } from './approval-text.js';

/**
 * How one call is ruled when its tool's own rule isn't the whole story (contracts/agent-swarms.md,
 * "Approvals", "A lead that stays"). Null keeps the tool's rule as it is.
 */
export interface CallRule {
  /** The rule this call follows instead: a follow-up run follows `start_helpers`', a lead's plan file is Allowed. */
  rule?: ToolRuleValue;
  /** It asks even where its rule allows it, Off still holding: a private chat's start, a helper on the person's plan. */
  alwaysAsk?: boolean;
  /** Its card's own words, and what the card carries beside its input (a start card's `start`). */
  card?: CardText & { card?: Record<string, unknown> };
  /** The call can't go ahead: its own tool error, before anyone is asked. */
  refusal?: CallToolResult;
}

/** A gate's per-call rules: the helper tools', the decision cards' and the plan file's. */
export type CallRules = (tool: string, args: Record<string, unknown>, rules: Record<string, ToolRuleValue>) => Promise<CallRule | null>;

const STRICTNESS: Record<ToolRuleValue, number> = { allowed: 0, ask: 1, off: 2 };

/** The strictest of some rules: Off over Ask over Allowed. */
export function stricterRule(...rules: ToolRuleValue[]): ToolRuleValue {
  return rules.reduce<ToolRuleValue>((strictest, rule) => (STRICTNESS[rule] > STRICTNESS[strictest] ? rule : strictest), 'allowed');
}

/** Per-call rules tried in turn: the first that rules a call does. */
export function composeCallRules(...each: Array<CallRules | null | undefined>): CallRules | undefined {
  const rules = each.filter((one): one is CallRules => !!one);
  if (!rules.length) return undefined;
  return async (tool, args, current) => {
    for (const one of rules) {
      const ruled = await one(tool, args, current);
      if (ruled) return ruled;
    }
    return null;
  };
}

/**
 * A call's rule as a gate makes it, without asking anyone: for work one tool does as another would
 * (generate_image adding its image to a design as design_add_asset does). `answered`: the call's
 * person already allowed it on its card, whose words covered this too. `refusal`: a per-call
 * check's own words.
 */
export function ruleOfCall(tool: string, readOnly: boolean, rules: Record<string, ToolRuleValue>, special: CallRule | null, answered: boolean): { rule: ToolRuleValue; refusal?: string } {
  if (special?.refusal) {
    const said = special.refusal.content.find((part) => part.type === 'text') as { text?: string } | undefined;
    return { rule: 'off', ...(said?.text ? { refusal: said.text } : {}) };
  }
  const rule = special?.rule ?? ruleForTool(ruleKeyOf(tool), rules, readOnly);
  return { rule: rule === 'allowed' && special?.alwaysAsk && !answered ? 'ask' : rule };
}

/** Whether a tool is Off under these rules, by its rule key (`ask_to_merge` is `merge_pull_request`'s). */
export function offUnder(rules: Record<string, ToolRuleValue>, tool: string): boolean {
  return (rules[ruleKeyOf(tool)] ?? rules['*']) === 'off';
}

/** Decides, call by call, whether a tool runs. */
export interface ToolGate {
  /** Off tools: not listed, and refused when called. */
  isOff(tool: string): boolean;
  /**
   * Before a tool runs: null to run it now, or what to answer instead (a tool error, a `waiting`
   * answer, or a 2026-07-28 client's `input_required`). `call` is the SDK's context of the call,
   * for progress and elicitation.
   */
  check(tool: string, readOnly: boolean, args: Record<string, unknown>, call?: ServerContext): Promise<CallToolResult | InputRequiredResult | null>;
}

export function offMessage(tool: string): string {
  return `${tool} is turned off in this workspace, so this run can't use it. Carry on without it.`;
}

export const offResult = (tool: string): CallToolResult => ({ isError: true, content: [{ type: 'text', text: offMessage(tool) }] });

/** A change tool's refusal while the run plans first (contracts/agent-runs.md, "Plan first"). */
export const planLockedResult = (tool: string): CallToolResult => ({ isError: true, content: [{ type: 'text', text: planLockedText(tool) }] });

/** The gate for one request made with a run token. */
export class RunToolGate implements ToolGate {
  constructor(
    private readonly options: {
      run: HeldRun;
      /**
       * The run's rules now, with its mode applied (RunsService.rulesFor). For a run that plans first
       * and is still planning, the rules it gets once its plan is approved: see `planning`.
       */
      rules: Record<string, ToolRuleValue>;
      /** Those rules read again, once a card was answered: a tool turned off while it waited stays off. */
      rulesNow?: () => Promise<Record<string, ToolRuleValue>>;
      /**
       * The run plans first and its plan isn't approved yet (contracts/agent-runs.md, "Plan first"): every
       * tool that changes something (planLocks) stays listed, as it will run once the plan is approved, but
       * is refused, saying to propose the plan first.
       */
      planning?: boolean;
      /**
       * The run is in the Ask permission mode (contracts/agent-runs.md, "Ask"): every tool that changes
       * something (askLocks) asks, whatever its rule allows, Off still holding. `rules` have it for the
       * tools the catalog knows; this covers every call by `readOnlyHint`, and the per-call rules.
       */
      asks?: boolean;
      approvals: McpApprovalsService;
      /** Aborts when the agent hangs up. */
      signal: AbortSignal;
      /**
       * Whether a call of an OWN_BRANCH_TOOLS tool names the run's own conversation's branch, where
       * it runs with no rule set (contracts/github.md, "The push rule"). Without it, it asks.
       */
      ownBranch?: (tool: string, args: Record<string, unknown>) => Promise<boolean>;
      /** Calls whose rule isn't their tool's plain rule (CallRule). */
      callRules?: CallRules;
      /** Hears a call its person allowed on its card, with the call's own arguments: a plan helper's start needs it. */
      onAnswered?: (tool: string, args: Record<string, unknown>, answered: { by: string; approvalId: string }) => void;
    },
  ) {}

  isOff(tool: string): boolean {
    // propose_plan is how a run that plans first goes on: never Off.
    if (tool === PLAN_TOOL) return false;
    return offUnder(this.options.rules, tool);
  }

  async check(tool: string, readOnly: boolean, args: Record<string, unknown>, call?: ServerContext): Promise<CallToolResult | null> {
    // Its plan card is the ask (contracts/agent-runs.md, "Plan first").
    if (tool === PLAN_TOOL) return null;
    if (this.options.planning && planLocks(tool, readOnly)) return planLockedResult(tool);
    const special = (await this.options.callRules?.(tool, args, this.options.rules)) ?? null;
    if (special?.refusal) return special.refusal;
    let rule = special?.rule ?? ruleForTool(ruleKeyOf(tool), this.options.rules, readOnly);
    const unset = this.options.rules[tool] === undefined && this.options.rules['*'] === undefined;
    if (rule === 'ask' && unset && OWN_BRANCH_TOOLS.has(tool) && (await this.options.ownBranch?.(tool, args).catch(() => false))) rule = 'allowed';
    if (rule === 'off') return offResult(tool);
    if (rule === 'allowed' && special?.alwaysAsk) rule = 'ask';
    if (rule === 'allowed' && this.options.asks && askLocks(tool, readOnly)) rule = 'ask';
    if (rule === 'allowed') return null;
    // Progress every 15 seconds while it waits, when the client asked for it (contracts/agents-anywhere.md, "Waiting").
    const token = call?.mcpReq._meta?.progressToken;
    const progress =
      call && token !== undefined
        ? (elapsed: number) => call.mcpReq.notify({ method: 'notifications/progress', params: { progressToken: token, progress: elapsed, message: 'Waiting for an approval' } })
        : undefined;
    const { onAnswered, rulesNow } = this.options;
    const held = await this.options.approvals.hold({
      run: this.options.run,
      tool,
      args,
      signal: this.options.signal,
      progress,
      ...(special?.card ? { card: special.card } : {}),
      ...(onAnswered ? { onAllowed: (answered: { by: string; approvalId: string }) => onAnswered(tool, args, answered) } : {}),
    });
    // Off holds over a yes to a card from before it.
    return held === null && rulesNow && offUnder(await rulesNow(), tool) ? offResult(tool) : held;
  }
}

type Handler = (args: Record<string, unknown>, extra: unknown) => CallToolResult | InputRequiredResult | Promise<CallToolResult | InputRequiredResult>;
/** A check of a tool's input before its rule: a message saying what's wrong, or null. */
export type Precheck = (args: Record<string, unknown>) => string | null;

/**
 * Puts a gate in front of a server's tools: Off tools are removed, so they are not listed, and
 * every other tool asks the gate before it runs.
 */
export function applyGate(tools: Record<string, RegisteredTool>, gate: ToolGate, prechecks: Readonly<Record<string, Precheck>> = {}): void {
  for (const [name, tool] of Object.entries(tools)) {
    if (gate.isOff(name)) {
      tool.remove();
      continue;
    }
    const readOnly = tool.annotations?.readOnlyHint === true;
    const handler = tool.handler as unknown as Handler;
    const precheck = prechecks[name];
    const gated: Handler = async (args, extra) => {
      // Input the schema can't refuse on its own (write_file's one of content and contentBase64):
      // refused before the gate, so it never makes a card.
      const problem = precheck?.(args ?? {});
      if (problem) return { isError: true, content: [{ type: 'text', text: problem }] };
      return (await gate.check(name, readOnly, args ?? {}, extra as ServerContext)) ?? handler(args, extra);
    };
    tool.update({ callback: gated as never });
  }
}
