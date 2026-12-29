import { Injectable } from '@nestjs/common';
import type { IncludedModels } from '../../model-providers/lib/included-models.js';
import { InjectRepository } from '@nestjs/typeorm';
import type { EntityManager, Repository } from 'typeorm';
import { AgentFilesNotifier } from '../../agent-files/services/agent-files-notifier.service.js';
import type { Actor } from '../../auth/lib/actor.js';
import { MESSAGE_FIELDS } from '../../chats/lib/message-fields.js';
import { looserMode, requireSignedIn, switchedOn } from '../../auth/lib/looser.js';
import { forbidden, invalid } from '../../common/lib/errors.js';
import { SMALL_MODELS, type ModelProviderKind } from '../../model-providers/lib/model-catalog.js';
import { AUTO_MODEL, isAutoModel } from '../../model-providers/lib/routing-catalog.js';
import type { Effort } from '../../runs/lib/effort.js';
import { ModelProvidersService } from '../../model-providers/services/model-providers.service.js';
import { turnedOffMessage } from '../../runs/lib/agents-catalog.js';
import { DEFAULT_BUDGET, MAX_RUN_MODE, type RunBudget, type RunMode, type RunModel, SERVER_PERMISSION_MODES } from '../../runs/lib/run-types.js';
import { mergeCaps, resolveCaps } from '../../spend/lib/role-caps.js';
import type { RunBudgetCaps } from '../../spend/lib/spend-types.js';
import { RuleChangesService } from '../../tool-rules/services/rule-changes.service.js';
import { type HelpersSettings, helpersPatchProblem, looserHelpers, mergeHelpersSettings, resolveHelpersSettings } from '../../swarms/lib/limits.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { AgentAvailabilityService } from './agent-availability.service.js';
import type { AgentSettingsDto, UpdateAgentSettingsDto } from '../dto/agent-settings.dto.js';
import { AgentSettings } from '../entities/agent-settings.entity.js';

export interface ResolvedAgentSettings {
  defaultAgent: string | null;
  /** A real model: with Auto as the default, the model the workspace's runs would use without it (Auto's own default). */
  defaultModel: RunModel;
  /** An owner or admin made Auto the default (contracts/model-routing.md, "Auto"): the built-in agent's runs that name no model run on it. */
  defaultAuto: boolean;
  /** The effort of runs whose start, chat and person name none; null: medium. */
  defaultEffort: Effort | null;
  defaultBudget: RunBudget;
  /** The highest mode a run may start in. */
  maxRunMode: RunMode;
  /** The fast model the workspace picked, or null for each provider's small model. */
  fastModel: RunModel | null;
  /** Agents the workspace turned off, by id. */
  disabledAgents: string[];
  /** The largest `maxCostCents` a run may start with, by its person's role (contracts/spend.md). */
  runBudgetCaps: RunBudgetCaps;
  /** Runs created now talk in posts (contracts/agent-runs.md, "Posts and the session"). */
  agentPosts: boolean;
  /** Runs that start runs (contracts/agent-swarms.md, "Limits"), with the defaults filled in. */
  helpers: HelpersSettings;
}

/**
 * The model for a run's small, quick calls: the workspace's fast model when it is on the run's
 * provider (the run's key serves both), else the provider's small model, else the run's model.
 */
/** An included run's fast model: the deployment's INCLUDED_FAST_MODEL, else the run's model. */
export function includedFastModel(included: IncludedModels, run: RunModel): RunModel {
  return { provider: run.provider, id: included.fastModel ?? run.id };
}

export function fastModelFor(run: RunModel, chosen: RunModel | null): RunModel {
  if (chosen && chosen.provider === run.provider) return { provider: chosen.provider, id: chosen.id };
  const small = SMALL_MODELS[run.provider as ModelProviderKind];
  return { provider: run.provider, id: small ?? run.id };
}

/** A workspace's agent defaults: which agent answers in chats, the models, the budget, the highest run mode and the agents turned off. */
@Injectable()
export class AgentSettingsService {
  constructor(
    @InjectRepository(AgentSettings) private readonly settings: Repository<AgentSettings>,
    private readonly providers: ModelProvidersService,
    private readonly access: WorkspaceAccessService,
    private readonly availability: AgentAvailabilityService,
    private readonly ruleChanges: RuleChangesService,
    private readonly agentFiles: AgentFilesNotifier,
  ) {}

