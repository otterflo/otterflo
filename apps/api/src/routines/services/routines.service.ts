import { randomUUID } from 'node:crypto';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, type EntityManager, In, IsNull, LessThan, type Repository } from 'typeorm';
import { AgentAvailabilityService } from '../../agent-settings/services/agent-availability.service.js';
import { AUTO_MODEL, autoOnlyMessage, isAutoModel } from '../../model-providers/lib/routing-catalog.js';
import { AgentSettingsService, type ResolvedAgentSettings } from '../../agent-settings/services/agent-settings.service.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { higher, looserMode, requireSignedIn, switchedOn } from '../../auth/lib/looser.js';
import { Chat } from '../../chats/entities/chat.entity.js';
import { readableChats } from '../../chats/lib/readable-chats.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { conflict, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { BUILT_IN_AGENT_ID, turnedOffMessage } from '../../runs/lib/agents-catalog.js';
import { isMachineWhere, macIdOf, runnerIdOf, serverIdOf } from '../../runs/lib/run-types.js';
import { ROUTINES_NEVER_ON_A_MAC } from '../../runners/lib/runner-types.js';
import { ROUTINES_NEVER_ON_A_PLAN } from '../../machines/lib/machine-types.js';
import { ROUTINES_NEVER_ON_A_SERVER } from '../../runners/lib/runner-heartbeat.js';
import { RunLocationSettingsService } from '../../run-locations/services/run-location-settings.service.js';
import { RunnerTargetsService } from '../../runners/services/runner-targets.service.js';
import { cappedMode, modeRank } from '../../runs/lib/run-modes.js';
import { DEFAULT_RUN_MODE, MODE_NAMES, type RunMode } from '../../runs/lib/run-types.js';
import { SearchIndexService } from '../../search/services/search-index.service.js';
import { OwnAccountUsesService } from '../../sharing/services/own-account-uses.service.js';
import { checkCap } from '../../spend/lib/role-caps.js';
import { spendError } from '../../spend/lib/spend-errors.js';
import { RoutineHelperLimits } from '../../swarms/services/swarm-seams.js';
import type { WorkspaceRole } from '../../tokens/lib/access-token.js';
import { User } from '../../users/entities/user.entity.js';
import { primaryRole } from '../../workspaces/services/workspace-access.service.js';
import type {
  RoutineActionInputDto,
  RoutineAgentInputDto,
  RoutineDto,
  CreateRoutineDto,
  FiringDto,
  ListRoutinesQueryDto,
  ListFiringsQueryDto,
  UpdateRoutineDto,
  WebhookSecretDto,
} from '../dto/routines.dto.js';
import { RoutineFiring } from '../entities/routine-firing.entity.js';
import { Routine } from '../entities/routine.entity.js';
import type { RoutineKeeperInputDto, RoutineLaneInputDto } from '../dto/routine-lanes.dto.js';
import { type AskedIn, keepAskedChat } from '../lib/asked-chat.js';
import { firedIn, folderOfChange, type Move, withoutCause } from '../lib/fired-in.js';
import { defaultDeadlineZone, LANE_TASK_ACTION, LaneError, normalizeKeeper, normalizeLanes } from '../lib/lanes.js';
import { lockRoutine } from '../lib/routine-lock.js';
import { type Allowance, leastOf, type Raise, type RaiseKind, raisesBetween, readsTheSame, unaskedRaise, unaskedSecond } from '../lib/routine-raises.js';
import { type Action, type Keeper, type Lane, type RoutineAgent, type RoutineBudget, LIMITS, OWN_PAUSES, shownChange, type Trigger } from '../lib/routine-types.js';
import { byActor, type ChangedBy, changeBetween, describeRoutine, recordVersion, sameFields, SECRET_REPLACED, type VersionField } from '../lib/routine-versions.js';
import { newHookId, newWebhookSecret } from '../lib/signature.js';
import { hasWebhook, nextRunOf, normalizeTriggers, TriggerError, type TriggerInput, withNextSlots } from '../lib/triggers.js';
import { endGivenUp, waitsUntil } from '../lib/waiting-starts.js';
import { nodeOf, RoutineChangesService } from './routine-changes.service.js';
import { RoutineFoldersService, type FolderRef, type Reach, type TeamFolder } from './routine-folders.service.js';
import { RoutineNoticesService } from './routine-notices.service.js';
import { RoutinePluginsService } from './routine-plugins.service.js';
import { RoutineListeningService } from './routine-listening.service.js';
import { RoutineLanesService } from './routine-lanes.service.js';
import { goneRun, RoutineRunsService } from './routine-runs.service.js';
import { providerName } from '../../plugins/services/plugin-accounts.service.js';
import type { FiringPlugin, PluginTrigger } from '../lib/routine-types.js';
import { Keyring, type Sealer } from '../../encryption/lib/keyring.js';

/** Creates in one workspace take turns, so its 100 can't be passed (two-key form, "ofau"). */
const WORKSPACE_LOCK = 0x6f66_6175;
/** How often a change is worked out again when the routine changed under it, before the caller is told. */
const UPDATE_TRIES = 5;

/** Who is asking about one routine, in its workspace. */
export interface RoutineView {
  routine: Routine;
  reach: Reach;
  /** The caller is its owner. */
  isOwner: boolean;
  /** Its owner, or an owner or admin of the workspace. */
  canManage: boolean;
}

/** The routine and what goes with it once saved: the webhook secret, shown once. */
interface Saved {
  routine: Routine;
  webhookSecret?: string;
  newChat?: string;
}

interface Changing {
  /** Who the change is recorded as, when it isn't the caller themselves: their agent, with its run and chat. */
  by?: ChangedBy;
  /**
   * For an agent's change: what its person was asked about on a card. One that raises anything else
   * by the time it is saved is refused (contracts/routines.md, "A routine's own rules").
   */
  asked?: ReadonlySet<RaiseKind>;
}

/** A change to a routine there is already. */
interface ChangingOne extends Changing {
  /** Called once something really changed and is saved: a call can ask for what is so already. */
  saved?: () => void;
}

type RunLimits = Pick<Routine, 'mode' | 'planFirst' | 'maxHelpers'>;

/** Whether a routine's runs do more without asking after a change: a higher mode, no plan first, more agents they may start. */
const goesFurther = (before: RunLimits, after: RunLimits): boolean =>
  looserMode(before.mode, after.mode) || switchedOn(!before.planFirst, !after.planFirst) || higher(before.maxHelpers, after.maxHelpers);

/** The person a routine acts for, as runs and tasks need them. */
export function actorFor(user: Pick<User, 'id' | 'name' | 'email' | 'image'>, workspaceId: string): Actor {
  return { userId: user.id, name: user.name, email: user.email, image: user.image, apiKey: null, activeWorkspaceId: workspaceId };
}

/**
 * Routines (contracts/routines.md): who sees and changes them, and their fields. Firing
 * them is RoutineFiringService's; the scheduler, the change listener and webhooks call it. The
 * swarms module reads a routine's `limits.maxHelpers` through RoutineHelperLimits.
 */
