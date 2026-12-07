import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type AgentDefinition, findAgent } from '@otterflo/agent-registry';
import { AgentAvailabilityService } from '../../agent-settings/services/agent-availability.service.js';
import { forbidden, invalid } from '../../common/lib/errors.js';
import { type ModelProviderKind, PROVIDER_LABELS } from '../../model-providers/lib/model-catalog.js';
import type { RunModel, RunPlanHelper } from '../../runs/lib/run-types.js';
import { type PlanLeadRun, planPassHolds } from '../../swarms/lib/plans.js';
import type { WorkspaceRole } from '../../tokens/lib/access-token.js';
import type { Runner } from '../entities/runner.entity.js';
import type { Actor } from '../../auth/lib/actor.js';
import { ONLY_YOUR_OWN_SERVER, ROUTINES_NEVER_ON_A_SERVER, SERVER_HARNESSES, SERVERS_ARE_STARTED_BY_PEOPLE, serverSignedOutMessage } from '../lib/runner-heartbeat.js';
import {
  macAgentNames,
  macAgentOf,
  macChatsOnly,
  macChatsOnlyMessage,
  MAC_HARNESSES,
  MACS_ARE_STARTED_BY_PEOPLE,
  ONLY_YOUR_OWN_MAC,
  ROUTINES_NEVER_ON_A_MAC,
  macAccountsOf,
  servesOf,
} from '../lib/runner-types.js';
import { RunnersService } from './runners.service.js';

/** What a member hears when a run names a runner: runners are for owners and admins. */
export const RUNNERS_ARE_FOR_ADMINS = 'Only owners and admins can send runs to a runner.';

const label = (provider: string) => PROVIDER_LABELS[provider as ModelProviderKind] ?? provider;

/** A start sent to a Mac, as the chats-only check reads it. */
export interface MacStart {
  kind: 'task' | 'chat';
  /** A routine's run. */
  routine: boolean;
  startedBy: Pick<Actor, 'apiKey' | 'run'>;
}

/**
 * Why an agent a Mac runs only for chats the person types themselves (Antigravity) refuses this
 * start: a task run, a routine's run, or a start made with an API key or by an agent's run token.
 * Null for any other agent, and for a chat the person sends signed in. From the agent id alone
 * (the registry's harness, then its Mac row): no Mac is looked up.
 */
