import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import type { Run } from '../../runs/entities/run.entity.js';
import type { AutomationDto, CreateAutomationDto, UpdateAutomationDto } from '../dto/automations.dto.js';
import {
  AutomationToolError,
  type AutomationToolset,
  type CreateAutomationInput,
  type TriggerToolInput,
  type UpdateAutomationInput,
} from '../lib/automation-tools.js';
import type { TriggerInput } from '../lib/triggers.js';
import { AutomationFoldersService, type TeamFolder } from './automation-folders.service.js';
import { AutomationsService } from './automations.service.js';

/** The team a task run works in (src/mcp/lib/run-scope.ts). */
export interface ToolTeamScope {
  id: string;
  name: string;
}

export const NO_AUTOMATIONS_FROM_AUTOMATIONS = 'This run was started by an automation, so it can\'t create or change automations. Automations can\'t start automations.';

/** What an agent sees of an automation: never a webhook secret. */
function summary(dto: AutomationDto) {
  return {
    id: dto.id,
    name: dto.name,
    description: dto.description,
    folder: dto.folder.path,
    owner: dto.owner.name,
    agent: dto.agent,
    mode: dto.mode,
    budget: dto.budget,
    instruction: dto.instruction,
    action: dto.action,
    triggers: dto.triggers,
    maxRunsPerDay: dto.limits.maxRunsPerDay,
    state: dto.state,
    pausedReason: dto.pausedReason,
    runsToday: dto.runsToday,
    nextRunAt: dto.nextRunAt,
    lastFiring: dto.lastFiring,
    canEdit: dto.canEdit,
  };
}

const toTrigger = (input: TriggerToolInput): TriggerInput => ({
  ...(input.id ? { id: input.id } : {}),
  kind: input.kind,
  ...(input.cron !== undefined ? { cron: input.cron } : {}),
  ...(input.timeZone !== undefined ? { timeZone: input.timeZone } : {}),
  ...(input.on !== undefined ? { on: input.on } : {}),
  ...(input.path !== undefined ? { path: input.path } : {}),
  ...(input.status !== undefined ? { status: input.status } : {}),
});

/**
 * The MCP tools' work for one caller: an API key's owner, or a run's person. Automations can't
 * start automations: a run an automation started may list them, not create or change them. A
 * task run works in its task's team only.
 */
