import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, type EntityManager, In, LessThan, type Repository } from 'typeorm';
import { AgentAvailabilityService } from '../../agent-settings/services/agent-availability.service.js';
import { AgentSettingsService, type ResolvedAgentSettings } from '../../agent-settings/services/agent-settings.service.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { Chat } from '../../chats/entities/chat.entity.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { conflict, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { BUILT_IN_AGENT_ID, turnedOffMessage } from '../../runs/lib/agents-catalog.js';
import { runnerIdOf } from '../../runs/lib/run-types.js';
import { RunnerTargetsService } from '../../runners/services/runner-targets.service.js';
import { modeRank } from '../../runs/lib/run-modes.js';
import { DEFAULT_RUN_MODE, type RunMode } from '../../runs/lib/run-types.js';
import { SearchIndexService } from '../../search/services/search-index.service.js';
import { checkCap } from '../../spend/lib/role-caps.js';
import { spendError } from '../../spend/lib/spend-errors.js';
import { User } from '../../users/entities/user.entity.js';
import type {
  AutomationActionInputDto,
  AutomationAgentInputDto,
  AutomationDto,
  CreateAutomationDto,
  FiringDto,
  ListAutomationsQueryDto,
  ListFiringsQueryDto,
  UpdateAutomationDto,
  WebhookSecretDto,
} from '../dto/automations.dto.js';
import { AutomationFiring } from '../entities/automation-firing.entity.js';
import { Automation } from '../entities/automation.entity.js';
import { type Action, type AutomationAgent, type AutomationBudget, LIMITS, type Trigger } from '../lib/automation-types.js';
import { newHookId, newWebhookSecret } from '../lib/signature.js';
import { hasWebhook, nextRunOf, normalizeTriggers, TriggerError, type TriggerInput, withNextSlots } from '../lib/triggers.js';
import { deriveWebhookSecretKek, sealWebhookSecret } from '../lib/webhook-secret-crypto.js';
import { AutomationFoldersService, type FolderRef, type Reach, type TeamFolder } from './automation-folders.service.js';
import { AutomationNoticesService } from './automation-notices.service.js';

/** Creates in one workspace take turns, so its 100 can't be passed (two-key form, "ofau"). */
const WORKSPACE_LOCK = 0x6f66_6175;
/** Firings and changes of one automation take turns (two-key form, "ofaf"). */
export const AUTOMATION_LOCK = 0x6f66_6166;

export const lockAutomation = (manager: EntityManager, automationId: string) =>
  manager.query('SELECT pg_advisory_xact_lock($1::int, hashtext($2))', [AUTOMATION_LOCK, automationId]);

const MODE_NAMES: Record<RunMode, string> = {
  ask_before_changes: 'Ask before changes',
  accept_edits: 'Accept edits',
  full_access: 'Full access',
};

/** Who is asking about one automation, in its workspace. */
export interface AutomationView {
  automation: Automation;
  reach: Reach;
  /** The caller is its owner. */
  isOwner: boolean;
  /** Its owner, or an owner or admin of the workspace. */
  canManage: boolean;
}

/** The automation and what goes with it once saved: the webhook secret, shown once. */
interface Saved {
  automation: Automation;
  webhookSecret?: string;
  newChat?: string;
}

/** The person an automation acts for, as runs and tasks need them. */
export function actorFor(user: Pick<User, 'id' | 'name' | 'email' | 'image'>, workspaceId: string): Actor {
  return { userId: user.id, name: user.name, email: user.email, image: user.image, apiKey: null, activeWorkspaceId: workspaceId };
}

/**
 * Automations (contracts/automations.md): who sees and changes them, and their fields. Firing
 * them is AutomationFiringService's; the scheduler, the change listener and webhooks call it.
 */
@Injectable()
export class AutomationsService {
  private readonly kek: Buffer;
  private readonly publicUrl: string;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(Automation) private readonly automations: Repository<Automation>,
    @InjectRepository(AutomationFiring) private readonly firings: Repository<AutomationFiring>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly folders: AutomationFoldersService,
    private readonly settings: AgentSettingsService,
    private readonly availability: AgentAvailabilityService,
    private readonly notices: AutomationNoticesService,
    private readonly searchIndex: SearchIndexService,
    @InjectEnv() env: Env,
    private readonly runnerTargets: RunnerTargetsService,
  ) {
    this.kek = deriveWebhookSecretKek(env.BETTER_AUTH_SECRET);
    this.publicUrl = env.API_PUBLIC_URL;
  }

  hookUrl(hookId: string): string {
    return `${this.publicUrl}/v1/hooks/${hookId}`;
  }

  // --- who may do what -------------------------------------------------------------------------

  /** An automation the caller may see: 404 when it isn't there, they aren't in its workspace, or they can't read its folder. */
  async view(actor: Actor, automationId: string): Promise<AutomationView> {
    const missing = notFound('Automation not found.');
    if (!isUuid(automationId)) throw missing;
    const automation = await this.automations.findOneBy({ id: automationId });
    if (!automation) throw missing;
    if (actor.apiKey && actor.apiKey.workspaceId.toLowerCase() !== automation.workspaceId.toLowerCase()) throw missing;
    const reach = await this.folders.reach(automation.workspaceId, actor.userId);
    if (!reach.role || !this.folders.canRead(reach, automation.teamId)) throw missing;
    const isOwner = automation.ownerId === actor.userId;
    return { automation, reach, isOwner, canManage: isOwner || reach.role !== 'member' };
  }

  private async reachIn(actor: Actor, workspaceId: string): Promise<Reach> {
    const missing = notFound('Workspace not found.');
    if (!isUuid(workspaceId)) throw missing;
    if (actor.apiKey && actor.apiKey.workspaceId.toLowerCase() !== workspaceId.toLowerCase()) throw missing;
    const reach = await this.folders.reach(workspaceId, actor.userId);
    if (!reach.role) throw missing;
    return reach;
  }

  private async ownerName(automation: Pick<Automation, 'ownerId'>): Promise<string> {
    const user = await this.users.findOneBy({ id: automation.ownerId });
    return user ? displayName(user) : 'its owner';
  }

  /** 403 unless the caller owns it: what an automation does is its owner's to change. */
  async requireOwner(view: AutomationView, what: string): Promise<void> {
    if (view.isOwner) return;
    throw forbidden(
      `Only ${await this.ownerName(view.automation)}, whose automation this is, can ${what}. ` +
        (view.canManage ? 'Owners and admins can pause, resume, delete or take it over.' : ''),
    );
  }

  private requireManage(view: AutomationView): void {
    if (!view.canManage) throw forbidden("Only the automation's owner, or an owner or admin of the workspace, can do that.");
  }

  // --- reading ---------------------------------------------------------------------------------

  async list(actor: Actor, workspaceId: string, query: ListAutomationsQueryDto = {}): Promise<AutomationDto[]> {
    const reach = await this.reachIn(actor, workspaceId);
    const rows = await this.automations.find({
      where: { workspaceId, ...(query.teamId ? { teamId: query.teamId } : {}), ...(query.projectId ? { projectId: query.projectId } : {}) },
      order: { name: 'ASC', createdAt: 'ASC' },
    });
    const visible = rows.filter((row) => this.folders.canRead(reach, row.teamId));
    return this.toDtos(visible, actor, reach);
  }

  async get(actor: Actor, automationId: string): Promise<AutomationDto> {
    const view = await this.view(actor, automationId);
    return (await this.toDtos([view.automation], actor, view.reach))[0]!;
  }

  async firingsOf(actor: Actor, automationId: string, query: ListFiringsQueryDto = {}): Promise<FiringDto[]> {
    const { automation, isOwner } = await this.view(actor, automationId);
    const before = query.before ? await this.firings.findOneBy({ id: query.before, automationId: automation.id }) : null;
    if (query.before && !before) throw invalid('before must be the id of one of this automation’s firings.');
    const rows = await this.firings.find({
      where: { automationId: automation.id, ...(before ? { createdAt: LessThan(before.createdAt) } : {}) },
      order: { createdAt: 'DESC', id: 'DESC' },
      take: Math.min(Math.max(query.limit ?? 50, 1), 200),
    });
    return this.firingDtos(rows, isOwner);
  }

  /** Firings as clients see them; the webhook body only for the owner. */
  async firingDtos(rows: AutomationFiring[], isOwner: boolean): Promise<FiringDto[]> {
    const runIds = rows.flatMap((row) => (row.runId ? [row.runId] : []));
    const userIds = [...new Set(rows.flatMap((row) => (row.byUserId ? [row.byUserId] : [])))];
    const [runs, users] = await Promise.all([
      runIds.length
        ? (this.dataSource.query(`SELECT "id", "status" FROM "runs" WHERE "id" = ANY($1::uuid[])`, [runIds]) as Promise<Array<{ id: string; status: string }>>)
        : Promise.resolve([]),
      userIds.length ? this.users.findBy({ id: In(userIds) }) : Promise.resolve([]),
    ]);
    const runStatus = new Map(runs.map((run) => [run.id, run.status]));
    const names = new Map(users.map((user) => [user.id, displayName(user)]));
    return rows.map((row) => ({
      id: row.id,
      automationId: row.automationId,
      trigger: { id: row.triggerId, kind: row.triggerKind },
      scheduledFor: row.scheduledFor,
      receivedAt: row.receivedAt,
      status: row.status,
      reason: row.reason,
      error: row.error,
      run: row.runId ? { id: row.runId, status: runStatus.get(row.runId) ?? row.runStatus ?? 'queued' } : null,
      summary: row.summary,
      changes: row.changes ? row.changes.map(({ key: _key, ...change }) => change) : null,
      total: row.total,
      payload: isOwner ? row.payload : null,
      by: row.byUserId ? { userId: row.byUserId, name: names.get(row.byUserId) ?? 'Former member' } : null,
      createdAt: row.createdAt,
    }));
  }

  // --- changing --------------------------------------------------------------------------------

  async create(actor: Actor, workspaceId: string, input: CreateAutomationDto): Promise<AutomationDto> {
    const reach = await this.reachIn(actor, workspaceId);
    const id = randomUUID();
    const teams = await this.folders.teams(workspaceId);
    const folder = await this.folderFor(workspaceId, input.folder.teamId, input.folder.projectId ?? null, teams);
    if (!this.folders.canRead(reach, folder.teamId)) throw forbidden(`You can't open ${folder.path}, so you can't make automations in it.`);
    const settings = await this.settings.resolved(workspaceId);
    const agent = await this.agentFor(workspaceId, input.agent, settings, null);
    const mode = this.modeFor(input.mode ?? DEFAULT_RUN_MODE, settings);
    const budget = this.budgetFor(input.budget, reach, settings, { maxCostCents: null, maxMinutes: null });
    const action = this.actionFor(input.action, null);
    const now = new Date();
    const triggers = this.triggersFor(input.triggers, [], now);
    const secret = hasWebhook(triggers) ? newWebhookSecret() : null;

    const saved = await this.dataSource.transaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock($1::int, hashtext($2))', [WORKSPACE_LOCK, workspaceId]);
      const count = await tx.count(Automation, { where: { workspaceId } });
      if (count >= LIMITS.perWorkspace) {
        throw conflict(`This workspace has ${LIMITS.perWorkspace} automations, the most it can have. Delete one before you add another.`);
      }
      const chatId = action.kind === 'chat' ? await this.newChat(tx, workspaceId, actor.userId, input.name, agent.id) : null;
      return tx.save(
        tx.create(Automation, {
          id,
          workspaceId,
          name: input.name,
          description: input.description ?? '',
          teamId: folder.teamId,
          projectId: folder.projectId,
          ownerId: actor.userId,
          agent,
          mode,
          budget,
          instruction: input.instruction,
          action,
          triggers,
          maxRunsPerDay: input.limits?.maxRunsPerDay ?? LIMITS.defaultRunsPerDay,
          state: 'active',
          pausedReason: null,
          pausedAt: null,
          pausedBy: null,
          chatId,
          nextRunAt: nextRunOf(triggers),
          hookId: secret ? newHookId() : null,
          webhookSecretSealed: secret ? sealWebhookSecret(secret, this.kek, id) : null,
          consecutiveFailures: 0,
        }),
      );
    });
    if (saved.chatId) this.searchIndex.chatChanged(saved.chatId);
    return this.dtoWith({ automation: saved, ...(secret ? { webhookSecret: secret } : {}) }, actor, reach);
  }

  /** Changes what an automation does: its owner's alone. */
  async update(actor: Actor, automationId: string, input: UpdateAutomationDto): Promise<AutomationDto> {
    const view = await this.view(actor, automationId);
    await this.requireOwner(view, 'change what it does');
    const current = view.automation;
    const workspaceId = current.workspaceId;
    const settings = await this.settings.resolved(workspaceId);
    const now = new Date();
    const patch: Partial<Automation> = {};
    if (input.name !== undefined) patch.name = input.name;
    if (input.description !== undefined) patch.description = input.description ?? '';
    if (input.folder) {
      const folder = await this.folderFor(workspaceId, input.folder.teamId, input.folder.projectId ?? null);
      if (!this.folders.canRead(view.reach, folder.teamId)) throw forbidden(`You can't open ${folder.path}, so the automation can't move there.`);
      patch.teamId = folder.teamId;
      patch.projectId = folder.projectId;
    }
    if (input.agent) patch.agent = await this.agentFor(workspaceId, input.agent, settings, current.agent);
    if (input.mode !== undefined) patch.mode = this.modeFor(input.mode, settings);
    if (input.budget !== undefined) patch.budget = this.budgetFor(input.budget, view.reach, settings, current.budget);
    if (input.instruction !== undefined) patch.instruction = input.instruction;
    if (input.action !== undefined) patch.action = this.actionFor(input.action, current.action);
    if (input.limits?.maxRunsPerDay !== undefined) patch.maxRunsPerDay = input.limits.maxRunsPerDay;
    let secret: string | null = null;
    if (input.triggers) {
      const triggers = this.triggersFor(input.triggers, current.triggers, now);
      patch.triggers = triggers;
      patch.nextRunAt = nextRunOf(triggers);
      if (hasWebhook(triggers) && !current.hookId) {
        secret = newWebhookSecret();
        patch.hookId = newHookId();
        patch.webhookSecretSealed = sealWebhookSecret(secret, this.kek, current.id);
      } else if (!hasWebhook(triggers)) {
        patch.hookId = null;
        patch.webhookSecretSealed = null;
      }
    }
    const saved = await this.dataSource.transaction(async (tx) => {
      await lockAutomation(tx, current.id);
      const fresh = await tx.findOneByOrFail(Automation, { id: current.id });
      if (fresh.ownerId !== actor.userId) throw forbidden('This automation was taken over meanwhile, so only its new owner can change it.');
      const action = patch.action ?? fresh.action;
      // A chat action needs a chat of its owner's.
      if (action.kind === 'chat' && !(await this.ownChat(tx, fresh.chatId, fresh.ownerId))) {
        patch.chatId = await this.newChat(tx, workspaceId, fresh.ownerId, patch.name ?? fresh.name, (patch.agent ?? fresh.agent).id);
      }
      await tx.update(Automation, { id: fresh.id }, { ...patch, updatedAt: () => 'now()' } as never);
      return tx.findOneByOrFail(Automation, { id: fresh.id });
    });
    if (patch.chatId) this.searchIndex.chatChanged(patch.chatId);
    return this.dtoWith({ automation: saved, ...(secret ? { webhookSecret: secret } : {}) }, actor, view.reach);
  }

  async remove(actor: Actor, automationId: string): Promise<void> {
    const view = await this.view(actor, automationId);
    this.requireManage(view);
    await this.automations.delete({ id: view.automation.id });
  }

  async pause(actor: Actor, automationId: string): Promise<AutomationDto> {
    const view = await this.view(actor, automationId);
    this.requireManage(view);
    await this.automations
      .createQueryBuilder()
      .update()
      .set({ state: 'paused', pausedReason: 'manual', pausedAt: () => 'now()', pausedBy: actor.userId, updatedAt: () => 'now()' })
      .where('id = :id AND state = :state', { id: view.automation.id, state: 'active' })
      .execute();
    return this.get(actor, automationId);
  }

  /**
   * Makes it active again, counting failures from zero. Schedules carry on from the next slot
   * after now. Its owner, or an owner or admin: it keeps acting for its owner, so this doesn't
   * change what it does. One whose owner left comes back only through a take-over (409). One
   * paused for `lost_access` resumes; the access check runs again at its next firing.
   */
  async resume(actor: Actor, automationId: string): Promise<AutomationDto> {
    const view = await this.view(actor, automationId);
    this.requireManage(view);
    const automation = view.automation;
    if (automation.state === 'active') return this.get(actor, automationId);
    const ownerReach = await this.folders.reach(automation.workspaceId, automation.ownerId);
    if (automation.pausedReason === 'owner_left' || !ownerReach.role) {
      throw conflict(
        `${await this.ownerName(automation)} is no longer a member of this workspace, so it can't act for them. Take it over to keep it running, or delete it.`,
        { details: { pausedReason: 'owner_left' } },
      );
    }
    const triggers = withNextSlots(automation.triggers, new Date());
    await this.automations.update(
      { id: automation.id },
      { state: 'active', pausedReason: null, pausedAt: null, pausedBy: null, consecutiveFailures: 0, triggers, nextRunAt: nextRunOf(triggers), updatedAt: () => 'now()' } as never,
    );
    return this.get(actor, automationId);
  }

  /**
   * An owner or admin makes the automation theirs: it acts for them from now on, is paused until
   * they resume it, gets a chat of theirs and a new webhook secret.
   */
  async takeOver(actor: Actor, automationId: string): Promise<AutomationDto> {
    const view = await this.view(actor, automationId);
    if (view.isOwner) throw invalid('This automation is already yours.');
    if (view.reach.role === 'member') throw forbidden('Only owners and admins can take over an automation.');
    const secret = hasWebhook(view.automation.triggers) ? newWebhookSecret() : null;
    const result = await this.dataSource.transaction(async (tx) => {
      await lockAutomation(tx, view.automation.id);
      const fresh = await tx.findOneByOrFail(Automation, { id: view.automation.id });
      const previousOwner = fresh.ownerId;
      const chatId = fresh.action.kind === 'chat' ? await this.newChat(tx, fresh.workspaceId, actor.userId, fresh.name, fresh.agent.id) : fresh.chatId;
      await tx.update(Automation, { id: fresh.id }, {
        ownerId: actor.userId,
        state: 'paused',
        pausedReason: 'taken_over',
        pausedAt: () => 'now()',
        pausedBy: actor.userId,
        consecutiveFailures: 0,
        chatId,
        ...(secret ? { hookId: newHookId(), webhookSecretSealed: sealWebhookSecret(secret, this.kek, fresh.id) } : {}),
        updatedAt: () => 'now()',
      } as never);
      const stillMember = (await this.folders.reach(fresh.workspaceId, previousOwner, tx)).role !== null;
      await this.notices.add(
        {
          workspaceId: fresh.workspaceId,
          automationId: fresh.id,
          reason: 'taken_over',
          message: `${displayName(actor)} took over this automation. It is paused until they resume it.`,
          recipients: [actor.userId, ...(stillMember ? [previousOwner] : [])],
        },
        tx,
      );
      return { automation: await tx.findOneByOrFail(Automation, { id: fresh.id }), chatId: chatId !== fresh.chatId ? chatId : null };
    });
    if (result.chatId) this.searchIndex.chatChanged(result.chatId);
    return this.dtoWith({ automation: result.automation, ...(secret ? { webhookSecret: secret } : {}) }, actor, view.reach);
  }

  async rotateSecret(actor: Actor, automationId: string): Promise<WebhookSecretDto> {
    const view = await this.view(actor, automationId);
    await this.requireOwner(view, 'rotate its webhook secret');
    if (!hasWebhook(view.automation.triggers) || !view.automation.hookId) throw invalid('This automation has no webhook trigger.');
    const secret = newWebhookSecret();
    await this.automations.update(
      { id: view.automation.id },
      { webhookSecretSealed: sealWebhookSecret(secret, this.kek, view.automation.id), updatedAt: () => 'now()' } as never,
    );
    return { hookId: view.automation.hookId, url: this.hookUrl(view.automation.hookId), secret };
  }

  // --- helpers ---------------------------------------------------------------------------------

  private async folderFor(workspaceId: string, teamId: string, projectId: string | null, teams?: Map<string, TeamFolder>): Promise<FolderRef> {
    const folder = await this.folders.folder(workspaceId, teamId, projectId, teams);
    if (!folder) throw invalid(projectId ? 'That project is not in that team folder of this workspace.' : 'That team folder is not in this workspace.');
    return folder;
  }

  /**
   * The agent, checked: one this server can start, on in the workspace, not an assistant over
   * MCP. Saved with its model (the one given, the one it had, or the workspace's default now).
   */
  private async agentFor(
    workspaceId: string,
    input: AutomationAgentInputDto | undefined,
    settings: ResolvedAgentSettings,
    current: AutomationAgent | null,
  ): Promise<AutomationAgent> {
    const id = input?.id ?? current?.id ?? settings.defaultAgent ?? BUILT_IN_AGENT_ID;
    // Runs on a remote runner need the agent there, not on this server (contracts/remote-runners.md).
    const where = input?.where !== undefined ? input.where : (current?.where ?? null);
    const runnerId = runnerIdOf(where);
    const runner = runnerId ? await this.runnerTargets.runner(workspaceId, runnerId) : null;
    const agent = runner ? await this.runnerTargets.requireAgent(runner, id) : await this.availability.find(id);
    if (!agent) throw invalid(`There is no agent "${id}".`);
    if (agent.kind === 'mcp') throw invalid(`${agent.name} works over MCP, so Otterflo can't start it. Pick an agent that runs here.`);
    if (!agent.available || !agent.harness) throw invalid(`${agent.name} isn't available on this server yet.`);
    if (settings.disabledAgents.includes(agent.id)) throw invalid(turnedOffMessage(agent.name));
    const model = input?.model
      ? { provider: input.model.provider, id: input.model.id }
      : current && current.id === agent.id
        ? current.model
        : settings.defaultModel;
    if (runner) await this.runnerTargets.requireModel(runner, workspaceId, model, !!agent.personalSignIn);
    return { id: agent.id, name: agent.name, model: { provider: model.provider, id: model.id }, ...(runner ? { where: `runner:${runner.id}` as const } : {}) };
  }

  private modeFor(mode: RunMode, settings: ResolvedAgentSettings): RunMode {
    if (modeRank(mode) > modeRank(settings.maxRunMode)) {
      throw forbidden(
        `This workspace lets runs go up to ${MODE_NAMES[settings.maxRunMode]}, so an automation can't run in ${MODE_NAMES[mode]}. ` +
          'Pick a lower mode, or ask an owner or admin to allow it.',
      );
    }
    return mode;
  }

  /** The budget as set, merged over what it had; above the owner's role cap answers 403. */
  private budgetFor(
    input: { maxCostCents?: number | null; maxMinutes?: number | null } | undefined,
    ownerReach: Reach,
    settings: ResolvedAgentSettings,
    current: AutomationBudget,
  ): AutomationBudget {
    const budget: AutomationBudget = {
      maxCostCents: input?.maxCostCents === undefined ? current.maxCostCents : input.maxCostCents,
      maxMinutes: input?.maxMinutes === undefined ? current.maxMinutes : input.maxMinutes,
    };
    if (budget.maxCostCents !== null) {
      const cap = checkCap(ownerReach.role ?? 'member', settings.runBudgetCaps, budget.maxCostCents, settings.defaultBudget.maxCostCents);
      if ('overCap' in cap) {
        const { message, ...details } = cap.overCap;
        throw spendError('run_budget_over_cap', message, 403, details);
      }
    }
    return budget;
  }

  private actionFor(input: AutomationActionInputDto | undefined, current: Action | null): Action {
    if (!input) return current ?? { kind: 'chat' };
    if (input.kind === 'chat') {
      if (input.title !== undefined || input.description !== undefined || input.status !== undefined) {
        throw invalid('title, description and status are for task actions.');
      }
      return { kind: 'chat' };
    }
    const previous = current?.kind === 'task' ? current : null;
    const title = input.title ?? previous?.title;
    if (!title) throw invalid('A task action needs a title, such as "Weekly report {{date}}".');
    return { kind: 'task', title, description: input.description ?? previous?.description ?? '', status: input.status ?? previous?.status ?? 'todo' };
  }

  private triggersFor(inputs: TriggerInput[], existing: readonly Trigger[], now: Date): Trigger[] {
    try {
      return normalizeTriggers(inputs, existing, now);
    } catch (error) {
      if (error instanceof TriggerError) throw invalid(error.message);
      throw error;
    }
  }

  /** A chat of the owner's for a `chat` action, named after the automation, with its agent. */
  async newChat(manager: EntityManager, workspaceId: string, ownerId: string, name: string, agentId: string): Promise<string> {
    const chat = await manager.save(manager.create(Chat, { workspaceId, createdBy: ownerId, title: name, agentId }));
    return chat.id;
  }

  /** Whether a chat is there and its owner's. */
  async ownChat(manager: EntityManager, chatId: string | null, ownerId: string): Promise<boolean> {
    if (!chatId) return false;
    return manager.existsBy(Chat, { id: chatId, createdBy: ownerId });
  }

  private async dtoWith(saved: Saved, actor: Actor, reach: Reach): Promise<AutomationDto> {
    const [dto] = await this.toDtos([saved.automation], actor, reach);
    return saved.webhookSecret ? { ...dto!, webhookSecret: saved.webhookSecret } : dto!;
  }

  /** Automations as the caller sees them, with names, folders, today's runs and the last firing, in a few queries. */
  async toDtos(rows: Automation[], actor: Pick<Actor, 'userId'>, reach: Reach): Promise<AutomationDto[]> {
    if (!rows.length) return [];
    const workspaceId = rows[0]!.workspaceId;
    const ids = rows.map((row) => row.id);
    const userIds = [...new Set(rows.flatMap((row) => [row.ownerId, ...(row.pausedBy ? [row.pausedBy] : [])]))];
    const [teams, projects, users, today, last] = await Promise.all([
      this.folders.teams(workspaceId),
      this.folders.projects(workspaceId, rows.flatMap((row) => (row.projectId ? [row.projectId] : []))),
      this.users.findBy({ id: In(userIds) }),
      this.dataSource.query(
        `SELECT "automation_id", count(*)::int AS "count" FROM "runs"
         WHERE "automation_id" = ANY($1::uuid[]) AND "created_at" >= (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
         GROUP BY 1`,
        [ids],
      ) as Promise<Array<{ automation_id: string; count: number }>>,
      this.dataSource.query(
        `SELECT DISTINCT ON ("automation_id") "automation_id", "id", "trigger_kind", "status", "reason", "created_at", "run_id"
         FROM "automation_firings" WHERE "automation_id" = ANY($1::uuid[])
         ORDER BY "automation_id", "created_at" DESC, "id" DESC`,
        [ids],
      ) as Promise<Array<{ automation_id: string; id: string; trigger_kind: AutomationFiring['triggerKind']; status: AutomationFiring['status']; reason: AutomationFiring['reason']; created_at: Date; run_id: string | null }>>,
    ]);
    const names = new Map(users.map((user) => [user.id, displayName(user)]));
    const runsToday = new Map(today.map((row) => [row.automation_id, row.count]));
    const lastFiring = new Map(last.map((row) => [row.automation_id, row]));
    return rows.map((row) => {
      const team = teams.get(row.teamId);
      const project = row.projectId ? projects.get(row.projectId) : null;
      const isOwner = row.ownerId === actor.userId;
      const latest = lastFiring.get(row.id);
      return {
        id: row.id,
        workspaceId: row.workspaceId,
        name: row.name,
        description: row.description,
        folder: {
          teamId: row.teamId,
          projectId: row.projectId,
          name: project?.name ?? team?.name ?? '',
          path: project?.path ?? (team ? `/${team.name}` : ''),
        },
        owner: { userId: row.ownerId, name: names.get(row.ownerId) ?? 'Former member' },
        agent: { id: row.agent.id, name: row.agent.name, model: { provider: row.agent.model.provider, id: row.agent.model.id }, where: row.agent.where ?? null },
        mode: row.mode,
        budget: { maxCostCents: row.budget?.maxCostCents ?? null, maxMinutes: row.budget?.maxMinutes ?? null },
        instruction: row.instruction,
        action: row.action.kind === 'chat' ? { kind: 'chat', chatId: row.chatId } : { kind: 'task', title: row.action.title, description: row.action.description, status: row.action.status },
        triggers: row.triggers.map((trigger) => {
          switch (trigger.kind) {
            case 'schedule':
              return { id: trigger.id, kind: trigger.kind, cron: trigger.cron, timeZone: trigger.timeZone, nextAt: row.state === 'active' ? trigger.nextAt : null };
            case 'event':
              return { id: trigger.id, kind: trigger.kind, on: trigger.on, path: trigger.path, status: trigger.status };
            case 'webhook':
              return { id: trigger.id, kind: trigger.kind, hookId: row.hookId ?? '', url: row.hookId ? this.hookUrl(row.hookId) : '' };
          }
        }),
        limits: { maxRunsPerDay: row.maxRunsPerDay },
        state: row.state,
        pausedReason: row.pausedReason,
        pausedAt: row.pausedAt,
        pausedBy: row.pausedBy ? { userId: row.pausedBy, name: names.get(row.pausedBy) ?? 'Former member' } : null,
        runsToday: runsToday.get(row.id) ?? 0,
        nextRunAt: row.state === 'active' ? row.nextRunAt : null,
        lastFiring: latest
          ? { id: latest.id, kind: latest.trigger_kind, status: latest.status, reason: latest.reason, at: latest.created_at, runId: latest.run_id }
          : null,
        canEdit: isOwner,
        canManage: isOwner || (reach.role !== null && reach.role !== 'member'),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      };
    });
  }
}