export function typedChatRefusal(agentId: string, start: MacStart): string | null {
  const agent = findAgent(agentId);
  const macAgent = macAgentOf(agent?.harness);
  if (!agent || !macAgent || !macChatsOnly(macAgent)) return null;
  const typed = start.kind === 'chat' && !start.routine && !start.startedBy.apiKey && !start.startedBy.run;
  return typed ? null : macChatsOnlyMessage(agent.name);
}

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
  async runner(workspaceId: string, runnerId: string, role: WorkspaceRole, options: { chosenByWorkspace?: boolean } = {}): Promise<Runner> {
    const admin = role === 'owner' || role === 'admin';
    // A member may send runs to a team server open to members, and an admin's `otterfloStarts` sends
    // the workspace's own starts there (contracts/run-locations.md). Anything else answers the same
    // 403, whether the runner exists or not.
    const runner = admin || options.chosenByWorkspace ? await this.runners.inWorkspace(workspaceId, runnerId) : await this.openToMembers(workspaceId, runnerId);
    if (!runner) throw invalid(`There is no runner ${runnerId} in this workspace.`);
    if (!runner.lastSeenAt) {
      throw invalid(`The runner ${runner.name} hasn't connected yet, so Otterflo doesn't know what it can run. Start it with its token first.`);
    }
    return runner;
  }

  /** A team server open to members, else 403 as for any runner a member names. */
  private async openToMembers(workspaceId: string, runnerId: string): Promise<Runner> {
    const runner = await this.runners.inWorkspace(workspaceId, runnerId);
    if (!runner?.members) throw forbidden(RUNNERS_ARE_FOR_ADMINS);
    return runner;
  }

  /**
   * The person's own server a run names (`server:<id>`, contracts/run-locations.md, "Two kinds"),
   * checked as a Mac is: never a routine's run (403), only from the person themselves, signed in
   * (403 for an API key or an agent), only one of their own servers (403, saying nothing of other
   * people's), and one that has connected.
   */
  async server(workspaceId: string, runnerId: string, startedBy: Actor, options: { routine: boolean }): Promise<Runner> {
    if (options.routine) throw forbidden(ROUTINES_NEVER_ON_A_SERVER);
    if (startedBy.apiKey || startedBy.run) throw forbidden(SERVERS_ARE_STARTED_BY_PEOPLE);
    const server = await this.runners.serverOf(workspaceId, runnerId, startedBy.userId);
    if (!server) throw forbidden(ONLY_YOUR_OWN_SERVER);
    if (!server.lastSeenAt) throw invalid(`${server.name} hasn't connected yet. Sign it in there with \`sudo otterflo-runner login\`.`);
    return server;
  }

  /**
   * A personal server runs Claude Code and Codex, each signed in there by its person: 400 for any
   * other agent, and while its last heartbeat doesn't list the agent with a signed-in account.
   */
  async requireServerAgent(server: Runner, agentId: string): Promise<AgentDefinition> {
    const agent = this.availability.agentsFor({ harnesses: new Set(SERVER_HARNESSES) }).find((entry) => entry.id === agentId);
    if (!agent) throw invalid(`There is no agent "${agentId}".`);
    if (!agent.harness || !SERVER_HARNESSES.includes(agent.harness)) {
      throw invalid(`Only agents signed in on your server run there, on your own plan: Claude Code or Codex. Pick one of them, or run ${agent.name} in Otterflo cloud.`);
    }
    const account = macAccountsOf(server.serves)?.[agent.harness];
    const signedIn = servesOf(server.serves).agents.includes(agent.harness) && !!(account?.email || account?.method || account?.plan);
    if (!signedIn) throw invalid(serverSignedOutMessage(agent.name, agent.harness, server.name));
    return { ...agent, available: true };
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

  /**
   * `400` for a start an agent for chats the person types only (Antigravity) refuses
   * (`typedChatRefusal`). Checked first for `mac:<id>`, before `mac`'s checks: it looks up no
   * Mac, so it tells nothing about anyone's Macs.
   */
  requireTypedChat(agentId: string, start: MacStart): void {
    const refusal = typedChatRefusal(agentId, start);
    if (refusal) throw invalid(refusal);
  }

  /**
   * The person's own Mac a run names (`mac:<id>`, contracts/remote-runners.md, "A person's Mac"):
   * never for a routine's run (403), only from the person themselves, signed in (an API key or an
   * agent's run token acting for them is 403), only one of their own Macs in the workspace (403 for
   * anything else, saying nothing of other people's Macs), and one that has connected. Check 2's one
   * exception: a helper on the person's plan (`planHelper`), from a card they answered, for a lead
   * they started themselves on this Mac and that still goes there (contracts/agent-swarms.md, "Plans").
   */
  async mac(workspaceId: string, runnerId: string, startedBy: Actor, options: { routine: boolean; planHelper?: RunPlanHelper | null }): Promise<Runner> {
    if (options.routine) throw forbidden(ROUTINES_NEVER_ON_A_MAC);
    if ((startedBy.apiKey || startedBy.run) && !(await this.planHelperPasses(options.planHelper, startedBy, runnerId))) throw forbidden(MACS_ARE_STARTED_BY_PEOPLE);
    const mac = await this.runners.macOf(workspaceId, runnerId, startedBy.userId);
    if (!mac) throw forbidden(ONLY_YOUR_OWN_MAC);
    if (!mac.lastSeenAt) throw invalid(`${mac.name} hasn't connected yet. Turn on Run my tasks on this Mac in the Otterflo app there.`);
    return mac;
  }

  /** Whether a helper's start passes the Mac's check 2 as a plan helper: its lead, read now, is the person's own start on this Mac. */
  private async planHelperPasses(pass: RunPlanHelper | null | undefined, startedBy: Actor, runnerId: string): Promise<boolean> {
    if (!pass) return false;
    const rows: Array<{ started_by: string; status: string; parent_run_id: string | null; routine_id: string | null; sandbox: PlanLeadRun['sandbox']; runner_id: string | null }> =
      await this.dataSource.query(`SELECT "started_by", "status", "parent_run_id", "routine_id", "sandbox", "runner_id" FROM "runs" WHERE "id" = $1`, [pass.leadRunId]);
    const row = rows[0];
    const lead: PlanLeadRun | null = row
      ? { startedBy: row.started_by, status: row.status, parentRunId: row.parent_run_id, routineId: row.routine_id, sandbox: row.sandbox, runnerId: row.runner_id }
      : null;
    return planPassHolds(pass, { userId: startedBy.userId, run: startedBy.run ?? null }, lead, { kind: 'mac', id: runnerId });
  }

  /**
   * A Mac runs the agents of MAC_AGENTS, each the person's own (Claude Code, Codex, Antigravity):
   * 400 for any other, for a kind of run the agent doesn't take there, and while the app there
   * didn't find the agent and its ACP adapter. Whether the server's own runners can run it, or the
   * registry has it verified for the cloud, doesn't matter here.
   */
  async requireMacAgent(mac: Runner, agentId: string, kind: 'task' | 'chat' = 'task'): Promise<AgentDefinition> {
    const agent = this.availability.agentsFor({ harnesses: new Set(MAC_HARNESSES) }).find((entry) => entry.id === agentId);
    if (!agent) throw invalid(`There is no agent "${agentId}".`);
    const macAgent = macAgentOf(agent.harness);
    if (!macAgent) {
      throw invalid(`Only agents you've set up on your Mac run there, on your own plan: ${macAgentNames()}. Pick one of them, or run ${agent.name} in Otterflo cloud.`);
    }
    if (!macAgent.kinds.includes(kind)) throw invalid(macChatsOnlyMessage(agent.name));
    if (!servesOf(mac.serves).agents.includes(macAgent.harness)) {
      throw invalid(`The Otterflo app on ${mac.name} didn't find ${agent.name} and its ACP adapter. Set them up there, then try again.`);
    }
    return { ...agent, available: true };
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