@Injectable()
export class RoutinesService implements OnModuleInit {
  private readonly sealer: Sealer;
  private readonly publicUrl: string;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(Routine) private readonly routines: Repository<Routine>,
    @InjectRepository(RoutineFiring) private readonly firings: Repository<RoutineFiring>,
    @InjectRepository(User) private readonly users: Repository<User>,
    private readonly folders: RoutineFoldersService,
    private readonly settings: AgentSettingsService,
    private readonly availability: AgentAvailabilityService,
    private readonly notices: RoutineNoticesService,
    private readonly searchIndex: SearchIndexService,
    @InjectEnv() env: Env,
    keyring: Keyring,
    private readonly runnerTargets: RunnerTargetsService,
    private readonly plugins: RoutinePluginsService,
    private readonly listening: RoutineListeningService,
    private readonly runLocations: RunLocationSettingsService,
    private readonly lanes: RoutineLanesService,
    private readonly helperLimits: RoutineHelperLimits,
    private readonly routineRuns: RoutineRunsService,
    private readonly ownAccounts: OwnAccountUsesService,
    private readonly changes: RoutineChangesService,
  ) {
    this.sealer = keyring.sealer('routine-webhook-secret');
    this.publicUrl = env.API_PUBLIC_URL;
  }

  onModuleInit(): void {
    // A routine's run may start agents only once its owner let it (contracts/routines.md, "Agents its runs start").
    this.helperLimits.set(async (routineId) => {
      if (!isUuid(routineId)) return null;
      const row = await this.routines.findOne({ where: { id: routineId }, select: { id: true, maxHelpers: true } });
      return row?.maxHelpers ?? null;
    });
  }

  hookUrl(hookId: string): string {
    return `${this.publicUrl}/v1/hooks/${hookId}`;
  }

  // --- who may do what -------------------------------------------------------------------------

  /** A routine the caller may see: 404 when it isn't there, they aren't in its workspace, or they can't read its folder. */
  async view(actor: Actor, routineId: string): Promise<RoutineView> {
    const missing = notFound('Routine not found.');
    if (!isUuid(routineId)) throw missing;
    const routine = await this.routines.findOneBy({ id: routineId });
    if (!routine) throw missing;
    if (actor.apiKey && actor.apiKey.workspaceId.toLowerCase() !== routine.workspaceId.toLowerCase()) throw missing;
    const reach = await this.folders.reach(routine.workspaceId, actor.userId);
    if (!reach.role || !this.folders.canRead(reach, routine.teamId)) throw missing;
    const isOwner = routine.ownerId === actor.userId;
    return { routine, reach, isOwner, canManage: isOwner || reach.role !== 'member' };
  }

  /** Of these routines, the ones a person may see now, by id: `view`'s rule, in one look for them all. */
  async seen(workspaceId: string, userId: string, routineIds: readonly string[]): Promise<Map<string, Routine>> {
    const ids = [...new Set(routineIds.filter(isUuid))];
    if (!ids.length) return new Map();
    const [reach, rows] = await Promise.all([this.folders.reach(workspaceId, userId), this.routines.findBy({ id: In(ids), workspaceId })]);
    return new Map(rows.filter((row) => this.folders.canRead(reach, row.teamId)).map((row) => [row.id, row]));
  }

  private async reachIn(actor: Actor, workspaceId: string): Promise<Reach> {
    const missing = notFound('Workspace not found.');
    if (!isUuid(workspaceId)) throw missing;
    if (actor.apiKey && actor.apiKey.workspaceId.toLowerCase() !== workspaceId.toLowerCase()) throw missing;
    const reach = await this.folders.reach(workspaceId, actor.userId);
    if (!reach.role) throw missing;
    return reach;
  }

  async ownerName(routine: Pick<Routine, 'ownerId'>): Promise<string> {
    const user = await this.users.findOneBy({ id: routine.ownerId });
    return user ? displayName(user) : 'its owner';
  }

  /** 403 unless the caller owns it: what a routine does is its owner's to change. */
  async requireOwner(view: RoutineView, what: string): Promise<void> {
    if (view.isOwner) return;
    throw forbidden(
      `Only ${await this.ownerName(view.routine)}, whose routine this is, can ${what}. ` +
        (view.canManage ? 'Owners and admins can pause, resume, delete or take it over.' : ''),
    );
  }

  private requireManage(view: RoutineView): void {
    if (!view.canManage) throw forbidden("Only the routine's owner, or an owner or admin of the workspace, can do that.");
  }

  /** The routine as it is under its lock, for a caller who still manages it: someone may have taken it over or deleted it since. */
  private async lockedForManaging(tx: EntityManager, view: RoutineView, actor: Actor): Promise<Routine> {
    const fresh = await this.locked(tx, view.routine.id);
    this.requireManage({ ...view, routine: fresh, canManage: fresh.ownerId === actor.userId || view.reach.role !== 'member' });
    return fresh;
  }

  private async locked(tx: EntityManager, routineId: string): Promise<Routine> {
    await lockRoutine(tx, routineId);
    const fresh = await tx.findOneBy(Routine, { id: routineId });
    if (!fresh) throw notFound('Routine not found.');
    return fresh;
  }

  // --- reading ---------------------------------------------------------------------------------

  async list(actor: Actor, workspaceId: string, query: ListRoutinesQueryDto = {}): Promise<RoutineDto[]> {
    const reach = await this.reachIn(actor, workspaceId);
    const rows = await this.routines.find({
      where: { workspaceId, ...(query.teamId ? { teamId: query.teamId } : {}), ...(query.projectId ? { projectId: query.projectId } : {}) },
      order: { name: 'ASC', createdAt: 'ASC' },
    });
    const visible = rows.filter((row) => this.folders.canRead(reach, row.teamId));
    return this.toDtos(visible, actor, reach);
  }

  async get(actor: Actor, routineId: string): Promise<RoutineDto> {
    const view = await this.view(actor, routineId);
    return this.dtoWith({ routine: view.routine }, actor, view.reach);
  }

  async firingsOf(actor: Actor, routineId: string, query: ListFiringsQueryDto = {}): Promise<FiringDto[]> {
    const view = await this.view(actor, routineId);
    const { routine } = view;
    const before = query.before ? await this.firings.findOneBy({ id: query.before, routineId: routine.id }) : null;
    if (query.before && !before) throw invalid('before must be the id of one of this routine’s firings.');
    const rows = await this.firings.find({
      where: { routineId: routine.id, ...(before ? { createdAt: LessThan(before.createdAt) } : {}) },
      order: { createdAt: 'DESC', id: 'DESC' },
      take: Math.min(Math.max(query.limit ?? 50, 1), 200),
    });
    return this.firingsFor(rows, actor, view);
  }

  /** One firing, as its list shows it: a run's "Started by" (W155). */
  async firingOf(actor: Actor, routineId: string, firingId: string): Promise<FiringDto> {
    const view = await this.view(actor, routineId);
    const row = isUuid(firingId) ? await this.firings.findOneBy({ id: firingId, routineId: view.routine.id }) : null;
    if (!row) throw notFound('Firing not found.');
    return (await this.firingsFor([row], actor, view))[0]!;
  }

  /** A routine's firings as this person sees them, without the names of what has left its team folder since. */
  private async firingsFor(rows: RoutineFiring[], actor: Actor, view: Pick<RoutineView, 'routine' | 'reach' | 'isOwner'>): Promise<FiringDto[]> {
    const gone = await this.changes.goneFor(actor, view.routine, rows.flatMap((row) => row.changes ?? []));
    return this.changes.withoutPlacesGone(view.routine.teamId, await this.firingDtos(rows, actor, view, gone));
  }

  /**
   * Firings of one routine as the caller sees them: the webhook body only for the owner, how its run
   * went as RoutineRunsService says, no change of a file in `gone`, and what fired it while it was in a
   * folder they can't open not at all.
   */
  async firingDtos(
    rows: RoutineFiring[],
    actor: Actor,
    view: Pick<RoutineView, 'routine' | 'reach' | 'isOwner'>,
    gone: ReadonlySet<string> = new Set(),
  ): Promise<FiringDto[]> {
    const { routine, reach, isOwner } = view;
    const runs = rows.flatMap((row) => (row.runId ? [{ id: row.runId, ownerId: routine.ownerId }] : []));
    const userIds = [...new Set(rows.flatMap((row) => (row.byUserId ? [row.byUserId] : [])))];
    const [described, users] = await Promise.all([
      this.routineRuns.describe({ actor, workspaceId: routine.workspaceId, role: reach.role ?? 'member' }, runs),
      userIds.length ? this.users.findBy({ id: In(userIds) }) : Promise.resolve([]),
    ]);
    const names = new Map(users.map((user) => [user.id, displayName(user)]));
    // Each lane's result, and a kept routine's (contracts/routines.md, "Results").
    const results = await this.lanes.resultsOf(rows.map((row) => row.id));
    const now = new Date();
    const firings = rows.map((row): FiringDto => ({
      id: row.id,
      routineId: row.routineId,
      trigger: { id: row.triggerId, kind: row.triggerKind },
      scheduledFor: row.scheduledFor,
      receivedAt: row.receivedAt,
      status: row.status,
      reason: row.reason,
      error: row.error,
      retryUntil: waitsUntil(row, routine, now),
      run: row.runId ? (described.get(row.runId)?.run ?? goneRun(row.runId, row.runStatus)) : null,
      wrote: (row.runId && described.get(row.runId)?.wrote) || null,
      summary: row.summary,
      changes: row.changes ? row.changes.filter((change) => !gone.has(nodeOf(change))).map(shownChange) : null,
      total: row.total,
      payload: isOwner ? row.payload : null,
      by: row.byUserId ? { userId: row.byUserId, name: names.get(row.byUserId) ?? 'Former member' } : null,
      github: (row.github as unknown as Record<string, unknown> | null) ?? null,
      plugin: row.plugin ? pluginFor(row.plugin, isOwner) : null,
      results: results.get(row.id) ?? null,
      createdAt: row.createdAt,
    }));
    const elsewhere = await this.firedElsewhere(rows, firings, view);
    return firings.map((firing) => (elsewhere.has(firing.id) ? withoutCause(firing, (teamId) => this.folders.canRead(reach, teamId)) : firing));
  }

  /** Which of a routine's firings belong to a folder the caller can't open, by their ids: it moved since. */
  private async firedElsewhere(rows: RoutineFiring[], firings: FiringDto[], { routine, reach }: Pick<RoutineView, 'routine' | 'reach'>): Promise<Set<string>> {
    // Whoever opens every folder has nothing to look up.
    if (!rows.length || !this.folders.readable(reach)) return new Set();
    const taskIds = [...new Set(rows.flatMap((row) => (row.github ? [row.github.taskId] : [])))];
    const [moves, teams, tasks] = await Promise.all([
      this.dataSource.query<Move[]>(
        `SELECT "created_at" AS "at", "before"->'folder'->>'teamId' AS "from" FROM "routine_versions" WHERE "routine_id" = $1 AND 'folder' = ANY("fields") ORDER BY "version"`,
        [routine.id],
      ),
      this.folders.teams(routine.workspaceId).then((found) => [...found.values()]),
      taskIds.length
        ? this.dataSource.query<Array<{ task_id: string; team_id: string }>>(
            `SELECT ti."task_id", t."id" AS "team_id" FROM "task_ids" ti JOIN "teams" t ON t."workspace_id" = ti."workspace_id" AND t."root_id" = ti."root_id"
             WHERE ti."workspace_id" = $1 AND ti."task_id" = ANY($2::text[])`,
            [routine.workspaceId, taskIds],
          )
        : Promise.resolve([]),
    ]);
    const opens = (teamId: string | null) => !!teamId && this.folders.canRead(reach, teamId);
    const [folderOf, teamOfTask] = [folderOfChange(teams), new Map(tasks.map((task) => [task.task_id, task.team_id]))];
    const closed = teams.filter((team) => !opens(team.id));
    // Why a firing was skipped can name the folder it was in: "Alex Morgan can no longer open /Finance."
    const names = (error: string | null) => closed.some((team) => error?.includes(`/${team.name}`));
    return new Set(rows.filter((row, i) => names(row.error) || !firedIn(row, firings[i]!, routine.teamId, moves, folderOf, teamOfTask).every(opens)).map((row) => row.id));
  }

  // --- changing --------------------------------------------------------------------------------

  /** `inTransaction`: more to do in the transaction that saves it (combining copies pauses them). */
  async create(
    actor: Actor,
    workspaceId: string,
    input: CreateRoutineDto,
    /**
     * `defaultMode`: the mode with none picked, instead of the default (an agent's own, for create_routine).
     * `askedIn`: the chat an agent was asked for it in, which it keeps as its own when that is safe.
     * `onlyTeam`: with `asked`, the one team whose routines the agent sees, for a task's run.
     */
    options: { inTransaction?: (tx: EntityManager, saved: Routine) => Promise<void>; defaultMode?: RunMode; askedIn?: AskedIn | null; onlyTeam?: string | null } & Changing = {},
  ): Promise<RoutineDto> {
    const reach = await this.reachIn(actor, workspaceId);
    const id = randomUUID();
    const teams = await this.folders.teams(workspaceId);
    const folder = await this.folderFor(workspaceId, input.folder.teamId, input.folder.projectId ?? null, teams);
    if (!this.folders.canRead(reach, folder.teamId)) throw forbidden(`You can't open ${folder.path}, so you can't make routines in it.`);
    const settings = await this.settings.resolved(workspaceId);
    const agent = await this.agentFor(workspaceId, input.agent, settings, null, reach.role);
    // With no mode picked, the default, lowered to what the workspace allows.
    const mode = this.modeFor(input.mode ?? cappedMode(options.defaultMode ?? DEFAULT_RUN_MODE, settings.maxRunMode), settings);
    // Plan first (contracts/agent-runs.md, "Plan first"): a routine's runs go to Otterflo's runners or a remote runner, where it works.
    const planFirst = input.planFirst === true;
    const budget = this.budgetFor(input.budget, reach, settings, { maxCostCents: null, maxMinutes: null });
    // Lanes run as tasks: with lanes and no action, a task in each lane's folder (contracts/routines.md, "Lanes").
    const action = this.actionFor(input.action ?? (input.lanes?.length ? { ...LANE_TASK_ACTION } : undefined), null);
    const now = new Date();
    const triggers = this.triggersFor(input.triggers, [], now);
    await this.plugins.checkTriggers(workspaceId, actor.userId, folder, action.kind, triggers);
    const lanes = this.lanesFor(input.lanes ?? [], []);
    const keeper = this.keeperFor(input.keeper, triggers);
    const maxRunsPerDay = input.limits?.maxRunsPerDay ?? Math.max(LIMITS.defaultRunsPerDay, lanes.length);
    await this.lanes.check({ workspaceId, ownerReach: reach, folder, lanes, keeper, action, triggers, maxRunsPerDay, teams });
    const maxHelpers = await this.maxHelpersFor(workspaceId, input.limits?.maxHelpers ?? 0);
    const secret = hasWebhook(triggers) ? newWebhookSecret() : null;
    // Never a chat whose run read someone's own account: that counts for the chat's later runs, so all the routine's would ask before each change others can read.
    const askedIn = action.kind === 'chat' && options.askedIn && !(await this.ownAccounts.ofRun(options.askedIn.runId)).length ? options.askedIn : null;

    const saved = await this.dataSource.transaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock($1::int, hashtext($2))', [WORKSPACE_LOCK, workspaceId]);
      const count = await tx.count(Routine, { where: { workspaceId } });
      if (count >= LIMITS.perWorkspace) {
        throw conflict(`This workspace has ${LIMITS.perWorkspace} routines, the most it can have. Delete one before you add another.`);
      }
      if (options.asked) {
        const { raises } = await this.overNamesakes(tx, actor, workspaceId, input, { defaultMode: mode, teamId: options.onlyTeam ?? null, reach, settings });
        refuseUnasked(raises, options.asked, unaskedSecond);
      }
      const kept = askedIn && (await keepAskedChat(tx, askedIn, { workspaceId, ownerId: actor.userId, name: input.name, rootId: folder.rootId })) ? askedIn.chatId : null;
      const chatId = action.kind === 'chat' ? (kept ?? (await this.newChat(tx, workspaceId, actor.userId, input.name, agent.id))) : null;
      const routine = await tx.save(
        tx.create(Routine, {
          id,
          workspaceId,
          name: input.name,
          description: input.description ?? '',
          teamId: folder.teamId,
          projectId: folder.projectId,
          ownerId: actor.userId,
          agent,
          mode,
          planFirst,
          budget,
          instruction: input.instruction,
          action,
          triggers,
          maxRunsPerDay,
          lanes,
          keeper,
          maxLanesAtOnce: input.limits?.maxLanesAtOnce ?? LIMITS.defaultLanesAtOnce,
          maxHelpers,
          state: 'active',
          pausedReason: null,
          pausedAt: null,
          pausedBy: null,
          chatId,
          nextRunAt: nextRunOf(triggers),
          hookId: secret ? newHookId() : null,
          webhookSecretSealed: secret ? this.sealer.seal(secret, id) : null,
          consecutiveFailures: 0,
        }),
      );
      await recordVersion(tx, { routine, kind: 'created', by: options.by ?? byActor(actor) });
      await options.inTransaction?.(tx, routine);
      return routine;
    });
    if (saved.chatId) this.searchIndex.chatChanged(saved.chatId);
    this.pluginsChanged(saved.triggers);
    return this.dtoWith({ routine: saved, ...(secret ? { webhookSecret: secret } : {}) }, actor, reach);
  }

  /**
   * Changes what a routine does: its owner's alone. Worked out from the routine as it was read; one
   * that changed since is read again, so nobody's change is lost or put down to someone else.
   * `resumes`: the same call turns it on again next, so all it wasn't asked about is refused here, with nothing saved.
   */
  async update(actor: Actor, routineId: string, input: UpdateRoutineDto, options: ChangingOne & { resumes?: boolean } = {}): Promise<RoutineDto> {
    for (let tries = 1; tries <= UPDATE_TRIES; tries += 1) {
      const view = await this.view(actor, routineId);
      await this.requireOwner(view, 'change what it does');
      const { patch, secret, settings } = await this.changesFor(actor, view, input);
      if (options.asked) {
        const resume = options.resumes ? await this.pausedByAnother(view.routine, actor) : [];
        refuseUnasked([...this.raisesIn(view, patch, settings), ...resume], options.asked);
      }
      const saved = await this.saveChanges(actor, view.routine, patch, options.by ?? byActor(actor));
      if (!saved) continue;
      if (saved.changed) options.saved?.();
      if (saved.newChat) this.searchIndex.chatChanged(saved.newChat);
      this.pluginsChanged(view.routine.triggers, saved.routine.triggers);
      return this.dtoWith({ routine: saved.routine, ...(secret ? { webhookSecret: secret } : {}) }, actor, view.reach);
    }
    throw conflict('This routine is being changed by someone else right now. Try again in a moment.');
  }

  /** What a request changes in a routine, checked against what it does now; with a webhook that is new, its secret. */
  private async changesFor(actor: Actor, view: RoutineView, input: UpdateRoutineDto): Promise<{ patch: Partial<Routine>; secret: string | null; settings: ResolvedAgentSettings }> {
    const current = view.routine;
    const workspaceId = current.workspaceId;
    const settings = await this.settings.resolved(workspaceId);
    const now = new Date();
    const patch: Partial<Routine> = {};
    if (input.name !== undefined) patch.name = input.name;
    if (input.description !== undefined) patch.description = input.description ?? '';
    let movedTo: FolderRef | null = null;
    if (input.folder) {
      const folder = await this.folderFor(workspaceId, input.folder.teamId, input.folder.projectId ?? null);
      if (!this.folders.canRead(view.reach, folder.teamId)) throw forbidden(`You can't open ${folder.path}, so the routine can't move there.`);
      patch.teamId = folder.teamId;
      patch.projectId = folder.projectId;
      movedTo = folder;
    }
    // Only its owner changes it (requireOwner above), so the role is the owner's.
    if (input.agent) patch.agent = await this.agentFor(workspaceId, input.agent, settings, current.agent, view.reach.role);
    if (input.mode !== undefined) patch.mode = this.modeFor(input.mode, settings);
    if (input.planFirst !== undefined) patch.planFirst = input.planFirst;
    // One limit alone keeps the other as it is now: when that changes meanwhile, `update` works all of this out again.
    if (input.budget !== undefined) patch.budget = this.budgetFor(input.budget, view.reach, settings, current.budget);
    if (input.instruction !== undefined) patch.instruction = input.instruction;
    if (input.action !== undefined) patch.action = this.actionFor(input.action, current.action);
    if (input.limits?.maxRunsPerDay !== undefined) patch.maxRunsPerDay = input.limits.maxRunsPerDay;
    if (input.limits?.maxLanesAtOnce !== undefined) patch.maxLanesAtOnce = input.limits.maxLanesAtOnce;
    if (input.limits?.maxHelpers !== undefined) patch.maxHelpers = await this.maxHelpersFor(workspaceId, input.limits.maxHelpers);
    if (input.lanes !== undefined) patch.lanes = this.lanesFor(input.lanes, current.lanes);
    let secret: string | null = null;
    if (input.triggers) {
      const triggers = this.triggersFor(input.triggers, current.triggers, now);
      patch.triggers = triggers;
      patch.nextRunAt = nextRunOf(triggers);
      if (hasWebhook(triggers) && !current.hookId) {
        secret = newWebhookSecret();
        patch.hookId = newHookId();
        patch.webhookSecretSealed = this.sealer.seal(secret, current.id);
      } else if (!hasWebhook(triggers)) {
        patch.hookId = null;
        patch.webhookSecretSealed = null;
      }
    }
    if (input.keeper !== undefined) patch.keeper = this.keeperFor(input.keeper, patch.triggers ?? current.triggers);
    // Lanes and a keeper hold with what it does now: its action, triggers, runs a day and folders (contracts/routines.md, "Lanes", "Keeper").
    if (input.lanes !== undefined || input.keeper !== undefined || input.action !== undefined || input.triggers || input.limits?.maxRunsPerDay !== undefined || input.folder) {
      const folder = movedTo ?? (await this.folderFor(workspaceId, current.teamId, current.projectId));
      await this.lanes.check({
        workspaceId,
        ownerReach: view.reach,
        folder,
        lanes: patch.lanes ?? current.lanes,
        keeper: patch.keeper !== undefined ? patch.keeper : current.keeper,
        action: patch.action ?? current.action,
        triggers: patch.triggers ?? current.triggers,
        maxRunsPerDay: patch.maxRunsPerDay ?? current.maxRunsPerDay,
        teams: await this.folders.teams(workspaceId),
      });
    }
    // Its plugin triggers' accounts must be ones its runs could use, in its folder with its action.
    if (input.triggers || input.folder || input.action !== undefined) {
      const folder = movedTo ?? (await this.folderFor(workspaceId, current.teamId, current.projectId));
      await this.plugins.checkTriggers(workspaceId, current.ownerId, folder, (patch.action ?? current.action).kind, patch.triggers ?? current.triggers);
    }
    // An agent changes a routine as its own mode lets it (routine-tools.service.ts).
    if (!actor.run && !actor.connection && goesFurther(current, { ...current, ...patch })) requireSignedIn(actor);
    return { patch, secret, settings };
  }

  // --- what an agent's change raises (contracts/routines.md, "A routine's own rules") -----------

  /**
   * What an agent's change would raise, and every field it changes, checked as `update` and `resume`
   * check it: a change that can't go ahead throws, so nobody is asked about it.
   */
  async raisesOf(actor: Actor, routineId: string, input: UpdateRoutineDto, resumes: boolean): Promise<{ raises: Raise[]; fields: VersionField[] }> {
    const view = await this.view(actor, routineId);
    const raises: Raise[] = [];
    let fields: VersionField[] = [];
    if (Object.keys(input).length) {
      await this.requireOwner(view, 'change what it does');
      const { patch, settings } = await this.changesFor(actor, view, input);
      raises.push(...this.raisesIn(view, patch, settings));
      fields = changeBetween(describeRoutine(view.routine), describeRoutine({ ...view.routine, ...patch }))?.fields ?? [];
    }
    if (resumes && view.routine.state !== 'active') {
      this.requireManage(view);
      raises.push(...(await this.pausedByAnother(view.routine, actor)));
    }
    return { raises, fields };
  }

  /**
   * What an agent's new routine would have more of than the ones of that name there are already, and
   * whether another person paused one: of the ones the caller sees, in `teamId` alone for a task's run.
   */
  async raisesOverNamesakes(actor: Actor, workspaceId: string, input: CreateRoutineDto, options: { defaultMode: RunMode; teamId: string | null }): Promise<{ raises: Raise[]; namesakes: number }> {
    const reach = await this.reachIn(actor, workspaceId);
    return this.overNamesakes(this.dataSource.manager, actor, workspaceId, input, { ...options, reach, settings: await this.settings.resolved(workspaceId) });
  }

  private async overNamesakes(
    manager: EntityManager,
    actor: Actor,
    workspaceId: string,
    input: CreateRoutineDto,
    { defaultMode, teamId, reach, settings }: { defaultMode: RunMode; teamId: string | null; reach: Reach; settings: ResolvedAgentSettings },
  ): Promise<{ raises: Raise[]; namesakes: number }> {
    const rows = await manager.find(Routine, { where: { workspaceId, ...(teamId ? { teamId } : {}) }, order: { createdAt: 'DESC' } });
    const namesakes = rows.filter((row) => readsTheSame(row.name, input.name) && this.folders.canRead(reach, row.teamId));
    if (!namesakes.length) return { raises: [], namesakes: 0 };
    const made = allowanceOf(
      {
        mode: input.mode ?? cappedMode(defaultMode, settings.maxRunMode),
        planFirst: input.planFirst === true,
        budget: { maxCostCents: input.budget?.maxCostCents ?? null, maxMinutes: input.budget?.maxMinutes ?? null },
        maxRunsPerDay: input.limits?.maxRunsPerDay ?? LIMITS.defaultRunsPerDay,
      },
      reach.role,
      settings,
    );
    const roles = await this.rolesOf(manager, workspaceId, namesakes.map((row) => row.ownerId));
    // Held against all of them at once: the card says everything it has more of, and who paused the newest that is paused.
    const raises = raisesBetween(leastOf(namesakes.map((row) => allowanceOf(row, roles.get(row.ownerId) ?? null, settings))), made);
    for (const row of namesakes) {
      const paused = await this.pausedByAnother(row, actor, manager);
      if (paused.length) return { raises: [...raises, ...paused], namesakes: namesakes.length };
    }
    return { raises, namesakes: namesakes.length };
  }

  private async rolesOf(manager: EntityManager, workspaceId: string, userIds: readonly string[]): Promise<Map<string, WorkspaceRole>> {
    const rows: Array<{ user_id: string; role: string }> = await manager.query(
      `SELECT "user_id", "role" FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = ANY($2::uuid[])`,
      [workspaceId, [...new Set(userIds)]],
    );
    return new Map(rows.map((row) => [row.user_id, primaryRole(row.role)]));
  }

  private raisesIn(view: RoutineView, patch: Partial<Routine>, settings: ResolvedAgentSettings): Raise[] {
    const allowance = (routine: Routine) => allowanceOf(routine, view.reach.role, settings);
    return raisesBetween(allowance(view.routine), allowance({ ...view.routine, ...patch }));
  }

  /** Turning a routine on again that another person paused counts as a raise. One Otterflo paused, or the caller themselves, doesn't. */
  private async pausedByAnother(routine: Routine, actor: Actor, manager: EntityManager = this.dataSource.manager): Promise<Raise[]> {
    if (routine.state !== 'paused' || routine.pausedBy === actor.userId) return [];
    // Otterflo's own pauses name nobody. A person's reason with nobody's name counts: their account is gone.
    if (!routine.pausedBy && routine.pausedReason && OWN_PAUSES.includes(routine.pausedReason)) return [];
    const user = routine.pausedBy ? await manager.findOneBy(User, { id: routine.pausedBy }) : null;
    return [{ kind: 'resume', pausedBy: user ? displayName(user) : 'Someone who left' }];
  }

  /**
   * Saves changes worked out from `from`, with their version, under the routine's lock. Null when it
   * does something else by now: they have to be worked out again.
   */
  private async saveChanges(actor: Actor, from: Routine, patch: Partial<Routine>, by: ChangedBy): Promise<{ routine: Routine; newChat: string | null; changed: boolean } | null> {
    return this.dataSource.transaction(async (tx) => {
      const fresh = await this.locked(tx, from.id);
      if (fresh.ownerId !== actor.userId) throw forbidden('This routine was taken over meanwhile, so only its new owner can change it.');
      const was = describeRoutine(fresh);
      if (!sameFields(was, describeRoutine(from))) return null;
      const action = patch.action ?? fresh.action;
      // A chat action needs a chat of its owner's.
      const newChat =
        action.kind === 'chat' && !(await this.ownChat(tx, fresh.chatId, fresh.ownerId))
          ? await this.newChat(tx, fresh.workspaceId, fresh.ownerId, patch.name ?? fresh.name, (patch.agent ?? fresh.agent).id)
          : null;
      await tx.update(Routine, { id: fresh.id }, { ...patch, ...(newChat ? { chatId: newChat } : {}), updatedAt: () => 'now()' } as never);
      const routine = await tx.findOneByOrFail(Routine, { id: fresh.id });
      const change = changeBetween(was, describeRoutine(routine));
      if (change) await recordVersion(tx, { routine, kind: 'changed', by, change });
      return { routine, newChat, changed: change !== null };
    });
  }

  async remove(actor: Actor, routineId: string): Promise<void> {
    const view = await this.view(actor, routineId);
    this.requireManage(view);
    // In its turn, as every change of it: one that is being saved is saved first, and the next finds it gone.
    await this.dataSource.transaction(async (tx) => {
      const routine = await this.lockedForManaging(tx, view, actor);
      await tx.delete(Routine, { id: routine.id });
    });
    this.pluginsChanged(view.routine.triggers);
  }

  async pause(actor: Actor, routineId: string, options: ChangingOne = {}): Promise<RoutineDto> {
    const view = await this.view(actor, routineId);
    this.requireManage(view);
    const paused = await this.dataSource.transaction(async (tx) => {
      const routine = await this.lockedForManaging(tx, view, actor);
      if (routine.state !== 'active') return false;
      await tx.update(Routine, { id: routine.id }, { state: 'paused', pausedReason: 'manual', pausedAt: () => 'now()', pausedBy: actor.userId, updatedAt: () => 'now()' } as never);
      await recordVersion(tx, { routine, kind: 'paused', reason: 'manual', by: options.by ?? byActor(actor) });
      return true;
    });
    if (paused) options.saved?.();
    this.pluginsChanged(view.routine.triggers);
    return this.get(actor, routineId);
  }

  /**
   * Makes it active again, counting failures from zero. Schedules carry on from the next slot
   * after now. Its owner, or an owner or admin: it keeps acting for its owner, so this doesn't
   * change what it does. One whose owner left comes back only through a take-over (409). One
   * paused for `lost_access` resumes; the access check runs again at its next firing.
   */
  async resume(actor: Actor, routineId: string, options: ChangingOne = {}): Promise<RoutineDto> {
    const view = await this.view(actor, routineId);
    this.requireManage(view);
    const resumed = await this.dataSource.transaction(async (tx) => {
      const routine = await this.lockedForManaging(tx, view, actor);
      if (routine.state === 'active') return false;
      if (options.asked) refuseUnasked(await this.pausedByAnother(routine, actor), options.asked);
      const ownerReach = await this.folders.reach(routine.workspaceId, routine.ownerId, tx);
      if (routine.pausedReason === 'owner_left' || !ownerReach.role) {
        throw conflict(
          `${await this.ownerName(routine)} is no longer a member of this workspace, so it can't act for them. Take it over to keep it running, or delete it.`,
          { details: { pausedReason: 'owner_left' } },
        );
      }
      const triggers = withNextSlots(routine.triggers, new Date());
      await endGivenUp(tx, routine.id);
      await tx.update(
        Routine,
        { id: routine.id },
        { state: 'active', pausedReason: null, pausedAt: null, pausedBy: null, consecutiveFailures: 0, triggers, nextRunAt: nextRunOf(triggers), updatedAt: () => 'now()' } as never,
      );
      await recordVersion(tx, { routine, kind: 'resumed', by: options.by ?? byActor(actor) });
      return true;
    });
    if (resumed) options.saved?.();
    this.pluginsChanged(view.routine.triggers);
    return this.get(actor, routineId);
  }

  /**
   * An owner or admin makes the routine theirs: it acts for them from now on, is paused until
   * they resume it, gets a chat of theirs and a new webhook secret.
   */
  async takeOver(actor: Actor, routineId: string): Promise<RoutineDto> {
    const view = await this.view(actor, routineId);
    const theirsAlready = () => invalid('This routine is already yours.');
    if (view.isOwner) throw theirsAlready();
    if (view.reach.role === 'member') throw forbidden('Only owners and admins can take over a routine.');
    const result = await this.dataSource.transaction(async (tx) => {
      const fresh = await this.locked(tx, view.routine.id);
      if (fresh.ownerId === actor.userId) throw theirsAlready();
      const previousOwner = fresh.ownerId;
      const secret = hasWebhook(fresh.triggers) ? newWebhookSecret() : null;
      const chatId = fresh.action.kind === 'chat' ? await this.newChat(tx, fresh.workspaceId, actor.userId, fresh.name, fresh.agent.id) : fresh.chatId;
      await tx.update(Routine, { id: fresh.id }, {
        ownerId: actor.userId,
        state: 'paused',
        pausedReason: 'taken_over',
        pausedAt: () => 'now()',
        pausedBy: actor.userId,
        consecutiveFailures: 0,
        chatId,
        ...(secret ? { hookId: newHookId(), webhookSecretSealed: this.sealer.seal(secret, fresh.id) } : {}),
        updatedAt: () => 'now()',
      } as never);
      await recordVersion(tx, { routine: fresh, kind: 'taken_over', by: byActor(actor) });
      const stillMember = (await this.folders.reach(fresh.workspaceId, previousOwner, tx)).role !== null;
      await this.notices.add(
        {
          workspaceId: fresh.workspaceId,
          routineId: fresh.id,
          reason: 'taken_over',
          message: `${displayName(actor)} took over this routine. It is paused until they resume it.`,
          recipients: [actor.userId, ...(stillMember ? [previousOwner] : [])],
        },
        tx,
      );
      return { routine: await tx.findOneByOrFail(Routine, { id: fresh.id }), chatId: chatId !== fresh.chatId ? chatId : null, secret };
    });
    if (result.chatId) this.searchIndex.chatChanged(result.chatId);
    this.pluginsChanged(result.routine.triggers);
    return this.dtoWith({ routine: result.routine, ...(result.secret ? { webhookSecret: result.secret } : {}) }, actor, view.reach);
  }

  async rotateSecret(actor: Actor, routineId: string): Promise<WebhookSecretDto> {
    const view = await this.view(actor, routineId);
    await this.requireOwner(view, 'rotate its webhook secret');
    const secret = newWebhookSecret();
    const hookId = await this.dataSource.transaction(async (tx) => {
      const routine = await this.locked(tx, view.routine.id);
      if (routine.ownerId !== actor.userId) throw forbidden('This routine was taken over meanwhile, so only its new owner can rotate its webhook secret.');
      if (!hasWebhook(routine.triggers) || !routine.hookId) throw invalid('This routine has no webhook trigger.');
      await tx.update(Routine, { id: routine.id }, { webhookSecretSealed: this.sealer.seal(secret, routine.id), updatedAt: () => 'now()' } as never);
      await recordVersion(tx, { routine, kind: 'changed', by: byActor(actor), change: SECRET_REPLACED });
      return routine.hookId;
    });
    return { hookId, url: this.hookUrl(hookId), secret };
  }

  // --- helpers ---------------------------------------------------------------------------------

  /** A routine with a plugin trigger came, changed, paused, resumed or went: the server's listening set follows. */
  private pluginsChanged(...lists: ReadonlyArray<readonly Trigger[]>): void {
    if (lists.some((triggers) => triggers.some((trigger) => trigger.kind === 'plugin'))) this.listening.changed();
  }

  private async folderFor(workspaceId: string, teamId: string, projectId: string | null, teams?: Map<string, TeamFolder>): Promise<FolderRef> {
    const folder = await this.folders.folder(workspaceId, teamId, projectId, teams);
    if (!folder) throw invalid(projectId ? 'That project is not in that team folder of this workspace.' : 'That team folder is not in this workspace.');
    return folder;
  }

  /**
   * The agent, checked: one this server can start, on in the workspace, not an assistant over
   * MCP. Saved with its model (the one given, the one it had, or the workspace's default now).
   * `role` is the routine's owner's, who saves it: only owners and admins may send its runs to a
   * runner. Each firing checks again, with the owner's role then (RunsService.prepare).
   */
  private async agentFor(
    workspaceId: string,
    input: RoutineAgentInputDto | undefined,
    settings: ResolvedAgentSettings,
    current: RoutineAgent | null,
    role: Reach['role'],
  ): Promise<RoutineAgent> {
    const id = input?.id ?? current?.id ?? settings.defaultAgent ?? BUILT_IN_AGENT_ID;
    // Runs on a remote runner need the agent there, not on this server (contracts/remote-runners.md).
    const where = input?.where !== undefined ? input.where : (current?.where ?? null);
    // Only tasks and chats a person starts themselves run on their Mac (contracts/remote-runners.md, "A person's Mac").
    if (macIdOf(where)) throw forbidden(ROUTINES_NEVER_ON_A_MAC);
    if (isMachineWhere(where)) throw forbidden(ROUTINES_NEVER_ON_A_PLAN);
    if (serverIdOf(where)) throw forbidden(ROUTINES_NEVER_ON_A_SERVER);
    // `auto`: each firing goes where the workspace sends runs Otterflo starts (`otterfloStarts`,
    // contracts/run-locations.md); it is checked now against that place. `cloud` is the deployment's runners.
    const auto = where === 'auto';
    const placedAt = auto ? (await this.runLocations.of(workspaceId)).otterfloStarts.where : where;
    const runnerId = runnerIdOf(placedAt);
    const runner = runnerId ? await this.runnerTargets.runner(workspaceId, runnerId, role ?? 'member', { chosenByWorkspace: auto }) : null;
    const agent = runner ? await this.runnerTargets.requireAgent(runner, id) : await this.availability.find(id);
    if (!agent) throw invalid(`There is no agent "${id}".`);
    if (agent.kind === 'mcp') throw invalid(`${agent.name} works over MCP, so Otterflo can't start it. Pick an agent that runs here.`);
    if (!agent.available || !agent.harness) throw invalid(`${agent.name} isn't available on this server yet.`);
    if (settings.disabledAgents.includes(agent.id)) throw invalid(turnedOffMessage(agent.name));
    // Auto is the built-in agent's (contracts/model-routing.md, "Auto"); the workspace's Auto default is too.
    if (input?.model && isAutoModel(input.model) && !agent.builtIn) throw invalid(autoOnlyMessage(agent.name));
    const model = input?.model
      ? { provider: input.model.provider, id: input.model.id }
      : current && current.id === agent.id
        ? current.model
        : settings.defaultAuto && agent.builtIn
          ? { ...AUTO_MODEL }
          : settings.defaultModel;
    // A routine on Auto checks its models at each firing, when its table is built.
    if (runner && !isAutoModel(model)) await this.runnerTargets.requireModel(runner, workspaceId, model, !!agent.personalSignIn);
    const kept = auto ? { where: 'auto' as const } : runner ? { where: `runner:${runner.id}` as const } : {};
    const effort = input?.effort !== undefined ? input.effort : current && current.id === agent.id ? (current.effort ?? null) : null;
    return { id: agent.id, name: agent.name, model: { provider: model.provider, id: model.id }, ...(effort ? { effort } : {}), ...kept };
  }

  private modeFor(mode: RunMode, settings: ResolvedAgentSettings): RunMode {
    if (modeRank(mode) > modeRank(settings.maxRunMode)) {
      throw forbidden(
        `This workspace lets runs go up to ${MODE_NAMES[settings.maxRunMode]}, so a routine can't run in ${MODE_NAMES[mode]}. ` +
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
    current: RoutineBudget,
  ): RoutineBudget {
    const budget: RoutineBudget = {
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

  private actionFor(input: RoutineActionInputDto | undefined, current: Action | null): Action {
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

  /**
   * `limits.maxHelpers` as sent: 0 to the workspace's cap for a routine's tree, `helpers.routines.maxPerLead`
   * (never above its `maxPerLead`). A cap lowered later caps the tree at its next start (limitsFor).
   */
  private async maxHelpersFor(workspaceId: string, value: number): Promise<number> {
    if (value === 0) return 0;
    const helpers = await this.settings.helpers(workspaceId);
    const cap = Math.min(helpers.routines.maxPerLead, helpers.maxPerLead);
    if (value > cap) {
      throw invalid(`This workspace lets a routine's runs start at most ${cap} subagent${cap === 1 ? '' : 's'}.`, { maxHelpers: cap });
    }
    return value;
  }

  /** The lanes as sent, tidied; who may open their folders is RoutineLanesService.check's. */
  private lanesFor(inputs: RoutineLaneInputDto[], existing: readonly Lane[]): Lane[] {
    try {
      return normalizeLanes(inputs, existing);
    } catch (error) {
      if (error instanceof LaneError) throw invalid(error.message);
      throw error;
    }
  }

  /** The keeper as sent (null: none); its deadline's time zone defaults to the first schedule's. */
  private keeperFor(input: RoutineKeeperInputDto | null | undefined, triggers: readonly Trigger[]): Keeper | null {
    if (!input) return null;
    try {
      return normalizeKeeper(input, defaultDeadlineZone(triggers));
    } catch (error) {
      if (error instanceof LaneError) throw invalid(error.message);
      throw error;
    }
  }

  /** A chat of the owner's for a `chat` action, named after the routine, with its agent. */
  async newChat(manager: EntityManager, workspaceId: string, ownerId: string, name: string, agentId: string): Promise<string> {
    const chat = await manager.save(manager.create(Chat, { workspaceId, createdBy: ownerId, title: name, agentId }));
    return chat.id;
  }

  /** Whether a chat is there, not deleted, and its owner's. */
  async ownChat(manager: EntityManager, chatId: string | null, ownerId: string): Promise<boolean> {
    if (!chatId) return false;
    return manager.existsBy(Chat, { id: chatId, createdBy: ownerId, deletedAt: IsNull() });
  }

  /** One routine as the caller sees it, with its month so far and, just made, its webhook secret. */
  private async dtoWith(saved: Saved, actor: Actor, reach: Reach): Promise<RoutineDto> {
    const { routine, webhookSecret } = saved;
    const [[dto], month] = await Promise.all([
      this.toDtos([routine], actor, reach),
      this.routineRuns.month({ actor, workspaceId: routine.workspaceId, role: reach.role ?? 'member' }, routine),
    ]);
    return { ...dto!, month, ...(webhookSecret ? { webhookSecret } : {}) };
  }

  /** The names of the routines these copies were combined into, for a caller who can see them. */
  private async combinedNames(rows: Routine[], reach: Reach): Promise<Map<string, string>> {
    const ids = [...new Set(rows.flatMap((row) => (row.combinedIntoId ? [row.combinedIntoId] : [])))];
    if (!ids.length) return new Map();
    const found = await this.routines.findBy({ id: In(ids) });
    return new Map(found.filter((row) => this.folders.canRead(reach, row.teamId)).map((row) => [row.id, row.name]));
  }

  /** Routines as the caller sees them, with names, folders, today's runs, the last firing and the last run, in a few queries. */
  private async toDtos(rows: Routine[], actor: Actor, reach: Reach): Promise<RoutineDto[]> {
    if (!rows.length) return [];
    const workspaceId = rows[0]!.workspaceId;
    const ids = rows.map((row) => row.id);
    const userIds = [...new Set(rows.flatMap((row) => [row.ownerId, ...(row.pausedBy ? [row.pausedBy] : []), ...keepersOf(row)]))];
    const combined = await this.combinedNames(rows, reach);
    const pluginIds = rows.flatMap((row) => row.triggers.flatMap((trigger) => (trigger.kind === 'plugin' ? [trigger.accountId] : [])));
    const pluginAccounts = pluginIds.length ? await this.plugins.accountsByIds(workspaceId, pluginIds) : new Map();
    const [teams, projects, users, today, last, lastRuns, changes, chats] = await Promise.all([
      this.folders.teams(workspaceId),
      this.folders.projects(workspaceId, rows.flatMap((row) => (row.projectId ? [row.projectId] : []))),
      this.users.findBy({ id: In(userIds) }),
      this.dataSource.query(
        `SELECT "routine_id", count(*)::int AS "count" FROM "runs"
         WHERE "routine_id" = ANY($1::uuid[]) AND "parent_run_id" IS NULL AND "created_at" >= (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
         GROUP BY 1`,
        [ids],
      ) as Promise<Array<{ routine_id: string; count: number }>>,
      this.dataSource.query(
        `SELECT f.* FROM unnest($1::uuid[]) r("id")
         CROSS JOIN LATERAL (
           SELECT "routine_id", "id", "trigger_kind", "status", "reason", "created_at", "run_id", "retry_until" FROM "routine_firings"
           WHERE "routine_id" = r."id" ORDER BY "created_at" DESC, "id" DESC LIMIT 1) f`,
        [ids],
      ) as Promise<Array<{ routine_id: string; id: string; trigger_kind: RoutineFiring['triggerKind']; status: RoutineFiring['status']; reason: RoutineFiring['reason']; created_at: Date; run_id: string | null; retry_until: Date | null }>>,
      this.routineRuns.lastRuns({ actor, workspaceId, role: reach.role ?? 'member' }, rows),
      // The newest change each caller may see: one made in a folder they can open (RoutineVersionsService).
      this.dataSource.query(
        `SELECT r."id", v."created_at" FROM unnest($1::uuid[]) r("id")
         CROSS JOIN LATERAL (
           SELECT "created_at" FROM "routine_versions"
           WHERE "routine_id" = r."id" AND ($2::uuid[] IS NULL OR "team_id" = ANY($2)) ORDER BY "version" DESC LIMIT 1) v`,
        [ids, this.folders.readable(reach)],
      ) as Promise<Array<{ id: string; created_at: Date }>>,
      readableChats((sql, params) => this.dataSource.query(sql, params), workspaceId, actor.userId, rows.flatMap((row) => (row.chatId ? [row.chatId] : []))),
    ]);
    const names = new Map(users.map((user) => [user.id, displayName(user)]));
    const runsToday = new Map(today.map((row) => [row.routine_id, row.count]));
    const lastFiring = new Map(last.map((row) => [row.routine_id, row]));
    const changedAt = new Map(changes.map((row) => [row.id, row.created_at]));
    const now = new Date();
    return rows.map((row) => {
      const team = teams.get(row.teamId);
      const known = row.projectId ? projects.get(row.projectId) : null;
      // In another team's folder now, its name and place are for those who open that one.
      const project = known?.rootId === team?.rootId ? known : null;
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
        agent: {
          id: row.agent.id,
          name: row.agent.name,
          model: { provider: row.agent.model.provider, id: row.agent.model.id },
          effort: row.agent.effort ?? null,
          where: row.agent.where ?? null,
        },
        mode: row.mode,
        planFirst: row.planFirst === true,
        budget: { maxCostCents: row.budget?.maxCostCents ?? null, maxMinutes: row.budget?.maxMinutes ?? null },
        instruction: row.instruction,
        action: row.action.kind === 'chat' ? { kind: 'chat', chatId: row.chatId && (isOwner || chats.has(row.chatId)) ? row.chatId : null } : { kind: 'task', title: row.action.title, description: row.action.description, status: row.action.status },
        triggers: row.triggers.map((trigger) => {
          switch (trigger.kind) {
            case 'schedule':
              return { id: trigger.id, kind: trigger.kind, cron: trigger.cron, timeZone: trigger.timeZone, nextAt: row.state === 'active' ? trigger.nextAt : null };
            case 'event':
              return { id: trigger.id, kind: trigger.kind, on: trigger.on, path: trigger.path, status: trigger.status };
            case 'webhook':
              return { id: trigger.id, kind: trigger.kind, hookId: row.hookId ?? '', url: row.hookId ? this.hookUrl(row.hookId) : '' };
            case 'github':
              return { id: trigger.id, kind: trigger.kind, on: trigger.on };
            case 'plugin': {
              const account = pluginAccounts.get(trigger.accountId);
              return {
                id: trigger.id,
                kind: trigger.kind,
                accountId: trigger.accountId,
                account: account ? { id: account.id, handle: account.handle, provider: account.provider, providerName: providerName(account.provider), status: account.status } : null,
                event: trigger.event,
                conditions: (trigger as PluginTrigger).conditions.map((condition) => ({ ...condition, values: [...condition.values] })),
              };
            }
          }
        }),
        limits: { maxLanesAtOnce: row.maxLanesAtOnce, maxRunsPerDay: row.maxRunsPerDay, maxHelpers: row.maxHelpers },
        ...lanesOf(row, teams, names),
        combinedInto: row.combinedIntoId ? { id: row.combinedIntoId, name: combined.get(row.combinedIntoId) ?? null } : null,
        state: row.state,
        pausedReason: row.pausedReason,
        pausedAt: row.pausedAt,
        pausedBy: row.pausedBy ? { userId: row.pausedBy, name: names.get(row.pausedBy) ?? 'Former member' } : null,
        runsToday: runsToday.get(row.id) ?? 0,
        nextRunAt: row.state === 'active' ? row.nextRunAt : null,
        lastFiring: latest
          ? {
              id: latest.id,
              kind: latest.trigger_kind,
              status: latest.status,
              reason: latest.reason,
              retryUntil: waitsUntil({ status: latest.status, triggerKind: latest.trigger_kind, retryUntil: latest.retry_until, createdAt: latest.created_at }, row, now),
              at: latest.created_at,
              runId: latest.run_id,
            }
          : null,
        lastRun: lastRuns.get(row.id) ?? null,
        // Only where one is asked for (dtoWith).
        month: null,
        canEdit: isOwner,
        canManage: isOwner || (reach.role !== null && reach.role !== 'member'),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        changedAt: changedAt.get(row.id) ?? null,
      };
    });
  }
}

/** The people a routine's lanes and keeper name. */
function keepersOf(row: Routine): string[] {
  const keeper = row.keeper ? [row.keeper.userId, ...(row.keeper.backupUserId ? [row.keeper.backupUserId] : [])] : [];
  return [...keeper, ...row.lanes.flatMap((lane) => (lane.keeperId ? [lane.keeperId] : []))];
}

/** What a routine may use: with no budget of its own, what its runs get, the workspace's default within its owner's role's cap (RunsService.prepare). */
function allowanceOf(routine: Pick<Routine, 'mode' | 'planFirst' | 'budget' | 'maxRunsPerDay'>, role: Reach['role'], settings: ResolvedAgentSettings): Allowance {
  return {
    mode: routine.mode,
    planFirst: routine.planFirst === true,
    maxCostCents: routine.budget?.maxCostCents ?? Math.min(settings.defaultBudget.maxCostCents, settings.runBudgetCaps[role ?? 'member']),
    maxMinutes: routine.budget?.maxMinutes ?? settings.defaultBudget.maxMinutes,
    maxRunsPerDay: routine.maxRunsPerDay,
  };
}

/** An agent's change is refused when it would raise what its person wasn't asked about: the routine changed since, or while their card waited. */
function refuseUnasked(raises: readonly Raise[], asked: ReadonlySet<RaiseKind>, words = unaskedRaise): void {
  const unasked = raises.filter((raise) => !asked.has(raise.kind));
  if (unasked.length) throw conflict(words(unasked));
}

/** A routine's lanes and keeper as clients see them (contracts/routines.md, "Lanes", "Keeper"). */
function lanesOf(row: Routine, teams: Map<string, TeamFolder>, names: Map<string, string>): Pick<RoutineDto, 'lanes' | 'keeper'> {
  const person = (userId: string) => ({ userId, name: names.get(userId) ?? 'Former member' });
  return {
    lanes: row.lanes.map((lane) => {
      const team = teams.get(lane.teamId);
      return {
        id: lane.id,
        name: lane.name,
        folder: team ? { teamId: lane.teamId, projectId: null, name: team.name, path: `/${team.name}` } : null,
        keeper: lane.keeperId ? person(lane.keeperId) : null,
        inputs: lane.inputs.map((input) => ({ name: input.name, value: input.value })),
      };
    }),
    keeper: row.keeper
      ? {
          ...person(row.keeper.userId),
          backup: row.keeper.backupUserId ? person(row.keeper.backupUserId) : null,
          deadline: row.keeper.deadline ? { time: row.keeper.deadline.time, day: row.keeper.deadline.day, timeZone: row.keeper.deadline.timeZone } : null,
        }
      : null,
  };
}

/**
 * A plugin firing as one reader sees it (contracts/routines.md, "Plugin"): what Otterflo read of
 * each event (sender, subject, text) and why it matched go to the owner only; everyone
 * else sees which account and which kind of event, with `hidden` when something was held back.
 */
export function pluginFor(plugin: FiringPlugin, isOwner: boolean): Record<string, unknown> {
  return {
    events: plugin.events.map(({ key: _key, item, matched, ...event }) => ({
      ...event,
      item: isOwner ? item : null,
      matched: isOwner ? matched : null,
      hidden: !isOwner && (!!item || !!matched),
    })),
    total: plugin.total,
    problem: plugin.problem,
  };
}
