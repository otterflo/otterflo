// list_skills, use_skill, save_skill and delete_skill on Otterflo's MCP server (contracts/skills.md,
// "Using a skill", "MCP tools for changes"). list_skills and use_skill follow the `skill` rule
// (RULE_KEYS); save_skill runs by default, and a run that read the outside world asks before it
// changes a shared skill (its own card); delete_skill asks by default. Framework-free.
import { Logger } from '@nestjs/common';
import type { CallToolResult, McpServer, RegisteredTool } from '@modelcontextprotocol/server';
import { z } from 'zod';
import { AppError } from '../../common/lib/errors.js';
import { ToolError } from '../../mcp/lib/paths.js';
import { SKILL_SCOPES } from './skill-types.js';

const logger = new Logger('SkillTools');

export const SKILL_TOOL_NAMES = ['list_skills', 'use_skill', 'save_skill', 'delete_skill'] as const;

export interface ListSkillsInput {
  query?: string;
  scope?: (typeof SKILL_SCOPES)[number];
  team?: string;
  limit?: number;
}

export interface SaveSkillInput {
  skill?: string;
  title?: string;
  description?: string;
  instructions?: string;
  patch?: Array<{ find: string; replace: string }>;
  files?: Array<{ path: string; content: string }>;
  scope?: (typeof SKILL_SCOPES)[number];
  team?: string;
  project?: string;
  baseVersion?: number;
  reason: string;
}

/** What the MCP server needs for one request's caller (SkillToolsService.for). */
export interface SkillToolset {
  list(input: ListSkillsInput): Promise<unknown>;
  use(input: { skill: string }): Promise<unknown>;
  /** save_skill's whole answer: saved, kept for its person, or waiting for a card. */
  save(input: SaveSkillInput): Promise<CallToolResult>;
  remove(input: { skill: string; reason: string }): Promise<unknown>;
  /** Agents can make and improve skills here (Settings › Skills): save_skill and delete_skill are offered. */
  saves: boolean;
}

const json = (value: unknown): CallToolResult => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] });

async function guard(call: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof ToolError || error instanceof AppError) return { isError: true, content: [{ type: 'text', text: error.message }] };
    logger.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    return { isError: true, content: [{ type: 'text', text: 'Something went wrong. Try again.' }] };
  }
}

const skillName = z.string().trim().min(1).max(200).describe('A skill from your list: its name (launch-email), its place and name for one a nearer skill shadows (workspace/launch-email), its title, or its id');

export function registerSkillTools(server: McpServer, toolset: () => SkillToolset, tools: Record<string, RegisteredTool>, saves: boolean): void {
  tools.list_skills = server.registerTool(
    'list_skills',
    {
      title: 'List skills',
      description:
        "The skills you can use here: how this workspace does particular jobs (a skill is a folder with a SKILL.md). Each has its name, where it lives and \"use this when…\". " +
        'When a task matches one, load it with use_skill before you start, and say which you used.',
      inputSchema: {
        query: z.string().trim().max(300).optional().describe('Words of the job, to find the skills that match'),
        scope: z.enum(SKILL_SCOPES).optional().describe("One place's: the workspace's, a team folder's, a project's or your person's own"),
        team: z.string().trim().min(1).max(100).optional().describe('One team folder, by name or key'),
        limit: z.number().int().min(1).max(50).optional().describe('At most this many, best first. Default 20.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => guard(async () => json(await toolset().list(args as ListSkillsInput))),
  );

  tools.use_skill = server.registerTool(
    'use_skill',
    {
      title: 'Use a skill',
      description:
        "Loads a skill's instructions, and the workspace paths of its files (templates, checklists, scripts) to read with read_file. " +
        'Follow them for the job, and say in your answer which skill you used.',
      inputSchema: { skill: skillName },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (args) => guard(async () => json(await toolset().use(args as { skill: string }))),
  );

  if (!saves) return;
  tools.save_skill = server.registerTool(
    'save_skill',
    {
      title: 'Save a skill',
      description:
        'Makes a skill, or improves one: when a job went well and will come again, save how it was done (the steps that worked, the template, what to check). ' +
        'To change one, name it in skill and send patch (each find must match exactly once) or instructions, with baseVersion. To make one, send title, description ("Use this when…"), instructions and scope (with team or project). ' +
        'It saves at once, with Undo for your person; a skill drawn from a private chat is saved in your person\'s own Private. reason is one line for the version, such as "added: check image alt text".',
      inputSchema: {
        skill: skillName.optional().describe('The skill to change; leave it out to make a new one'),
        title: z.string().trim().min(1).max(120).optional().describe("The new skill's title, as people see it (Launch email)"),
        description: z.string().trim().min(1).max(1024).optional().describe('"Use this when…": the job and when it comes up'),
        instructions: z.string().max(60_000).optional().describe('The whole instructions, in Markdown'),
        patch: z
          .array(z.object({ find: z.string().min(1).max(20_000), replace: z.string().max(20_000) }))
          .min(1)
          .max(20)
          .optional()
          .describe("Changes to the instructions: each find must be in them exactly once"),
        files: z
          .array(z.object({ path: z.string().trim().min(1).max(500), content: z.string().max(256 * 1024) }))
          .max(20)
          .optional()
          .describe("Files to add or replace in the skill's folder (templates, checklists), each at most 256 KiB of text"),
        scope: z.enum(SKILL_SCOPES).optional().describe('Where a new skill lives: team (with team), project (with project), personal, or workspace'),
        team: z.string().trim().min(1).max(100).optional().describe('The team folder, by name or key'),
        project: z.string().trim().min(1).max(200).optional().describe('The project, by name'),
        baseVersion: z.number().int().min(1).optional().describe("The version you read: a newer one refuses the change"),
        reason: z.string().trim().min(1).max(300).describe('One line: what this adds or changes, and why'),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    (args) => guard(() => toolset().save(args as SaveSkillInput)),
  );

  tools.delete_skill = server.registerTool(
    'delete_skill',
    {
      title: 'Delete a skill',
      description: "Deletes a skill: its folder goes to Files' trash, where a person can restore it. It asks your person first.",
      inputSchema: { skill: skillName, reason: z.string().trim().min(1).max(300).describe('Why, in one line') },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    (args) => guard(async () => json(await toolset().remove(args as { skill: string; reason: string }))),
  );
}
