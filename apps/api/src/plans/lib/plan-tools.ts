// propose_plan on the MCP server (contracts/agent-runs.md, "Plan first"): a plan-first run proposes
// its plan, and the call waits on the plan card until its person approves it, asks for changes or
// cancels. For runs only. Framework-free but for the MCP SDK and zod.
import type { CallToolResult, McpServer, RegisteredTool } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { AppError } from '../../common/lib/errors.js';
import { ToolError } from '../../mcp/lib/paths.js';
import {
  MAX_PLAN_DETAILS_CHARS,
  MAX_PLAN_STEP_CHARS,
  MAX_PLAN_STEPS,
  MAX_PLAN_SUMMARY_CHARS,
  PLAN_TOOL,
  PLAN_TOOL_DESCRIPTION,
  type PlanInput,
} from './plan-words.js';

/** What propose_plan does for one run (PlansService). */
export interface PlanToolset {
  propose(input: PlanInput): Promise<CallToolResult>;
}

export const PLAN_TOOL_NAMES = [PLAN_TOOL] as const;

/** How a proposal ended, as the call's `structuredContent`. */
export const PLAN_RESULT_STATUSES = ['approved', 'changes_requested', 'canceled', 'not_planning'] as const;

export function registerPlanTools(server: McpServer, toolset: () => PlanToolset, tools: Record<string, RegisteredTool>, log: (error: unknown) => void = () => {}): void {
  tools[PLAN_TOOL] = server.registerTool(
    PLAN_TOOL,
    {
      title: 'Propose a plan',
      description: PLAN_TOOL_DESCRIPTION,
      inputSchema: {
        summary: z.string().trim().min(1).max(MAX_PLAN_SUMMARY_CHARS).describe('What you will do and why, in a few sentences.'),
        steps: z
          .array(z.string().trim().min(1).max(MAX_PLAN_STEP_CHARS))
          .min(1)
          .max(MAX_PLAN_STEPS)
          .describe(`1 to ${MAX_PLAN_STEPS} steps, in order, each one line: what you will change and where.`),
        details: z.string().trim().max(MAX_PLAN_DETAILS_CHARS).optional().describe('More the person may want before deciding, in Markdown: files, risks, open questions.'),
      },
      outputSchema: {
        status: z.enum(PLAN_RESULT_STATUSES),
        mode: z.string().optional().describe('Approved: the mode you work in now.'),
        permissionMode: z.string().optional().describe('Approved, in Ask: each change still waits for your person (`ask`).'),
        steps: z.array(z.string()).optional().describe('Approved: the steps to carry out.'),
        feedback: z.string().nullable().optional().describe('Changes asked: what the person wants changed.'),
      },
      // It posts a card and waits; it changes nothing in the workspace.
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args) => {
      try {
        return await toolset().propose(args as PlanInput);
      } catch (error) {
        if (error instanceof ToolError || error instanceof AppError) return { isError: true, content: [{ type: 'text', text: error.message }] };
        log(error);
        return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] };
      }
    },
  );
}