@Injectable()
export class AutomationToolsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly automations: AutomationsService,
    private readonly folders: AutomationFoldersService,
  ) {}

  for(actor: Actor, run: (() => Promise<Run>) | null, team: () => Promise<ToolTeamScope | null>): AutomationToolset {
    const workspaceId = actor.apiKey?.workspaceId ?? actor.activeWorkspaceId ?? '';
    const notFromAutomations = async () => {
      if (run && (await run()).automationId) throw new AutomationToolError(NO_AUTOMATIONS_FROM_AUTOMATIONS);
    };
    /** A team the agent named, kept to the run's team for a task run. */
    const teamNamed = async (given: string | undefined): Promise<TeamFolder | null> => {
      const scope = await team();
      const teams = await this.folders.teams(workspaceId);
      if (given === undefined) return scope ? (teams.get(scope.id) ?? null) : null;
      const wanted = given.trim().replace(/^\/+|\/+$/g, '').toLowerCase();
      const found = [...teams.values()].find((t) => t.id === given.trim() || t.name.toLowerCase() === wanted || t.key.toLowerCase() === wanted);
      if (!found) throw new AutomationToolError(`There is no team folder called ${given}. Use list_files with path "/" to see them.`);
      if (scope && found.id !== scope.id) throw new AutomationToolError(`This run works in the ${scope.name} team only. Leave out team, or use ${scope.name}.`);
      return found;
    };
    const projectNamed = async (folder: TeamFolder, given: string): Promise<string> => {
      const rows: Array<{ id: string }> = await this.dataSource.query(
        `SELECT "id" FROM "project_index" WHERE "workspace_id" = $1 AND "root_id" = $2 AND lower("name") = lower($3) LIMIT 1`,
        [workspaceId, folder.rootId, given.trim()],
      );
      if (!rows[0]) throw new AutomationToolError(`There is no project called ${given} in ${folder.name}.`);
      return rows[0].id;
    };
    /** The automation, if this run may touch it: in the run's team for a task run. */
    const inScope = async (id: string) => {
      const dto = await this.automations.get(actor, id);
      const scope = await team();
      if (scope && dto.folder.teamId !== scope.id) throw new AutomationToolError(`No automation ${id} in ${scope.name}, the team this run works in.`);
      return dto;
    };

    return {
      list: async ({ team: given, project }) => {
        const folder = await teamNamed(given);
        const projectId = folder && project ? await projectNamed(folder, project) : undefined;
        const list = await this.automations.list(actor, workspaceId, { ...(folder ? { teamId: folder.id } : {}), ...(projectId ? { projectId } : {}) });
        return { automations: list.map(summary) };
      },
      create: async (input: CreateAutomationInput) => {
        await notFromAutomations();
        const folder = await teamNamed(input.team);
        if (!folder) throw new AutomationToolError('Name the team folder the automation lives in.');
        const body: CreateAutomationDto = {
          name: input.name,
          ...(input.description !== undefined ? { description: input.description } : {}),
          folder: { teamId: folder.id, projectId: input.project ? await projectNamed(folder, input.project) : null },
          ...(input.agent || input.model ? { agent: { id: input.agent ?? '', ...(input.model ? { model: input.model } : {}) } } : {}),
          ...(input.mode ? { mode: input.mode } : {}),
          ...(input.budget ? { budget: input.budget } : {}),
          instruction: input.instruction,
          ...(input.action ? { action: input.action } : {}),
          triggers: input.triggers.map(toTrigger) as CreateAutomationDto['triggers'],
          ...(input.maxRunsPerDay ? { limits: { maxRunsPerDay: input.maxRunsPerDay } } : {}),
        };
        // An agent named only by its model keeps the default agent.
        if (body.agent && !body.agent.id) delete (body.agent as { id?: string }).id;
        const created = await this.automations.create(actor, workspaceId, body);
        return { automation: summary(created) };
      },
      update: async (input: UpdateAutomationInput) => {
        await notFromAutomations();
        const current = await inScope(input.id);
        const changes: UpdateAutomationDto = {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.instruction !== undefined ? { instruction: input.instruction } : {}),
          ...(input.mode !== undefined ? { mode: input.mode } : {}),
          ...(input.budget !== undefined ? { budget: input.budget } : {}),
          ...(input.action !== undefined ? { action: input.action } : {}),
          ...(input.triggers !== undefined ? { triggers: input.triggers.map(toTrigger) as UpdateAutomationDto['triggers'] } : {}),
          ...(input.maxRunsPerDay !== undefined ? { limits: { maxRunsPerDay: input.maxRunsPerDay } } : {}),
          ...(input.agent !== undefined || input.model !== undefined
            ? { agent: { id: input.agent ?? current.agent.id, ...(input.model ? { model: input.model } : {}) } }
            : {}),
        };
        if (input.team !== undefined || input.project !== undefined) {
          const folder = (await teamNamed(input.team ?? current.folder.teamId))!;
          const projectId = input.project === null ? null : input.project !== undefined ? await projectNamed(folder, input.project) : input.team === undefined ? current.folder.projectId : null;
          changes.folder = { teamId: folder.id, projectId };
        }
        let dto = current;
        if (Object.keys(changes).length) dto = await this.automations.update(actor, input.id, changes);
        if (input.state === 'paused' && dto.state === 'active') dto = await this.automations.pause(actor, input.id);
        if (input.state === 'active' && dto.state === 'paused') dto = await this.automations.resume(actor, input.id);
        return { automation: summary(dto) };
      },
    };
  }
}
