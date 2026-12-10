// The helper tools on the MCP server (contracts/agent-swarms.md, "The MCP tools"): a lead starts
// helpers, reads how they are doing and what they brought back, waits for them, messages them and
// stops them. They work the same for every caller; a local session (an OAuth connection or an API
// key) also names its swarm (`swarm`) and a new swarm's pool (`pool`). "Helper" is the agents' word
// here: screens say "agents". Framework-free but for the MCP SDK and zod, as the other tool files.
import type { CallToolResult, McpServer, RegisteredTool, ServerContext } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { AppError } from '../../common/lib/errors.js';
import { ToolError } from '../../mcp/lib/paths.js';
import { RUN_MODES } from '../../runs/lib/run-types.js';
import { TASK_ID_PATTERN } from '../../tasks/lib/task-file.js';
import { isHelperToolError } from './helper-errors.js';
import {
  COMBINES,
  HELPER_STATES,
  HELPER_WHERE_PATTERN,
  type HelperState,
  MAX_HELPERS_PER_CALL,
  MAX_INSTRUCTIONS_CHARS,
  MAX_MESSAGE_CHARS,
  MAX_SCOPE_PATHS,
  MAX_TITLE_CHARS,
  MESSAGE_MODES,
  type MessageHelperInput,
  type StartHelpersInput,
  type StopHelperInput,
  WAIT_UNTIL,
  type WaitForHelpersInput,
} from './swarm-types.js';

/** What the helper tools do for one caller (HelperToolsService). Each answer is sent as JSON. */
export interface HelperToolset {
  /** A local session's: it gets `swarm` and `pool`; a run's swarm is its own. */
  local: boolean;
  start(input: StartHelpersInput): Promise<unknown>;
  list(input: { state?: HelperState[]; swarm?: string }): Promise<unknown>;
  get(input: { helper: string }): Promise<unknown>;
  result(input: { helper: string }): Promise<unknown>;
  /** `call`: the SDK's context of the call, for a local session's progress while it holds. */
  wait(input: WaitForHelpersInput, call?: ServerContext): Promise<unknown>;
  message(input: MessageHelperInput): Promise<unknown>;
  stop(input: StopHelperInput): Promise<unknown>;
}

/** The tools' names, in the order the server lists them. */
export const HELPER_TOOL_NAMES = ['start_helpers', 'list_helpers', 'get_helper', 'get_helper_result', 'wait_for_helpers', 'message_helper', 'stop_helper'] as const;

const json = (value: unknown) => ({ type: 'text' as const, text: JSON.stringify(value, null, 2) });

/**
 * A tool error the agent can act on, with the contract's code beside the text (contracts/agent-swarms.md,
 * "Errors"): `_meta: { otterflo: { error: "<code>" } }`.
 */
export function helperToolError(error: unknown): CallToolResult | null {
  if (error instanceof AppError) {
    return {
      isError: true,
      content: [{ type: 'text', text: error.message }],
      ...(isHelperToolError(error) ? { _meta: { otterflo: { error: error.code } } } : {}),
    };
  }
  if (error instanceof ToolError) {
    return { isError: true, content: [{ type: 'text', text: error.message }], ...(error.code ? { _meta: { otterflo: { error: error.code } } } : {}) };
  }
  return null;
}

/** Runs a helper tool: its answer as JSON, or a tool error. */
async function answer(call: () => Promise<unknown>, log: (error: unknown) => void): Promise<CallToolResult> {
  try {
    return { content: [json(await call())] };
  } catch (error) {
    const result = helperToolError(error);
    if (result) return result;
    log(error);
    return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] };
  }
}

const helperId = z
  .string()
  .trim()
  .regex(new RegExp(TASK_ID_PATTERN), 'A helper is named by its task ID, such as DEV-13')
  .describe("The helper's task ID, such as DEV-13");
const path = z.string().trim().min(1).max(4096);
const budget = z
  .object({
    maxCostCents: z.number().int().min(1).max(10_000_000).optional().describe('At most this many cents.'),
    maxMinutes: z.number().int().min(1).max(100_000).optional().describe('At most this many working minutes.'),
  })
  .describe("A part of this run's budget for it. Default: an equal share of what is left after a fifth kept for combining.");

const newHelper = z.object({
  title: z
    .string()
    .trim()
    .min(1)
    .max(MAX_TITLE_CHARS)
    .regex(/^[^\r\n]*$/, 'A title is one line')
    .describe("The helper task's title, one line."),
  instructions: z.string().trim().min(1).max(MAX_INSTRUCTIONS_CHARS).describe('Markdown: the task\'s description, and what the helper is told.'),
  agent: z.string().trim().min(1).max(100).optional().describe("Which agent, such as opencode. Default: yours, when it can run there, else the workspace's default."),
  model: z.object({ provider: z.string().trim().min(1).max(100), id: z.string().trim().min(1).max(200) }).optional().describe('Default: yours, when its agent can use it.'),
  mode: z.enum(RUN_MODES).optional().describe('At most your own mode. Default: yours.'),
  where: z.string().regex(HELPER_WHERE_PATTERN, 'Use lead, auto, cloud or runner:<id>').optional().describe('lead (default: where you run), auto, cloud or runner:<id>.'),
  scope: z
    .object({
      write: z.array(path).max(MAX_SCOPE_PATHS).optional().describe('Folders or files it alone changes, inside its task\'s folder. Default: the whole folder.'),
      shared: z.array(path).max(MAX_SCOPE_PATHS).optional().describe('Text files several helpers change, only through write_file with baseVersion.'),
    })
    .optional()
    .describe('What it may change. Give each helper its own: two helpers with the default scope in one folder overlap.'),
  budget: budget.optional(),
  team: z.string().trim().min(1).max(100).optional().describe("The team its task goes in (a chat's and a local agent's; a task run's helpers go in its own team)."),
  project: z.string().trim().min(1).max(200).optional().describe('A project in that team.'),
  combine: z.enum(COMBINES).optional().describe('How its code comes back: lead_branch (a task run, the default there) or pull_requests.'),
});