  async get(actor: Actor, workspaceId: string): Promise<AgentSettingsDto> {
    await this.access.membership(actor, workspaceId);
    return this.toDto(await this.resolved(workspaceId));
  }

  async update(actor: Actor, workspaceId: string, input: UpdateAgentSettingsDto): Promise<AgentSettingsDto> {
    const membership = await this.access.requireAdmin(actor, workspaceId, "change the workspace's agent settings");
    // Caps on what each role's runs may spend are the owners' call (contracts/spend.md).
    if (input.runBudgetCaps !== undefined && membership.role !== 'owner') throw forbidden('Only owners can change the run budget caps.');
    const agent = input.defaultAgent ? await this.availability.find(input.defaultAgent) : undefined;
    if (input.defaultAgent) {
      if (!agent) throw invalid(`There is no agent "${input.defaultAgent}".`);
      if (agent.kind === 'mcp') throw invalid(`${agent.name} works over MCP, so it can't answer in chats. Assign tasks to it instead.`);
      if (!agent.available) throw invalid(`${agent.name} isn't available on this server yet.`);
    }
    await this.settings.manager.transaction(async (tx) => {
      const current = await this.held(tx, workspaceId);
      const before = { ...current };
      if (agent && (current.disabledAgents ?? []).includes(agent.id)) throw invalid(turnedOffMessage(agent.name));
      if (input.defaultAgent !== undefined) current.defaultAgent = input.defaultAgent;
      if (input.defaultModel !== undefined) current.defaultModel = input.defaultModel ? { provider: input.defaultModel.provider, id: input.defaultModel.id } : null;
      // Auto picks the run's models; the fast model is one model on the run's provider.
      if (input.fastModel && isAutoModel(input.fastModel)) throw invalid("The fast model can't be Auto. Pick a model, or null for each provider's small model.");
      if (input.fastModel !== undefined) current.fastModel = input.fastModel ? { provider: input.fastModel.provider, id: input.fastModel.id } : null;
      if (input.defaultEffort !== undefined) current.defaultEffort = input.defaultEffort ?? null;
      if (input.defaultBudget !== undefined) {
        current.defaultBudget = input.defaultBudget
          ? { maxCostCents: input.defaultBudget.maxCostCents, maxMinutes: input.defaultBudget.maxMinutes }
          : null;
      }
      if (input.maxRunMode !== undefined) current.maxRunMode = input.maxRunMode;
      if (input.runBudgetCaps !== undefined) current.runBudgetCaps = mergeCaps(current.runBudgetCaps ?? null, input.runBudgetCaps);
      // Null goes back to the default, off.
      if (input.agentPosts !== undefined) current.agentPosts = input.agentPosts === true;
      if (input.helpers !== undefined) {
        const problem = input.helpers ? helpersPatchProblem(input.helpers) : null;
        if (problem) throw invalid(problem);
        current.helpers = mergeHelpersSettings(current.helpers ?? null, input.helpers);
      }
      if (
        looserMode(before.maxRunMode ?? MAX_RUN_MODE, current.maxRunMode ?? MAX_RUN_MODE) ||
        switchedOn(before.agentPosts, current.agentPosts) ||
        looserHelpers(resolveHelpersSettings(before.helpers), resolveHelpersSettings(current.helpers))
      ) {
        requireSignedIn(actor);
      }
      await tx.save(current);
    });
    // The highest run mode caps every run's rules.
    this.ruleChanges.changed(workspaceId);
    await this.agentFiles.touch(workspaceId, 'everyone', 'agent_settings');
    return this.toDto(await this.resolved(workspaceId));
  }

  /** The workspace's row, made if there is none, and nobody else's to change until `tx` ends: saving it changes only what was changed here. */
  private async held(tx: EntityManager, workspaceId: string): Promise<AgentSettings> {
    await tx.query(`INSERT INTO "agent_settings" ("workspace_id") VALUES ($1) ON CONFLICT DO NOTHING`, [workspaceId]);
    return tx.findOneOrFail(AgentSettings, { where: { workspaceId }, lock: { mode: 'pessimistic_write' } });
  }

