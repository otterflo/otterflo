import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import type { Actor } from '../auth/actor.js';
import { invalid } from '../common/errors.js';
import { ModelProvidersService } from '../model-providers/model-providers.service.js';
import { DEFAULT_BUDGET, MAX_RUN_MODE, type RunBudget, type RunMode, type RunModel } from '../runs/run-types.js';
import { WorkspaceAccessService } from '../workspaces/workspace-access.service.js';
import { AgentAvailabilityService } from './agent-availability.service.js';
import type { AgentSettingsDto, UpdateAgentSettingsDto } from './agent-settings.dto.js';
import { AgentSettings } from './entities/agent-settings.entity.js';

export interface ResolvedAgentSettings {
  defaultAgent: string | null;
  defaultModel: RunModel;
  defaultBudget: RunBudget;
  /** The highest mode a run may start in. */
  maxRunMode: RunMode;
}

/** A workspace's agent defaults: which agent answers in chats, the model, the budget and the highest run mode. */
@Injectable()
export class AgentSettingsService {
  constructor(
    @InjectRepository(AgentSettings) private readonly settings: Repository<AgentSettings>,
    private readonly providers: ModelProvidersService,
    private readonly access: WorkspaceAccessService,
    private readonly availability: AgentAvailabilityService,
  ) {}

  async get(actor: Actor, workspaceId: string): Promise<AgentSettingsDto> {
    await this.access.membership(actor, workspaceId);
    return this.toDto(await this.resolved(workspaceId));
  }

  async update(actor: Actor, workspaceId: string, input: UpdateAgentSettingsDto): Promise<AgentSettingsDto> {
    await this.access.requireAdmin(actor, workspaceId, "change the workspace's agent settings");
    if (input.defaultAgent) {
      const agent = await this.availability.find(input.defaultAgent);
      if (!agent) throw invalid(`There is no agent "${input.defaultAgent}".`);
      if (!agent.enabled) throw invalid(`${agent.name} isn't available on this server yet.`);
    }
    const current = (await this.settings.findOneBy({ workspaceId })) ?? this.settings.create({ workspaceId });
    if (input.defaultAgent !== undefined) current.defaultAgent = input.defaultAgent;
    if (input.defaultModel !== undefined) current.defaultModel = input.defaultModel ? { provider: input.defaultModel.provider, id: input.defaultModel.id } : null;
    if (input.defaultBudget !== undefined) {
      current.defaultBudget = input.defaultBudget
        ? { maxCostCents: input.defaultBudget.maxCostCents, maxMinutes: input.defaultBudget.maxMinutes }
        : null;
    }
    if (input.maxRunMode !== undefined) current.maxRunMode = input.maxRunMode;
    await this.settings.save(current);
    return this.toDto(await this.resolved(workspaceId));
  }

  /** The defaults runs start with, with the built-in fallbacks filled in. */
  async resolved(workspaceId: string): Promise<ResolvedAgentSettings> {
    const row = await this.settings.findOneBy({ workspaceId });
    return {
      defaultAgent: row?.defaultAgent ?? null,
      defaultModel: row?.defaultModel ?? (await this.providers.defaultModel(workspaceId)),
      defaultBudget: row?.defaultBudget ?? { ...DEFAULT_BUDGET },
      maxRunMode: row?.maxRunMode ?? MAX_RUN_MODE,
    };
  }

  /** The highest mode a run in the workspace may use now. */
  async maxRunMode(workspaceId: string): Promise<RunMode> {
    const row = await this.settings.findOne({ where: { workspaceId }, select: { workspaceId: true, maxRunMode: true } });
    return row?.maxRunMode ?? MAX_RUN_MODE;
  }

  private async toDto(settings: ResolvedAgentSettings): Promise<AgentSettingsDto> {
    const agents = await this.availability.list();
    return {
      ...settings,
      agents: agents.map((agent) => ({ id: agent.id, name: agent.name, harness: agent.harness, builtIn: agent.builtIn, enabled: agent.enabled })),
    };
  }
}