const retry = z.object({
  retry: helperId.describe('A helper of yours that ended, to run again on its task, in its session, with its scope and agent.'),
  instructions: z.string().trim().min(1).max(MAX_INSTRUCTIONS_CHARS).optional().describe("What to do differently: added after its task's."),
  budget: budget.optional(),
});

const swarmId = z.string().uuid().describe('Your swarm, from an earlier answer (swarm.id).');

/**
 * Registers the seven helper tools for one caller. `log` hears what went wrong unexpectedly; the
 * agent gets "Something went wrong" for it.
 */
export function registerHelperTools(server: McpServer, toolset: HelperToolset, tools: Record<string, RegisteredTool>, log: (error: unknown) => void = () => {}): void {
  const local = toolset.local;

  tools.start_helpers = server.registerTool(
    'start_helpers',
    {
      title: 'Start subagents',
      description:
        'Splits work into helpers: each gets a task (in your team, or the team you name), its own sandbox and session, a part of your budget, ' +
        'and a scope it alone may change. All or nothing: every helper is checked before any starts. ' +
        (local
          ? 'Without swarm, a new swarm with its own pool. Then call wait_for_helpers, or come back later: results keep.'
          : 'When you have nothing else to do, end your turn: Otterflo wakes you with their results; you hold nothing meanwhile.'),
      inputSchema: {
        helpers: z
          .array(z.union([newHelper, retry]))
          .min(1)
          .max(MAX_HELPERS_PER_CALL)
          .describe(`1 to ${MAX_HELPERS_PER_CALL} helpers: new ones (title, instructions, …) or retries of ones that ended ({ retry: "DEV-13" }).`),
        ...(local
          ? {
              swarm: swarmId.optional().describe('The swarm to add them to. Without it, a new swarm.'),
              pool: budget.optional().describe("A new swarm's money and minutes. Default: your role's most for one run, and 4 times the default minutes."),
            }
          : {}),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (args) => answer(() => toolset.start(args as unknown as StartHelpersInput), log),
  );

  tools.list_helpers = server.registerTool(
    'list_helpers',
    {
      title: 'List subagents',
      description: "Your helpers, in the order they were started, with each one's state, progress, spend and what is left to review.",
      inputSchema: {
        state: z.array(z.enum(HELPER_STATES)).max(HELPER_STATES.length).optional().describe('Only these states.'),
        ...(local ? { swarm: swarmId.optional() } : {}),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => answer(() => toolset.list(args as { state?: HelperState[]; swarm?: string }), log),
  );

  tools.get_helper = server.registerTool(
    'get_helper',
    {
      title: 'Get a subagent',
      description: 'One helper as list_helpers shows it, plus its last 10 steps with their times.',
      inputSchema: { helper: helperId },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => answer(() => toolset.get(args as { helper: string }), log),
  );

  tools.get_helper_result = server.registerTool(
    'get_helper_result',
    {
      title: "Get a subagent's result",
      description: 'What a helper that ended brought back: its summary or error, the files it changed, conflicts, branches, pull requests and usage.',
      inputSchema: { helper: helperId },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => answer(() => toolset.result(args as { helper: string }), log),
  );

  tools.wait_for_helpers = server.registerTool(
    'wait_for_helpers',
    {
      title: 'Wait for subagents',
      description: local
        ? 'Waits for your helpers (all of them by default, or as soon as one fails; any: as soon as one ended), for a few minutes at most. ' +
          'Answers done, or waiting: call it again to keep waiting.'
        : 'Answers done when your helpers ended (all of them by default, or as soon as one fails; any: as soon as one ended). ' +
          'Otherwise it answers yield: end your turn, and Otterflo wakes you with their results. Never poll.',
      inputSchema: {
        helpers: z.array(helperId).max(50).optional().describe('Which ones. Default: every helper going now.'),
        until: z.enum(WAIT_UNTIL).optional().describe('all (default) or any.'),
        ...(local ? { swarm: swarmId } : {}),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args, call) => answer(() => toolset.wait(args as WaitForHelpersInput, call as ServerContext), log),
  );

  tools.message_helper = server.registerTool(
    'message_helper',
    {
      title: 'Message a subagent',
      description:
        'Tells one of your helpers something: queue (default) gives it at the end of its turn; interrupt ends its turn now and gives it next. ' +
        'To a helper that ended, it starts a follow-up run on its task (a retry).',
      inputSchema: {
        helper: helperId,
        text: z.string().trim().min(1).max(MAX_MESSAGE_CHARS),
        mode: z.enum(MESSAGE_MODES).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (args) => answer(() => toolset.message(args as MessageHelperInput), log),
  );

  tools.stop_helper = server.registerTool(
    'stop_helper',
    {
      title: 'Stop a subagent',
      description: 'Stops one of your helpers as a person\'s stop does: it saves back what it changed. One waiting for a place never starts.',
      inputSchema: {
        helper: helperId,
        reason: z.string().trim().min(1).max(500).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    (args) => answer(() => toolset.stop(args as StopHelperInput), log),
  );
}
