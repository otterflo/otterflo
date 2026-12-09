// get_instructions and update_instructions on Otterflo's MCP server (contracts/agents-anywhere.md,
// "Instructions"), for every caller. update_instructions applies its own rule (a person's own
// layer changes at once; the workspace's and a team's follow the rule, and ask their owners and
// admins), so it is registered outside the record the server's gate wraps, and left out when
// the run's rule for it is Off.
import { Logger } from '@nestjs/common';
import type { McpServer, RegisteredTool } from '@modelcontextprotocol/server';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { AppError } from '../../common/lib/errors.js';
import { ToolError } from '../../mcp/lib/paths.js';
import type { ToolGate } from '../../mcp/lib/tool-gate.js';
import { LIMITS, MAX_PATCHES, MAX_REASON, SCOPES } from './instruction-rules.js';

const logger = new Logger('InstructionTools');

export interface GetInstructionsInput {
  scope?: (typeof SCOPES)[number];
  team?: string;
}

export interface UpdateInstructionsInput {
  scope: (typeof SCOPES)[number];
  team?: string;
  content?: string;
  patch?: Array<{ find: string; replace: string }>;
  baseVersion?: number;
  reason: string;
}

/** What the MCP server needs for one request's caller (InstructionToolsService.for). */
export interface InstructionToolset {
  get(input: GetInstructionsInput): Promise<unknown>;
  /** The tool's whole answer: done, waiting, or a held card's refusal. */
  update(input: UpdateInstructionsInput): Promise<CallToolResult>;
}

export const json = (value: unknown): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });

async function guard(call: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof ToolError || error instanceof AppError) return { isError: true, content: [{ type: 'text', text: error.message }] };
    logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] };
  }
}

const scope = z.enum(SCOPES);
const team = z.string().min(1).max(100).describe('A team, by name or key (Marketing, MKT)');

export function registerInstructionTools(server: McpServer, toolset: () => InstructionToolset, tools: Record<string, RegisteredTool>, gate: ToolGate | undefined): void {
  tools.get_instructions = server.registerTool(
    'get_instructions',
    {
      title: 'Get instructions',
      description:
        "The instructions agents are given here at their start (in AGENTS.md, or the built-in agent's guide), as they are now: the workspace's (for every agent), your teams' (each team folder's own AGENTS.md) " +
        "and your person's own. Each layer has its version (update_instructions' baseVersion), who changed it last, and `change`: now (applied at once), asks (an owner or admin approves) or off.",
      inputSchema: { scope: scope.optional().describe('One layer only'), team: team.optional().describe("One team's only") },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => guard(async () => json(await toolset().get(args as GetInstructionsInput))),
  );

  // Its own rule applies in the handler: a person's own layer changes whatever the rule says, unless it is Off.
  if (gate?.isOff('update_instructions')) return;
  server.registerTool(
    'update_instructions',
    {
      title: 'Change instructions',
      description:
        "Changes what agents are told. scope personal: your person's own notes for their agents, applied at once (keep what you learned about how they like to work here, " +
        "not in AGENTS.md or CLAUDE.md, which are read only). scope team or workspace: a change the whole team or workspace reads, which by default an owner or admin approves: " +
        'the answer is then `waiting`, and you carry on. Send content (the whole new text) or patch (each find must match exactly once), and baseVersion from get_instructions.',
      inputSchema: {
        scope,
        team: team.optional().describe('For scope team: which team'),
        content: z.string().max(LIMITS.team).optional().describe('The whole new text, in Markdown'),
        patch: z
          .array(z.object({ find: z.string().min(1).max(LIMITS.team), replace: z.string().max(LIMITS.team) }))
          .min(1)
          .max(MAX_PATCHES)
          .optional()
          .describe('Replacements, in order: each find must be in the text exactly once'),
        baseVersion: z.number().int().min(0).optional().describe('The version you read; a newer one refuses the change'),
        reason: z.string().trim().min(1).max(MAX_REASON).describe('One sentence for the approval and the version: why'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (args) => guard(() => toolset().update(args as UpdateInstructionsInput)),
  );
}
