import { Injectable } from '@nestjs/common';
import { type AgentDefinition, findAgent } from '@otterflo/agent-registry';
import type { Actor } from '../../auth/lib/actor.js';
import { conflict, invalid, notFound } from '../../common/lib/errors.js';
import { modelName } from '../../model-providers/lib/model-catalog.js';
import { autoChooses } from '../../model-providers/lib/model-routing.js';
import { AUTO_MODEL, AUTO_NAME } from '../../model-providers/lib/routing-catalog.js';
import { ratesFor } from '../../spend/lib/model-rates.js';
import { hasPrice } from '../../spend/lib/prices.js';
import { ModelProvidersService } from '../../model-providers/services/model-providers.service.js';
import type { RunModel } from '../../runs/lib/run-types.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { AgentAvailabilityService, type WorkerReport } from './agent-availability.service.js';
import type { AgentEntryDto, UnavailableReason } from '../dto/agent-settings.dto.js';
import { AgentSettingsService } from './agent-settings.service.js';

/** Why a coding agent can't start here, or null when it can (and for the other kinds). */
export function unavailableReason(agent: AgentDefinition, report: Pick<WorkerReport, 'sandboxes'>): UnavailableReason | null {
  if (agent.kind !== 'coding' || agent.available) return null;
  if (!agent.verified) return 'unverified';
  if (!report.sandboxes) return 'no_sandbox';
  return 'not_installed';
}

/** A model's price today for a call of ordinary length (US dollars per million tokens), for pickers; null without one. */
export function listedPrice(provider: string, model: string, now: Date): { input: number; output: number } | null {
  const rates = ratesFor(provider, model, 0, now);
  return rates ? { input: rates.input, output: rates.output } : null;
}

export function toAgentEntry(
  agent: AgentDefinition,
  report: Pick<WorkerReport, 'sandboxes'>,
  disabled: string[],
  models: RunModel[],
  now: Date = new Date(),
): AgentEntryDto {
  const providers = new Set(agent.modelProviders);
  const listed =
    agent.kind === 'mcp'
      ? []
      : models
          .filter((model) => providers.has(model.provider))
          .map((model) => ({ id: model.id, name: modelName(model.id), provider: model.provider, price: listedPrice(model.provider, model.id, now) }));
  // Auto first, for the built-in agent, when it has a choice to make (contracts/model-routing.md, "Auto").
  const auto = agent.builtIn && autoChooses(models, (model) => hasPrice(model.provider, model.id)) ? [{ id: AUTO_MODEL.id, name: AUTO_NAME, provider: AUTO_MODEL.provider, price: null }] : [];
  return {
    id: agent.id,
    name: agent.name,
    kind: agent.kind,
    logo: agent.logo,
    builtIn: agent.builtIn,
    available: agent.available,
    unavailableReason: unavailableReason(agent, report),
    enabled: agent.builtIn || !disabled.includes(agent.id),
    personalSignIn: agent.personalSignIn,
    models: [...auto, ...listed],
    modelProviders: [...agent.modelProviders],
  };
}

/**
 * The agents of a workspace, for pickers and the agent settings: every agent in the registry,
 * whether this server can start it, and the workspace's own switch.
 */
@Injectable()
export class AgentsService {
  constructor(
    private readonly access: WorkspaceAccessService,
    private readonly availability: AgentAvailabilityService,
    private readonly settings: AgentSettingsService,
    private readonly providers: ModelProvidersService,
  ) {}

  async list(actor: Actor, workspaceId: string): Promise<AgentEntryDto[]> {
    await this.access.membership(actor, workspaceId);
    return this.entries(workspaceId);
  }

  /**
   * Turns an agent on or off for the workspace (owners and admins). The built-in agent stays on,
   * and the default agent can't be turned off. Runs already going carry on.
   */
  async setEnabled(actor: Actor, workspaceId: string, agentId: string, enabled: boolean): Promise<AgentEntryDto> {
    await this.access.requireAdmin(actor, workspaceId, 'turn agents on or off');
    const agent = findAgent(agentId);
    if (!agent) throw notFound(`There is no agent "${agentId}".`);
    if (agent.builtIn && !enabled) throw invalid(`${agent.name} is the built-in agent, so it can't be turned off.`);
    if (!agent.builtIn && !(await this.settings.setDisabled(actor, workspaceId, agent.id, !enabled))) {
      throw conflict(`${agent.name} is the default agent. Choose another default agent first.`);
    }
    const entry = (await this.entries(workspaceId)).find((item) => item.id === agent.id);
    if (!entry) throw notFound(`There is no agent "${agentId}".`);
    return entry;
  }

  private async entries(workspaceId: string): Promise<AgentEntryDto[]> {
    const [report, resolved, models] = await Promise.all([
      this.availability.report(),
      this.settings.resolved(workspaceId),
      this.providers.models(workspaceId),
    ]);
    return this.availability.agentsFor(report).map((agent) => toAgentEntry(agent, report, resolved.disabledAgents, models));
  }
}
