// remember and recall on Otterflo's MCP server (contracts/memory.md, "MCP tools"), for every
// caller: runs, local sessions and API keys. Their rule keys are their names, in the group
// `memory`; with no rule both run (recall only reads; every save shows with Undo). Agents never
// forget: there is no forget tool. Framework-free.
import { Logger } from '@nestjs/common';
import type { CallToolResult, McpServer, RegisteredTool } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { AppError } from '../../common/lib/errors.js';
import { ToolError } from '../../mcp/lib/paths.js';
import { FACT_KINDS, FACT_MAX_CHARS, type FactKind } from './memory-limits.js';

const logger = new Logger('MemoryTools');

export const REMEMBER_TOOL = 'remember';
export const RECALL_TOOL = 'recall';

export const REMEMBER_SCOPES = ['personal', 'project', 'team', 'workspace'] as const;
export type RememberScope = (typeof REMEMBER_SCOPES)[number];
export const RECALL_IN = ['memories', 'history'] as const;

/** Most of a recall: per kind. Default 8 of each. */
export const RECALL_DEFAULT_LIMIT = 8;
export const RECALL_MAX_LIMIT = 20;
export const RECALL_QUERY_CHARS = 200;
export const REASON_CHARS = 500;

export interface RememberInput {
  text: string;
  scope: RememberScope;
  team?: string;
  project?: string;
  kind?: FactKind;
  since?: string;
  replaces?: string;
  reason?: string;
}

export interface RecallInput {
  query: string;
  in?: Array<(typeof RECALL_IN)[number]>;
  scope?: RememberScope;
  team?: string;
  past?: boolean;
  limit?: number;
}

/** What the MCP server needs for one request's caller (MemoryToolsService.for). */
export interface MemoryToolset {
  remember(input: RememberInput): Promise<unknown>;
  recall(input: RecallInput): Promise<unknown>;
}

/** The arguments of each memory tool: in sharing/lib/step-places.ts, where steps are placed. */
export { MEMORY_TOOL_ARGS } from '../../sharing/lib/step-places.js';

const json = (value: unknown): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });

/** Problems the agent can act on come back as tool errors with their code; anything else is logged. */
export async function guard(call: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return json(await call());
  } catch (error) {
    if (error instanceof ToolError || error instanceof AppError) {
      const code = error instanceof ToolError ? error.code : error.code;
      return { isError: true, content: [{ type: 'text', text: error.message }], ...(code ? { _meta: { otterflo: { error: code } } } : {}) };
    }
    logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] };
  }
}

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');
const scope = z.enum(REMEMBER_SCOPES);
const team = z.string().trim().min(1).max(100);

/** Registers remember and recall in `tools`, so the server's gate rules them as it does every tool. */
export function registerMemoryTools(server: McpServer, toolset: () => MemoryToolset, tools: Record<string, RegisteredTool>): void {
  tools[REMEMBER_TOOL] = server.registerTool(
    REMEMBER_TOOL,
    {
      title: 'Remember',
      description:
        'Saves one lasting fact for later work: how your person likes work done, a decision, a date, who does what, a convention. ' +
        'One plain sentence that stands on its own in its place (names, not "he"; dates, not "next Friday"). ' +
        'scope personal (your person only), project, team (a team folder) or workspace (the whole company). It is saved at once with Undo for people, ' +
        'or waits for someone\'s Add where the place asks first, or stays your person\'s when not everyone there could read where you learned it. ' +
        'Pass replaces with a memory id when a fact changed. Never secrets. To forget something, link the memory for your person: only people forget.',
      inputSchema: {
        text: z.string().trim().min(1).max(FACT_MAX_CHARS).describe('The fact, one sentence'),
        scope,
        team: team.optional().describe('For team or project: the team folder, by name or id'),
        project: z.string().trim().min(1).max(4096).optional().describe("For project: by name, id, or its folder's path"),
        kind: z.enum(FACT_KINDS).optional(),
        since: date.optional().describe('When it became true, YYYY-MM-DD (default today)'),
        replaces: z.string().trim().min(1).max(40).optional().describe('The id of the current memory this replaces'),
        reason: z.string().trim().min(1).max(REASON_CHARS).optional().describe('Why, in one sentence'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (args) => guard(() => toolset().remember(args as RememberInput)),
  );

  tools[RECALL_TOOL] = server.registerTool(
    RECALL_TOOL,
    {
      title: 'Recall',
      description:
        'Searches what Otterflo remembers and the history your person may open (files, tasks with their comments and runs, chats), with links. ' +
        'Current facts only unless past is true; a past fact says until when it was true ("until December 8"). Link what you use with its url.',
      inputSchema: {
        query: z.string().trim().min(1).max(RECALL_QUERY_CHARS),
        in: z.array(z.enum(RECALL_IN)).min(1).max(2).optional().describe('Default both'),
        scope: scope.optional().describe('Memories of one kind of place only'),
        team: team.optional().describe('One team folder only'),
        past: z.boolean().optional().describe('Also facts that stopped being true'),
        limit: z.number().int().min(1).max(RECALL_MAX_LIMIT).optional().describe(`Of each, default ${RECALL_DEFAULT_LIMIT}`),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => guard(() => toolset().recall(args as RecallInput)),
  );
}
