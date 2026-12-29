// The routines tools of the MCP server (contracts/routines.md, "MCP tools"): list_routines,
// create_routine and update_routine. They are registered beside the other tools
// (src/mcp/lib/mcp-server.ts), so a run's rules gate them like any other. Framework-free.
import type { McpServer, RegisteredTool } from '@modelcontextprotocol/server';
import type { CallToolResult } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { AppError } from '../../common/lib/errors.js';
import { MODEL_ID_PATTERN } from '../../model-providers/dto/model-providers.dto.js';
import { MODEL_PROVIDERS } from '../../model-providers/lib/model-catalog.js';
import { AGENT_ID_PATTERN } from '../../runs/lib/agents-catalog.js';
import { BUDGET_LIMITS, RUN_MODES } from '../../runs/lib/run-types.js';
import { TASK_STATUSES } from '../../tasks/lib/task-file.js';
import { ACTION_KINDS, EVENT_KINDS, LIMITS, TRIGGER_KINDS } from './routine-types.js';

export const ROUTINE_TOOL_NAMES = ['list_routines', 'create_routine', 'update_routine'] as const;

/** Why a tool call can't be done, in words for the agent. */
export class RoutineToolError extends Error {}

const trigger = z.object({
  id: z.string().min(1).max(64).optional().describe('update_routine: keep this trigger (its id from list_routines).'),
  kind: z.enum(TRIGGER_KINDS).describe('plugin and github: only to keep an existing one, with just its id and kind (people add them in the editor).'),
  cron: z.string().min(1).max(200).optional().describe('schedule: five cron fields, at most every 5 minutes, such as "0 9 * * 1".'),
  timeZone: z.string().min(1).max(64).optional().describe('schedule: an IANA time zone. Default UTC.'),
  on: z.array(z.enum(EVENT_KINDS)).min(1).max(EVENT_KINDS.length).optional().describe('event: the changes to listen to.'),
  path: z.string().min(1).max(LIMITS.glob).nullable().optional().describe("event: a glob relative to the routine's folder, such as reports/*.csv."),
  status: z.array(z.enum(TASK_STATUSES)).min(1).max(TASK_STATUSES.length).nullable().optional().describe("task events: the task's new status, such as [\"done\"]."),
});

const action = z.object({
  kind: z.enum(ACTION_KINDS).describe('chat (the default): each firing posts in the routine\'s chat. task: each firing makes a task and works on it.'),
  title: z.string().trim().min(1).max(LIMITS.title).regex(/^[^\r\n]*$/).optional().describe('task: the title template. {{date}}, {{time}}, {{trigger}}, {{routine}}.'),
  description: z.string().max(LIMITS.taskDescription).optional(),
  status: z.enum(TASK_STATUSES).optional(),
});

const fields = {
  name: z.string().trim().min(1).max(LIMITS.name).regex(/^[^\r\n]*$/, 'A name is one line'),
  description: z.string().max(LIMITS.description),
  team: z.string().min(1).max(100).describe('The team folder: its name, key or id.'),
  project: z.string().min(1).max(200).describe('A project folder in the team, by name.'),
  instruction: z.string().min(1).max(LIMITS.instruction).describe('What the agent should do each time.'),
  triggers: z.array(trigger).min(1).max(LIMITS.triggers),
  action,
  agent: z.string().regex(AGENT_ID_PATTERN, 'An agent id such as otterflo').describe('An agent id, such as otterflo. Default: the workspace\'s default agent.'),
  model: z.object({ provider: z.enum(MODEL_PROVIDERS), id: z.string().regex(MODEL_ID_PATTERN, 'A model id such as claude-sonnet-5-5') }),
  mode: z.enum(RUN_MODES),
  budget: z.object({
    maxCostCents: z.number().int().min(1).max(BUDGET_LIMITS.maxCostCents).nullable().optional().describe("US cents; null: the workspace's default."),
    maxMinutes: z.number().int().min(1).max(BUDGET_LIMITS.maxMinutes).nullable().optional(),
  }),
  maxRunsPerDay: z.number().int().min(1).max(LIMITS.maxRunsPerDay),
};

export type TriggerToolInput = z.infer<typeof trigger>;
export type ActionToolInput = z.infer<typeof action>;

