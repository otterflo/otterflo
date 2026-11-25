import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { AgentDefinition } from '@otterflo/agent-registry';
import { AgentAvailabilityService } from '../../agent-settings/services/agent-availability.service.js';
import { forbidden, invalid } from '../../common/lib/errors.js';
import { type ModelProviderKind, PROVIDER_LABELS } from '../../model-providers/lib/model-catalog.js';
import type { RunModel } from '../../runs/lib/run-types.js';
import type { WorkspaceRole } from '../../tokens/lib/access-token.js';
import type { Runner } from '../entities/runner.entity.js';
import { servesOf } from '../lib/runner-types.js';
import { RunnersService } from './runners.service.js';

/** What a member hears when a run names a runner: runners are for owners and admins. */
export const RUNNERS_ARE_FOR_ADMINS = 'Only owners and admins can send runs to a runner.';

const label = (provider: string) => PROVIDER_LABELS[provider as ModelProviderKind] ?? provider;

/**
 * Whether a run can go to a named remote runner (contracts/remote-runners.md, "Where a run goes"):
 * the runner is the workspace's, it has connected, its last heartbeat lists the agent's harness,
 * and it has a key for the run's model provider. Each refusal is a `400` with what to change.
 */
@Injectable()
export class RunnerTargetsService {
  constructor(
    private readonly runners: RunnersService,
    private readonly availability: AgentAvailabilityService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /**
   * The runner a run names: in the workspace, not revoked, and connected at least once. `role` is
   * the role of the person the run acts for (a routine's owner for its firings): only owners and
   * admins may send runs to a runner, so a member gets `403` before anything about the runner is
   * looked up, and learns nothing about which runners exist.
   */
  async runner(workspaceId: string, runnerId: string, role: WorkspaceRole): Promise<Runner> {
    if (role !== 'owner' && role !== 'admin') throw forbidden(RUNNERS_ARE_FOR_ADMINS);
    const runner = await this.runners.inWorkspace(workspaceId, runnerId);
    if (!runner) throw invalid(`There is no runner ${runnerId} in this workspace.`);
    if (!runner.lastSeenAt) {
      throw invalid(`The runner ${runner.name} hasn't connected yet, so Otterflo doesn't know what it can run. Start it with its token first.`);
    }
    return runner;
  }

  /**
   * The agent, as that runner can run it: its harness's image is on the runner's machine, and the
   * registry has it verified (Otterflo's own runners need not have it). Undefined: no such agent.
   */
  async agent(runner: Runner, agentId: string): Promise<AgentDefinition | undefined> {
    const harnesses = new Set(servesOf(runner.serves).agents);
    const agent = this.availability.agentsFor({ harnesses }).find((entry) => entry.id === agentId);
    if (!agent) return undefined;
    // The registry counts the built-in agent as always there; a runner needs its image too.
    const runnable = !!agent.harness && harnesses.has(agent.harness) && agent.available;
    return { ...agent, available: runnable };
  }

  /** Refuses an agent the runner can't run: 400 with why. */
  async requireAgent(runner: Runner, agentId: string): Promise<AgentDefinition> {
    const agent = await this.agent(runner, agentId);
    if (!agent) throw invalid(`There is no agent "${agentId}".`);
    if (!agent.available || !agent.harness) throw invalid(`${agent.name} can't run on the runner ${runner.name}: its image isn't on that machine.`);
    return agent;
  }

  /**
   * Refuses a model the runner has no key for. The API never sends a key to a remote runner, so a
   * model the workspace has no provider for is one of the deployment's included models, which run
   * only on its own runners. An agent on the person's own sign-in needs no key.
   */
  async requireModel(runner: Runner, workspaceId: string, model: RunModel, personalSignIn: boolean): Promise<void> {
    if (personalSignIn) return;
    const models = servesOf(runner.serves).models;
    if (models.includes(model.provider)) return;
    const has = models.length ? models.map(label).join(', ') : 'none yet';
    const rows: unknown[] = await this.dataSource.query(`SELECT 1 FROM "model_providers" WHERE "workspace_id" = $1 AND "provider" = $2 LIMIT 1`, [
      workspaceId,
      model.provider,
    ]);
    if (!rows.length) {
      throw invalid(
        `${model.id} is one of this deployment's included models, which run only on its own runners. Pick a model the runner ${runner.name} has a key for (${has}).`,
      );
    }
    throw invalid(`The runner ${runner.name} has no ${label(model.provider)} key. Add it to the runner's settings, or pick a model it has a key for (${has}).`);
  }
}
