// Rules on the MCP server for agent runs (contracts/agent-runs.md, "Approvals"). A run token's
// calls follow the run's Allowed / Ask / Off rules, with its mode applied: Off tools are not
// listed and are refused, Ask tools wait for the person's approval, Allowed tools run. Workspace
// API keys are not gated: they act as their owner, who answers for what their client does.
import type { RegisteredTool } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import type { ToolRuleValue } from '../../tool-rules/entities/tool-rule.entity.js';
import { ruleForTool } from '../../tool-rules/lib/tool-catalog.js';
import type { HeldRun, McpApprovalsService } from '../services/mcp-approvals.service.js';

/** Decides, call by call, whether a tool runs. */
export interface ToolGate {
  /** Off tools: not listed, and refused when called. */
  isOff(tool: string): boolean;
  /** Before a tool runs: null to run it now, or the tool error to answer with. */
  check(tool: string, readOnly: boolean, args: Record<string, unknown>): Promise<CallToolResult | null>;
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
      /** An allowed approval the caller sent in `X-Otterflo-Approval`. */
      grant: string | null;
      /** Aborts when the agent hangs up. */
      signal: AbortSignal;
    },
  ) {}

  isOff(tool: string): boolean {
    return (this.options.rules[tool] ?? this.options.rules['*']) === 'off';
  }

  async check(tool: string, readOnly: boolean, args: Record<string, unknown>): Promise<CallToolResult | null> {
    const rule = ruleForTool(tool, this.options.rules, readOnly);
    if (rule === 'off') return offResult(tool);
    if (rule === 'allowed') return null;
    return this.options.approvals.hold({ run: this.options.run, tool, args, grant: this.options.grant, signal: this.options.signal });
  }
}

type Handler = (args: Record<string, unknown>, extra: unknown) => CallToolResult | Promise<CallToolResult>;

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
    const gated: Handler = async (args, extra) => (await gate.check(name, readOnly, args ?? {})) ?? handler(args, extra);
    tool.update({ callback: gated as never });
  }
}