export interface CreateRoutineInput {
  name: string;
  description?: string;
  team: string;
  project?: string;
  instruction: string;
  triggers: TriggerToolInput[];
  action?: ActionToolInput;
  agent?: string;
  model?: { provider: string; id: string };
  mode?: (typeof RUN_MODES)[number];
  budget?: { maxCostCents?: number | null; maxMinutes?: number | null };
  maxRunsPerDay?: number;
}

export interface UpdateRoutineInput extends Partial<Omit<CreateRoutineInput, 'description' | 'project'>> {
  id: string;
  description?: string | null;
  /** null: the team folder itself. */
  project?: string | null;
  state?: 'active' | 'paused';
}

/** What the tools do, for the person the run acts for (or the API key's owner). */
export interface RoutineToolset {
  list(input: { team?: string; project?: string }): Promise<unknown>;
  create(input: CreateRoutineInput): Promise<unknown>;
  update(input: UpdateRoutineInput): Promise<unknown>;
}

const json = (value: unknown) => ({ type: 'text' as const, text: JSON.stringify(value, null, 2) });

async function call(open: () => RoutineToolset, work: (tools: RoutineToolset) => Promise<unknown>): Promise<CallToolResult> {
  try {
    return { content: [json(await work(open()))] };
  } catch (error) {
    // Problems the agent can fix are tool errors, with the REST API's words.
    if (error instanceof AppError || error instanceof RoutineToolError) return { isError: true, content: [{ type: 'text', text: error.message }] };
    return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] };
  }
}

export function registerRoutineTools(server: McpServer, open: () => RoutineToolset, tools: Record<string, RegisteredTool>): void {
  tools.list_routines = server.registerTool(
    'list_routines',
    {
      title: 'List routines',
      description:
        'The routines you can see: runs that start by themselves on a schedule, a change in a folder or a task, or a webhook. ' +
        'Each has its folder, owner, triggers, state, next run and last firing.',
      inputSchema: { team: fields.team.optional(), project: fields.project.optional() },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => call(open, (t) => t.list(args)),
  );

  tools.create_routine = server.registerTool(
    'create_routine',
    {
      title: 'Create a routine',
      description:
        'Makes a routine that acts for the person you work for, with their access: an agent runs the instruction on each trigger ' +
        '(schedule, event or webhook) and answers in the routine\'s chat, or makes a task and works on it. The routine\'s chat is this one ' +
        'when it was the first thing asked for here and nobody else reads it (the answer says so), else a new one. A webhook\'s secret is never ' +
        'returned here: the person rotates it in Otterflo to get it. To change one there is, use update_routine: a second one with the ' +
        'same name and more than the first asks the person first, every time.',
      inputSchema: {
        name: fields.name,
        description: fields.description.optional(),
        team: fields.team,
        project: fields.project.optional(),
        instruction: fields.instruction,
        triggers: fields.triggers,
        action: fields.action.optional(),
        agent: fields.agent.optional(),
        model: fields.model.optional(),
        mode: fields.mode.optional(),
        budget: fields.budget.optional(),
        maxRunsPerDay: fields.maxRunsPerDay.optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (args) => call(open, (t) => t.create(args as CreateRoutineInput)),
  );

  tools.update_routine = server.registerTool(
    'update_routine',
    {
      title: 'Update a routine',
      description:
        'Changes a routine the person you work for owns (triggers replace the list), or pauses or resumes one ' +
        '(state). Owners and admins may pause and resume any routine; only its owner changes what it does. Giving it more (a higher ' +
        'mode, a bigger budget, more runs a day) or resuming one another person paused asks the person first, every time; less never does.',
      inputSchema: {
        id: z.string().uuid().describe('The routine, from list_routines.'),
        name: fields.name.optional(),
        description: fields.description.nullable().optional(),
        team: fields.team.optional(),
        project: fields.project.nullable().optional(),
        instruction: fields.instruction.optional(),
        triggers: fields.triggers.optional(),
        action: fields.action.optional(),
        agent: fields.agent.optional(),
        model: fields.model.optional(),
        mode: fields.mode.optional(),
        budget: fields.budget.optional(),
        maxRunsPerDay: fields.maxRunsPerDay.optional(),
        state: z.enum(['active', 'paused']).optional().describe('paused stops it; active resumes it.'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (args) => call(open, (t) => t.update(args as UpdateRoutineInput)),
  );
}