  /** The defaults runs start with, with the built-in fallbacks filled in. */
  async resolved(workspaceId: string): Promise<ResolvedAgentSettings> {
    const row = await this.settings.findOneBy({ workspaceId });
    const defaultBudget = row?.defaultBudget ?? { ...DEFAULT_BUDGET };
    const stored = row?.defaultModel ?? null;
    return {
      defaultAgent: row?.defaultAgent ?? null,
      defaultModel: stored && !isAutoModel(stored) ? stored : await this.providers.defaultModel(workspaceId),
      defaultAuto: isAutoModel(stored),
      defaultEffort: row?.defaultEffort ?? null,
      defaultBudget,
      maxRunMode: row?.maxRunMode ?? MAX_RUN_MODE,
      fastModel: row?.fastModel ?? null,
      disabledAgents: row?.disabledAgents ?? [],
      runBudgetCaps: resolveCaps(row?.runBudgetCaps, defaultBudget.maxCostCents),
      agentPosts: row?.agentPosts === true,
      helpers: resolveHelpersSettings(row?.helpers),
    };
  }

  /** Runs that start runs (contracts/agent-swarms.md, "Limits"), with the defaults filled in. */
  async helpers(workspaceId: string): Promise<HelpersSettings> {
    const row = await this.settings.findOne({ where: { workspaceId }, select: { workspaceId: true, helpers: true } });
    return resolveHelpersSettings(row?.helpers);
  }

  /** The agents the workspace turned off, by id. */
  async disabledAgents(workspaceId: string): Promise<string[]> {
    const row = await this.settings.findOne({ where: { workspaceId }, select: { workspaceId: true, disabledAgents: true } });
    return row?.disabledAgents ?? [];
  }

  /** The highest mode a run in the workspace may use now. */
  async maxRunMode(workspaceId: string): Promise<RunMode> {
    const row = await this.settings.findOne({ where: { workspaceId }, select: { workspaceId: true, maxRunMode: true } });
    return row?.maxRunMode ?? MAX_RUN_MODE;
  }

  /** The model a run's small, quick calls use (see `fastModelFor`). */
  async fastModel(workspaceId: string, run: RunModel): Promise<RunModel> {
    // A run on the deployment's included models: their fast model, else the run's (contracts/agent-runs.md).
    if (await this.providers.servesIncluded(workspaceId, run)) return includedFastModel(this.providers.included!, run);
    const row = await this.settings.findOne({ where: { workspaceId }, select: { workspaceId: true, fastModel: true } });
    // A run on Otterflo Cloud's models: a fast model the cloud serves, so the run's token names both.
    if (await this.providers.servesCloud(workspaceId, run)) return this.providers.cloudFastModel(run, row?.fastModel ?? null);
    return fastModelFor(run, row?.fastModel ?? null);
  }

  /**
   * Turns an agent on or off for the workspace. The caller checks who may, and that the agent
   * exists and isn't the built-in one. An API key turns one off, never on. Returns false when it is
   * the workspace's default agent, which can't be turned off.
   */
  async setDisabled(actor: Actor, workspaceId: string, agentId: string, disabled: boolean): Promise<boolean> {
    return this.settings.manager.transaction(async (tx) => {
      const current = await this.held(tx, workspaceId);
      if (disabled && current.defaultAgent === agentId) return false;
      const off = current.disabledAgents ?? [];
      if (switchedOn(!off.includes(agentId), !disabled)) requireSignedIn(actor);
      const others = off.filter((id) => id !== agentId);
      current.disabledAgents = disabled ? [...others, agentId] : others;
      await tx.save(current);
      return true;
    });
  }

  private async toDto(settings: ResolvedAgentSettings): Promise<AgentSettingsDto> {
    const agents = await this.availability.list();
    const { disabledAgents: _disabled, defaultAuto, ...rest } = settings;
    return {
      ...rest,
      defaultModel: defaultAuto ? { ...AUTO_MODEL } : settings.defaultModel,
      // What a run's permissionMode takes on this server, Auto (sent as none) first (contracts/agent-runs.md, "Ask").
      permissionModes: [...SERVER_PERMISSION_MODES],
      // What a message may say besides its words, files and agent.
      messageFields: [...MESSAGE_FIELDS],
      // Deprecated: the agents a run can use, with `enabled` as this server can run them.
      agents: agents
        .filter((agent) => agent.kind !== 'mcp')
        .map((agent) => ({ id: agent.id, name: agent.name, harness: agent.harness ?? agent.id, builtIn: agent.builtIn, enabled: agent.available })),
    };
  }
}
