// Rules on the MCP server for agent runs (contracts/agent-runs.md, "Approvals"). A run token's
// calls follow the run's Allowed / Ask / Off rules, with its mode applied: Off tools are not
// listed and are refused, Ask tools wait for the person's approval, Allowed tools run. Local
// sessions (OAuth connections and API keys) follow their person's rules the same way: LocalToolGate.
import type { CallToolResult, InputRequiredResult, RegisteredTool, ServerContext } from '@modelcontextprotocol/server';
import type { ToolRuleValue } from '../../tool-rules/entities/tool-rule.entity.js';
import { OWN_BRANCH_TOOLS, ruleForTool } from '../../tool-rules/lib/tool-catalog.js';
import type { HeldRun, McpApprovalsService } from '../services/mcp-approvals.service.js';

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

/** The gate for one request made with a run token. */
export class RunToolGate implements ToolGate {
  constructor(
    private readonly options: {
      run: HeldRun;
      /** The run's rules now, with its mode applied (RunsService.rulesFor). */
      rules: Record<string, ToolRuleValue>;
      approvals: McpApprovalsService;
      /** Aborts when the agent hangs up. */
      signal: AbortSignal;
      /**
       * Whether a call of an OWN_BRANCH_TOOLS tool names the run's own conversation's branch, where
       * it runs with no rule set (contracts/github.md, "The push rule"). Without it, it asks.
       */
      ownBranch?: (tool: string, args: Record<string, unknown>) => Promise<boolean>;
    },
  ) {}

  isOff(tool: string): boolean {
    return (this.options.rules[tool] ?? this.options.rules['*']) === 'off';
  }

  async check(tool: string, readOnly: boolean, args: Record<string, unknown>, call?: ServerContext): Promise<CallToolResult | null> {
    let rule = ruleForTool(tool, this.options.rules, readOnly);
    const unset = this.options.rules[tool] === undefined && this.options.rules['*'] === undefined;
    if (rule === 'ask' && unset && OWN_BRANCH_TOOLS.has(tool) && (await this.options.ownBranch?.(tool, args).catch(() => false))) rule = 'allowed';
    if (rule === 'off') return offResult(tool);
    if (rule === 'allowed') return null;
    // Progress every 15 seconds while it waits, when the client asked for it (contracts/agents-anywhere.md, "Waiting").
    const token = call?.mcpReq._meta?.progressToken;
    const progress =
      call && token !== undefined
        ? (elapsed: number) => call.mcpReq.notify({ method: 'notifications/progress', params: { progressToken: token, progress: elapsed, message: 'Waiting for an approval' } })
        : undefined;
    return this.options.approvals.hold({ run: this.options.run, tool, args, signal: this.options.signal, progress });
  }
}

type Handler = (args: Record<string, unknown>, extra: unknown) => CallToolResult | InputRequiredResult | Promise<CallToolResult | InputRequiredResult>;

/**
 * Puts a gate in front of a server's tools: Off tools are removed, so they are not listed, and
 * every other tool asks the gate before it runs.
 */
export function applyGate(tools: Record<string, RegisteredTool>, gate: ToolGate): void {
  for (const [name, tool] of Object.entries(tools)) {
    if (gate.isOff(name)) {
      tool.remove();
      continue;
    }
    const readOnly = tool.annotations?.readOnlyHint === true;
    const handler = tool.handler as unknown as Handler;
    const gated: Handler = async (args, extra) => (await gate.check(name, readOnly, args ?? {}, extra as ServerContext)) ?? handler(args, extra);
    tool.update({ callback: gated as never });
  }
}
