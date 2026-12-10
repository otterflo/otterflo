import { setTimeout as sleep } from 'node:timers/promises';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, type EntityManager, In, type Repository } from 'typeorm';
import { AgentAvailabilityService } from '../../agent-settings/services/agent-availability.service.js';
import { AgentSettingsService } from '../../agent-settings/services/agent-settings.service.js';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { AppError, conflict, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { locationFromSandbox } from '../../run-locations/services/run-locations.service.js';
import { Run } from '../../runs/entities/run.entity.js';
import { DEFAULT_RUN_MODE, type PersonRef, type RunBudget, type RunMode, type RunModel, type RunTree, isGoingStatus, RUN_MODES, whereOf } from '../../runs/lib/run-types.js';
import { modeRank } from '../../runs/lib/run-modes.js';
import { RunCascades, type StopKind } from '../../runs/services/run-cascades.js';
import { RunChangesService } from '../../runs/services/run-changes.service.js';
import { RunEventListeners } from '../../runs/services/run-event-listeners.js';
import { RunFields } from '../../runs/services/run-fields.js';
import type { RunEndedEvent } from '../../runs/services/run-hooks.js';
import { RunStreamsService } from '../../runs/services/run-streams.service.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { dollars, monthOf } from '../../spend/lib/budget-math.js';
import { LedgerService, type RunCharge } from '../../spend/services/ledger.service.js';
import { TaskRunsService } from '../../runs/services/task-runs.service.js';
import type { StoredRunEvent } from '../../runs/lib/run-events.js';
import { StoragePublicClient } from '../../storage/services/storage-public.client.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import { parseTaskId } from '../../tasks/lib/task-file.js';
import { ProjectsService } from '../../tasks/services/projects.service.js';
import { TaskAccessService } from '../../tasks/services/task-access.service.js';
import { TasksService } from '../../tasks/services/tasks.service.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { SUSPENSION_STOPPER } from '../../workspaces/lib/suspensions.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { RunDto } from '../../runs/dto/runs.dto.js';
import { SwarmHelper } from '../entities/swarm-helper.entity.js';
import { SwarmMessage } from '../entities/swarm-message.entity.js';
import { Swarm } from '../entities/swarm.entity.js';
import { CallSlots } from '../lib/call-slots.js';
import { buildEstimate, estimateWords, startQuestion } from '../lib/estimate.js';
import type { HelperCaller } from '../lib/helper-caller.js';
import { helperError, isHelperToolError } from '../lib/helper-errors.js';
import { cut, helperInstruction, retryInstruction, startNote } from '../lib/helper-instruction.js';
import { canLead, typesOnly } from '../lib/leading.js';
import { limitsFor } from '../lib/limits.js';
import { type HelperPlan, type PlanSpot } from '../lib/plans.js';
import { checkScope, firstOverlap, heldBy } from '../lib/scope.js';
import { isRunOfHelper, MOVE_GRACE_MS, MOVE_STOPPER, moveOfHelper } from '../lib/moves.js';
import { type CallFloor, planSlices, spentOfRun } from '../lib/slices.js';
import { HELPER_ENDED, HELPER_STARTED, HELPER_UPDATED, RUN_FOLLOW_UP } from '../lib/swarm-events.js';
import {
  type Combine,
  DEFAULT_HELPER_WHERE,
  GOING_FILTER,
  GOING_HELPER_STATES,
  HELPER_STATES,
  HELPER_WHERE_PATTERN,
  type HelperPlace,
  type HelperResult,
  type HelperScope,
  type HelperSlice,
  type HelperState,
  type HelperStoppedBy,
  type HelperView,
  type HelpersList,
  type HelpersPlan,
  type HiddenHelper,
  isEndedHelper,
  isGoingHelper,
  isRetry,
  type LeadKind,
  type LeadRef,
  MAX_HELPERS_PER_CALL,
  MAX_INSTRUCTIONS_CHARS,
  MAX_MESSAGE_CHARS,
  MAX_TITLE_CHARS,
  type MessageHelperAnswer,
  type MessageHelperInput,
  type NewHelperInput,
  RESULT_TEXT_CHARS,
  type ReviewAllAnswer,
  type RunHelperField,
  type StartHelpersAnswer,
  type StartHelpersInput,
  type StopHelperInput,
  type SwarmLimits,
  type SwarmSummary,
  type WaitForHelpersAnswer,
  type WaitForHelpersInput,
} from '../lib/swarm-types.js';
import { PlanHelpersService, type PlannedOnPlan } from './plan-helpers.service.js';
import { SwarmEstimateService } from './swarm-estimate.service.js';
import { HelperRepoResults, RoutineHelperLimits } from './swarm-seams.js';
import { SwarmTurnsService } from './swarm-turns.service.js';
import { ReportPostsService } from './report-posts.service.js';
import { type SwarmPool, SwarmViewsService } from './swarm-views.service.js';

export type { SwarmPool } from './swarm-views.service.js';

/** Starts in one tree take turns on a Postgres advisory lock ("ofsw"), never across the leader's lock. */
const SWARM_LOCK = 0x6f66_7377;
/** How long a move waits for a helper's old run's spend to settle before it reserves the new run's slice. */
const MOVE_SETTLE_WAIT_MS = 15_000;

/**
 * A call waits this long at most for its tree's lock, then answers `busy` (contracts/agent-swarms.md,
 * "Errors"): it holds a database connection while it waits, so it never waits long.
 */
const TREE_LOCK_WAIT = '5s';
/** Calls that take a tree's lock (`start_helpers`, a follow-up `message_helper`) one caller may have at work at once, here. */
const TREE_CALLS_PER_CALLER = 2;
/**
 * Such calls at work at once in this API instance, from every caller: each holds a connection for its
 * lock while its work takes others, so the rest of the pool stays for every other request.
 */
const TREE_CALLS_AT_ONCE = 3;

/** A local agent's pool, when its new swarm gives none: 4 × the workspace's default minutes. */
const LOCAL_POOL_MINUTES_TIMES = 4;

/** The lead of a call: a run, or a local agent acting for its person. */
interface Lead {
  workspaceId: string;
  /** Acts for the lead's person, as "<lead agent> for <person>". */
  actor: Actor;
  personId: string;
  personName: string;
  agent: { id: string; name: string };
  run: Run | null;
  kind: LeadKind;
  connectionId: string | null;
  keyId: string | null;
  /** The highest mode its helpers may have. */
  mode: RunMode;
  /** The top of its tree: the root lead run, or null for a local agent. */
  rootRunId: string | null;
  /** A lock key for its tree. */
  treeKey: string;
  routine: { routineId: string; firingId: string } | null;
}

/** One helper of a call, checked, before anything is made. */
interface CheckedHelper {
  retry: SwarmHelper | null;
  title: string;
  /** A new helper's task description; a retry's extra lines. */
  instructions: string | null;
  team: { id: string; name: string };
  projectId: string | null;
  folder: string;
  scope: HelperScope;
  agent: { id: string; name: string };
  model: RunModel | null;
  mode: RunMode;
  where: string;
  combine: Combine;
  slice: HelperSlice;
  place: HelperPlace;
  /** On its person's own plan, at its lead's Mac or cloud machine (PlanHelpersService); null on keys. */
  plan: PlannedOnPlan | null;
}

interface CheckedStart {
  lead: Lead;
  swarm: Swarm | null;
  limits: SwarmLimits;
  items: CheckedHelper[];
  pool: RunBudget;
}

/**
 * The supervisor (contracts/agent-swarms.md): starts helpers through TaskRunsService, keeps their
 * swarm, answers the helper tools and the REST routes, and stops trees. It lives in the API's
 * database, never in a sandbox: these rows, the runs table, the run-ended listeners and the sweep
 * are the whole supervisor.
 *
 * Every tool method throws an AppError whose code is one of the contract's ("Errors",
 * lib/helper-errors.ts), or a start check's (`budget_spent`, `included_spent`, `sandbox_time_spent`,
 * `model_unpriced`), with a plain message the agent can act on.
 */
@Injectable()
export class SwarmsService implements OnModuleInit {
  private readonly logger = new Logger(SwarmsService.name);
  /** Calls that take a tree's lock at work, per caller and in all (`withTreeLock`). */
  private readonly callerSlots = new CallSlots(TREE_CALLS_PER_CALLER);
  private readonly treeSlots = new CallSlots(TREE_CALLS_AT_ONCE);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(Swarm) private readonly swarms: Repository<Swarm>,
    @InjectRepository(SwarmHelper) private readonly helpers: Repository<SwarmHelper>,
    @InjectRepository(SwarmMessage) private readonly messages: Repository<SwarmMessage>,
    @InjectRepository(Run) private readonly runRows: Repository<Run>,
    private readonly runs: RunsService,
    private readonly taskRuns: TaskRunsService,
    private readonly tasks: TasksService,
    private readonly taskAccess: TaskAccessService,
    private readonly projects: ProjectsService,
    private readonly settings: AgentSettingsService,
    private readonly availability: AgentAvailabilityService,
    private readonly streams: RunStreamsService,
    private readonly access: WorkspaceAccessService,
    private readonly storageAccess: StorageAccessService,
    private readonly storage: StoragePublicClient,
    private readonly views: SwarmViewsService,
    private readonly turns: SwarmTurnsService,
    private readonly estimates: SwarmEstimateService,
    private readonly cascades: RunCascades,
    private readonly fields: RunFields,
    private readonly listeners: RunEventListeners,
    private readonly routineLimits: RoutineHelperLimits,
    private readonly repoResults: HelperRepoResults,
    private readonly plans: PlanHelpersService,
    // A lead run's pool is on its ledger row: slices are reserved and given back there (contracts/spend.md, "Runs that start runs").
    private readonly ledger: LedgerService,
    // A chat lead's agents report in its chat, one post per run (contracts/agent-swarms.md, "A lead that stays").
    private readonly reports: ReportPostsService,
    // Review all reads what each run changed, counted once it ended.
    private readonly changes: RunChangesService,
  ) {}

  onModuleInit(): void {
    this.runs.onRunEnded((event) => this.ended(event));
    this.cascades.set((run, by, kind) => this.stopTree(run, by, kind));
    this.fields.set((runs) => this.runFields(runs));
    this.listeners.add(['run.started', 'approval.requested', 'approval.resolved', 'run.stopped'], (event) => this.helperChanged(event));
  }

  // --- tools ---------------------------------------------------------------------------------------

  /** Whether a caller gets the helper tools (contracts/agent-swarms.md, "Who gets them"). */
  async toolsOn(caller: HelperCaller): Promise<boolean> {
    const workspaceId = caller.kind === 'run' ? caller.run.workspaceId : caller.actor.activeWorkspaceId;
    if (!workspaceId) return false;
    const settings = await this.settings.helpers(workspaceId);
    if (caller.kind === 'local') return settings.enabled && !typesOnly(caller.agent);
    const run = (await this.runRows.findOneBy({ id: caller.run.id })) ?? caller.run;
    const routineMax = run.routineId ? await this.routineLimits.maxHelpers(run.routineId) : null;
    return canLead(run, settings, routineMax) === null;
  }

  /** What a `start_helpers` call would start, checked in full, saving nothing: the start card's picture. */
  async plan(caller: HelperCaller, input: StartHelpersInput): Promise<HelpersPlan> {
    const checked = await this.check(caller, input);
    const estimate = await this.estimates.estimate(checked.lead.workspaceId, checked.items.map((item) => ({ slice: item.slice, place: item.place })));
    const workspaceName = await this.workspaceName(checked.lead);
    // Helpers on the person's own plan: the card warns of the sessions drawing on it (contracts/agent-swarms.md, "Plans").
    estimate.plan = this.plans.estimatePlan(checked.items.map((item) => item.plan));
    return {
      helpers: checked.items.map((item) => ({
        title: item.title,
        retry: item.retry?.taskId ?? null,
        agent: item.agent,
        model: item.model,
        mode: item.mode,
        team: item.team.name,
        scope: item.scope,
        slice: item.slice,
        where: item.place,
        combine: item.combine,
      })),
      estimate,
      words: `${startQuestion(estimate, checked.pool, checked.lead.run ? 'run' : 'pool')} ${estimateWords(estimate, workspaceName)}.`,
    };
  }

  /**
   * `start_helpers`: all or nothing. Every helper is checked (limits, slices, scopes, agents, places,
   * monthly budgets) before any task is made; then the tasks are made and their runs started, each
   * as `POST /v1/tasks/:taskId/runs` does, up to the tree's `maxAtOnce`. The rest wait, pending.
   */
  async start(caller: HelperCaller, input: StartHelpersInput): Promise<StartHelpersAnswer> {
    const lead = await this.leadOf(caller);
    return this.withTreeLock(caller, lead.treeKey, async () => {
      const checked = await this.check(caller, input, lead);
      // Helpers on the person's own plan start only from a card the person answered (contracts/agent-swarms.md, "Plans", 6).
      const answeredBy = checked.items.some((item) => item.plan) ? this.plans.answeredBy(lead, caller) : null;
      const estimate = await this.estimates.estimate(lead.workspaceId, checked.items.map((item) => ({ slice: item.slice, place: item.place })));
      estimate.plan = this.plans.estimatePlan(checked.items.map((item) => item.plan));
      // The call's slices come out of the lead's pool before anything is made (a plan helper's slice holds no money).
      await this.reserve(lead, checked.items.map((item) => item.slice));
      const rows: SwarmHelper[] = [];
      let swarm: Swarm;
      try {
        swarm = checked.swarm ?? (await this.newSwarm(lead, checked.limits, checked.pool));
        if (checked.swarm) await this.swarms.update({ id: swarm.id }, { limits: checked.limits });
        let position = (await this.helpers.maximum('position', { swarmId: swarm.id })) ?? 0;
        for (const item of checked.items) {
          const plan: HelperPlan | null = item.plan && answeredBy ? { ...item.plan.plan, answeredBy } : null;
          rows.push(item.retry ? await this.prepareRetry(item.retry, { instructions: item.instructions, slice: item.slice, plan }) : await this.newHelper(lead, swarm, item, ++position, plan));
        }
      } catch (error) {
        // Those not made give their slices back; those made keep theirs, waiting for a place.
        await this.unreserve(lead.run?.id ?? null, checked.items.slice(rows.length).map((item) => item.slice));
        throw error;
      }
      for (const [index, row] of rows.entries()) {
        const type = checked.items[index]!.retry ? HELPER_UPDATED : HELPER_STARTED;
        await this.leadEvent(swarm, type, { helper: (await this.views.views([row]))[0] });
      }
      await this.startPending(swarm.id);
      const fresh = await this.helpers.find({ where: { id: In(rows.map((row) => row.id)) } });
      const ordered = rows.map((row) => fresh.find((found) => found.id === row.id)!);
      const all = await this.views.rowsOf(swarm.id);
      const started = await this.views.views(ordered);
      return {
        swarm: await this.views.summary(swarm, all),
        started,
        estimate,
        note: startNote({
          started: started.filter((helper) => helper.state !== 'pending').map((helper) => helper.helper),
          pending: started.filter((helper) => helper.state === 'pending').map((helper) => helper.helper),
          local: !lead.run,
        }),
      };
    });
  }

  /** `list_helpers`: the caller's swarm and its helpers, in the order they were started. */
  async list(caller: HelperCaller, query: { state?: HelperState[]; swarm?: string }): Promise<{ swarm: SwarmSummary | null; helpers: HelperView[] }> {
    const swarm = await this.swarmOf(caller, query.swarm, { required: false });
    if (!swarm) return { swarm: null, helpers: [] };
    const rows = await this.views.rowsOf(swarm.id);
    const views = await this.views.views(rows);
    const wanted = query.state?.length ? new Set(query.state) : null;
    return { swarm: await this.views.summary(swarm, rows), helpers: wanted ? views.filter((view) => wanted.has(view.state)) : views };
  }

  /** `get_helper`: one helper, with its last 10 steps' titles and times. */
  async get(caller: HelperCaller, helper: string): Promise<HelperView & { recent: Array<{ title: string; at: string }> }> {
    const { row } = await this.helperOfCaller(caller, helper);
    const [view] = await this.views.views([row]);
    return { ...view!, recent: await this.views.recentSteps(row.runId) };
  }

  /** `get_helper_result`: what it brought back, once it ended. Reading it counts as using what it used ("Results flow back"). */
  async result(caller: HelperCaller, helper: string): Promise<HelperResult> {
    let { row } = await this.helperOfCaller(caller, helper);
    // Its run ended a moment ago and its hook hasn't kept the result yet (wait_for_helpers already says it ended): keep it now, as the hook would.
    if (!isEndedHelper(row.state) && row.runId && isEndedHelper((await this.views.states([row])).get(row.id) ?? row.state)) {
      await this.helperEnded(row, row.runId).catch((error: unknown) => this.logger.warn(`Helper ${row.taskId}'s result wasn't kept on read: ${String(error)}`));
      row = await this.helpers.findOneByOrFail({ id: row.id });
    }
    if (!isEndedHelper(row.state) || !row.result) throw conflict(`${row.taskId} is still working. Use wait_for_helpers.`);
    if (!row.resultReadAt) await this.helpers.update({ id: row.id }, { resultReadAt: new Date() });
    return row.result;
  }

  /**
   * `wait_for_helpers`: done when its condition holds already; otherwise a run is told to end its turn
   * (`yield`, and the runner hears it), and a local agent is told it is still waiting.
   */
  async wait(caller: HelperCaller, input: WaitForHelpersInput): Promise<WaitForHelpersAnswer> {
    const swarm = await this.swarmOf(caller, input.swarm, { required: true });
    const rows = await this.views.rowsOf(swarm!.id);
    const states = await this.views.states(rows);
    const stateOf = (row: SwarmHelper) => states.get(row.id) ?? row.state;
    const wanted = input.helpers?.length ? new Set(input.helpers.map((id) => id.trim().toUpperCase())) : null;
    if (wanted) {
      const unknown = [...wanted].filter((id) => !rows.some((row) => row.taskId.toUpperCase() === id));
      if (unknown.length) throw helperError('not_found', `${unknown.join(', ')} ${unknown.length === 1 ? "isn't a helper" : "aren't helpers"} of this swarm.`);
    }
    const considered = wanted ? rows.filter((row) => wanted.has(row.taskId.toUpperCase())) : rows.filter((row) => isGoingHelper(stateOf(row)));
    const until = input.until ?? 'all';
    const going = considered.filter((row) => isGoingHelper(stateOf(row)));
    const ended = considered.filter((row) => !isGoingHelper(stateOf(row)));
    const done =
      !going.length ||
      (until === 'any' && ended.length > 0) ||
      (until === 'all' && ended.some((row) => stateOf(row) === 'failed' || stateOf(row) === 'stopped'));
    const [goingViews, endedViews] = await Promise.all([this.views.views(rows.filter((row) => isGoingHelper(stateOf(row)))), this.views.views(ended)]);
    if (done) return { status: 'done', ended: endedViews, going: goingViews };
    if (caller.kind === 'run') {
      await this.swarms.update({ id: swarm!.id }, { wakeUntil: until, wakeHelpers: considered.map((row) => row.taskId) });
      await this.streams.yieldTurn(caller.run.id);
      return {
        status: 'yield',
        going: goingViews,
        message: 'End your turn now. Otterflo wakes you with their results when they finish; you hold nothing while you wait.',
      };
    }
    const progress = `${ended.length} of ${considered.length} helpers finished`;
    return { status: 'waiting', going: goingViews, ended: endedViews, message: `${progress}. Call wait_for_helpers again to keep waiting.` };
  }

  /** `message_helper`: queued for the end of its turn, an interrupt, or a follow-up run on a helper that ended. */
  async message(caller: HelperCaller, input: MessageHelperInput): Promise<MessageHelperAnswer> {
    const text = typeof input.text === 'string' ? input.text.trim() : '';
    if (!text || text.length > MAX_MESSAGE_CHARS) throw invalid(`text must be 1 to ${MAX_MESSAGE_CHARS} characters.`);
    const mode = input.mode ?? 'queue';
    if (mode !== 'queue' && mode !== 'interrupt') throw invalid('mode must be queue or interrupt.');
    const lead = await this.leadOf(caller);
    const { swarm, row } = await this.helperOfCaller(caller, input.helper);
    const from = { runId: lead.run?.id ?? null, agent: lead.agent };
    if (!isEndedHelper(row.state)) {
      if (!row.runId) {
        // Waiting for a place: the message goes with its first run.
        const extra = [row.nextInstruction, `${lead.agent.name} (lead) says:\n\n${text}`].filter(Boolean).join('\n\n');
        await this.helpers.update({ id: row.id }, { nextInstruction: extra });
        return { delivered: 'queued', helper: row.taskId };
      }
      await this.messages.save(this.messages.create({ helperId: row.id, swarmId: swarm.id, text, mode, from }));
      if (mode === 'interrupt') await this.streams.steer(row.runId);
      return { delivered: mode === 'interrupt' ? 'interrupting' : 'queued', helper: row.taskId };
    }
    // A helper that ended: a follow-up run on its task, in its session, counted as a retry.
    await this.withTreeLock(caller, lead.treeKey, async () => {
      const settings = await this.settings.helpers(lead.workspaceId);
      const limits = limitsFor(settings, { routine: !!lead.routine, routineMaxHelpers: lead.routine ? await this.routineLimits.maxHelpers(lead.routine.routineId) : null });
      await this.checkRetry(row, limits);
      if ((await this.treeRuns(lead, swarm)) + 1 > limits.maxPerLead) throw this.limitTotal(limits);
      // On its person's plan again only as start_helpers' checks say now, from a card the person answered.
      const planned = await this.planFor(lead, row.where === 'lead' ? await this.plans.candidate(lead, row.where) : null, row.agent);
      const plan: HelperPlan | null = planned ? { ...planned.plan, answeredBy: this.plans.answeredBy(lead, caller) } : null;
      // Its new run takes a default share of what the pool has left.
      const pool = await this.views.pool(swarm, await this.views.rowsOf(swarm.id));
      // Its slice holds a model call of its model and fits what the budgets and included AI that charge it have left (contracts/spend.md, "Sizing holds").
      const last = plan ? null : await this.lastRunCharge(lead.workspaceId, row);
      const room = last ? await this.ledger.helpersRoom(lead.workspaceId, lead.run?.id ?? null, [last.charge]) : null;
      const sliced = planSlices(pool, [undefined], { money: !plan, who: lead.run ? 'run' : 'pool', calls: [last?.call ?? null], room });
      if ('problem' in sliced) throw helperError('helper_budget', sliced.problem.message, { left: sliced.problem.left });
      await this.reserve(lead, [sliced.slices[0]!]);
      try {
        await this.prepareRetry(row, { instructions: `${lead.agent.name} (lead) says:\n\n${text}`, slice: sliced.slices[0]!, plan });
      } catch (error) {
        await this.unreserve(lead.run?.id ?? null, [sliced.slices[0]!]);
        throw error;
      }
      await this.startPending(swarm.id);
    });
    const started = await this.helpers.findOneBy({ id: row.id });
    if (started?.runId) await this.streams.appendEvent(started.runId, RUN_FOLLOW_UP, { from, text, mode });
    return { delivered: 'new_run', helper: row.taskId };
  }

  /** `stop_helper`: stops one of the caller's helpers as a person's stop does; a pending one never starts. */
  async stopHelper(caller: HelperCaller, input: StopHelperInput): Promise<{ stopped: true; helper: string }> {
    const lead = await this.leadOf(caller);
    const { row } = await this.helperOfCaller(caller, input.helper);
    // Its run may have ended before its hook ran: its state now says so.
    if (isEndedHelper((await this.views.states([row])).get(row.id) ?? row.state)) throw helperError('ended', `${row.taskId} already ended.`);
    await this.stopHelperRun(row, { kind: 'lead', name: lead.agent.name }, { userId: lead.personId, name: `${lead.agent.name} for ${lead.personName}` });
    return { stopped: true, helper: row.taskId };
  }

  /**
   * A run that asks its person with a decision card waits for the answer as a lead waits for its
   * agents (contracts/agent-swarms.md, "Asking the person"): parked at its turn's end, woken with the
   * answer. Its swarm (none of its own yet: no helpers) carries that wait. Returns the swarm's id.
   */
  async ensureSwarm(caller: HelperCaller): Promise<string> {
    const lead = await this.leadOf(caller);
    if (!lead.run) throw invalid('Only a run waits for its person.');
    const found = await this.swarms.findOneBy({ leadRunId: lead.run.id });
    if (found) return found.id;
    const settings = await this.settings.helpers(lead.workspaceId);
    const limits = limitsFor(settings, { routine: !!lead.routine, routineMaxHelpers: lead.routine ? await this.routineLimits.maxHelpers(lead.routine.routineId) : null });
    return (await this.newSwarm(lead, limits, lead.run.budget)).id;
  }

  // --- scopes --------------------------------------------------------------------------------------

  /**
   * A helper run's scope, for its writes through the MCP tools; null for a run that isn't a helper's.
   * Found by the run's own swarm and task, so a run a move (or a start) made before its helper's row
   * names it is held to it too, and kept after the helper ended: a helper's run never writes unscoped.
   */
  async scopeOf(run: Pick<Run, 'id' | 'swarmId' | 'taskId'>): Promise<HelperScope | null> {
    return (await this.helperRowOfRun(run))?.scope ?? null;
  }

  /** The helper a run belongs to (lib/moves.ts, `isRunOfHelper`); null for a run that isn't a helper's. */
  async helperRowOfRun(run: Pick<Run, 'id' | 'swarmId' | 'taskId'>): Promise<SwarmHelper | null> {
    if (!run.swarmId || !isUuid(run.swarmId) || !isUuid(run.id)) return null;
    const byRun = await this.helpers.findOneBy({ runId: run.id });
    if (byRun) return byRun;
    return run.taskId ? this.helpers.findOne({ where: { swarmId: run.swarmId, taskId: run.taskId } }) : null;
  }

  // --- moves (contracts/agent-swarms.md, "Where helpers run": a moved helper stays in its tree) -----

  /**
   * What a helper's run carries to its next place: its place in the tree and what its slice has left;
   * or why it can't move (then it stops instead). Null for a run that isn't a helper's.
   */
  async moveOf(run: Run, now = new Date()): Promise<{ tree: RunTree; budget: RunBudget } | { cannot: string } | null> {
    if (!run.swarmId) return null;
    const row = await this.helperRowOfRun(run);
    if (!row || isEndedHelper(row.state) || row.runId !== run.id) return { cannot: 'it ended for the run that started it' };
    const carried = moveOfHelper(row, run, now);
    if ('cannot' in carried) return carried;
    return { tree: { parentRunId: run.parentRunId, rootRunId: run.rootRunId, depth: run.depth, swarmId: run.swarmId }, budget: carried.budget };
  }

  /**
   * A helper's run moved: the helper's newest run is the new one, its old run's spend is kept, and
   * its slice is what it left, so its lead's pool doesn't change. False when the helper ended
   * meanwhile (its lead stopped it): then the new run must stop.
   */
  async helperMoved(oldRunId: string, newRunId: string): Promise<boolean> {
    const old = await this.runRows.findOneBy({ id: oldRunId });
    const row = old ? await this.helperRowOfRun(old) : null;
    if (!old || !row) return false;
    const moved = await this.dataSource.transaction(async (tx) => {
      await tx.query('SELECT 1 FROM "swarms" WHERE "id" = $1 FOR UPDATE', [row.swarmId]);
      const current = await tx.findOne(SwarmHelper, { where: { id: row.id } });
      if (!current || current.runId !== oldRunId || isEndedHelper(current.state)) return false;
      const carried = moveOfHelper(current, old, new Date());
      const spent = 'cannot' in carried ? sliceAsSpentOf(current.slice) : carried.spent;
      await tx.update(
        SwarmHelper,
        { id: row.id },
        {
          runId: newRunId,
          runIds: [...(current.runIds ?? []), newRunId],
          spent: { costCents: (current.spent?.costCents ?? 0) + spent.costCents, minutes: (current.spent?.minutes ?? 0) + spent.minutes },
          slice: 'cannot' in carried ? { maxCostCents: 0, maxMinutes: 0 } : carried.budget,
        },
      );
      return true;
    });
    if (!moved) return false;
    const swarm = await this.swarms.findOneBy({ id: row.swarmId });
    const fresh = await this.helpers.findOneByOrFail({ id: row.id });
    if (swarm) await this.leadEvent(swarm, HELPER_UPDATED, { helper: (await this.views.views([fresh]))[0] });
    return true;
  }

  /**
   * A moved helper's next slice, reserved from its lead's pool once its old run settled (the settle
   * gives the old slice back and counts what it spent). False when it doesn't fit.
   */
  async reserveMove(old: Run, budget: RunBudget): Promise<boolean> {
    const swarm = old.swarmId ? await this.swarms.findOneBy({ id: old.swarmId }) : null;
    if (!swarm?.leadRunId) return true;
    const deadline = Date.now() + MOVE_SETTLE_WAIT_MS;
    while (Date.now() < deadline) {
      const rows: Array<{ settled_at: Date | null }> = await this.dataSource.query(`SELECT "settled_at" FROM "run_spend" WHERE "run_id" = $1`, [old.id]);
      if (!rows[0] || rows[0].settled_at) break;
      await sleep(100);
    }
    return (await this.ledger.reserve(swarm.leadRunId, sliceCents([budget]))).reserved;
  }

  /** Gives back a moved helper's next slice when its run couldn't start. */
  async unreserveMove(old: Run, budget: RunBudget): Promise<void> {
    const swarm = old.swarmId ? await this.swarms.findOneBy({ id: old.swarmId }) : null;
    await this.unreserve(swarm?.leadRunId ?? null, [budget]);
  }

  /** A helper a move stopped and couldn't carry on: it ends as stopped by its move, and its lead hears. */
  async helperNotMoved(runId: string): Promise<void> {
    const run = await this.runRows.findOneBy({ id: runId });
    const row = run ? await this.helperRowOfRun(run) : null;
    if (!run || !row || isEndedHelper(row.state)) return;
    await this.helpers.update({ id: row.id }, { stoppedBy: MOVE_STOPPER });
    if (run.finishedAt) await this.helperEnded({ ...row, stoppedBy: MOVE_STOPPER }, run.id, { afterMove: true });
  }

  /** Marks a helper a move can't carry as stopped by its move, before its run is stopped: its lead may start it again. */
  async stoppingForMove(run: Run): Promise<void> {
    const row = await this.helperRowOfRun(run);
    if (row && !isEndedHelper(row.state) && row.runId === run.id) await this.helpers.update({ id: row.id }, { stoppedBy: MOVE_STOPPER });
  }

  /** Whether a helper's run was stopped by a move that carries it on, and lately enough that the move may still be at work. */
  private async movingOn(run: Run, now = new Date()): Promise<boolean> {
    if (run.status !== 'stopped' || !run.finishedAt || now.getTime() - new Date(run.finishedAt).getTime() > MOVE_GRACE_MS) return false;
    const rows: unknown[] = await this.dataSource.query(
      `SELECT 1 FROM "run_events" WHERE "run_id" = $1 AND "type" = 'run.stopped' AND "data"->>'reason' = 'moved' LIMIT 1`,
      [run.id],
    );
    return rows.length > 0;
  }

  /** The working helper whose scope holds `path`, so a lead's own write there answers `scope_held`. */
  async heldScope(leadRun: Run, path: string): Promise<{ helper: string; path: string } | null> {
    const swarm = await this.swarms.findOneBy({ leadRunId: leadRun.id });
    if (!swarm) return null;
    const rows = (await this.views.rowsOf(swarm.id)).filter((row) => row.runId && !isEndedHelper(row.state));
    if (!rows.length) return null;
    return heldBy(path, rows.map((row) => ({ helper: row.taskId, scope: row.scope })), await this.repoFolders(leadRun.workspaceId));
  }

  // --- reads ---------------------------------------------------------------------------------------

  /** A lead's pool now; null for a run that leads no swarm. */
  async poolOf(leadRunId: string): Promise<SwarmPool | null> {
    const swarm = isUuid(leadRunId) ? await this.swarms.findOneBy({ leadRunId }) : null;
    return swarm ? this.views.pool(swarm, await this.views.rowsOf(swarm.id)) : null;
  }

  /** A helper run's `helper` field; null for a run that isn't a helper. */
  async helperOf(runId: string): Promise<RunHelperField | null> {
    const run = isUuid(runId) ? await this.runRows.findOneBy({ id: runId }) : null;
    if (!run) return null;
    return ((await this.runFields([run])).get(run.id)?.helper as RunHelperField | null | undefined) ?? null;
  }

  /**
   * The helpers that combine on a task lead's branch (`lead_branch`), of every swarm a run on that
   * task led, in start order: what its pull request lists, and what its merge moves to Done
   * (contracts/github.md, "Agents a run starts").
   */
  async combinedOnTask(workspaceId: string, taskId: string): Promise<Array<{ taskId: string; title: string; agent: { id: string; name: string }; state: HelperState }>> {
    if (!isUuid(workspaceId) || !taskId) return [];
    const rows = await this.helpers
      .createQueryBuilder('h')
      .innerJoin(Swarm, 's', 's.id = h.swarmId')
      .innerJoin(Run, 'r', 'r.id = s.leadRunId')
      .where('s.workspaceId = :workspaceId', { workspaceId })
      .andWhere("r.kind = 'task'")
      .andWhere('upper(r.taskId) = upper(:taskId)', { taskId })
      .andWhere("h.combine = 'lead_branch'")
      .orderBy('s.createdAt', 'ASC')
      .addOrderBy('h.position', 'ASC')
      .getMany();
    return rows.map((row) => ({ taskId: row.taskId, title: row.title, agent: { id: row.agent.id, name: row.agent.name }, state: row.state }));
  }

  // --- REST ----------------------------------------------------------------------------------------

  /** `GET /v1/runs/:runId/helpers`: who can see the run; rows hidden from readers who can't see a helper's task. */
  async helpersOfRun(actor: Actor, runId: string, state?: string): Promise<HelpersList> {
    const { run } = await this.runs.findForActor(actor, runId, 'see');
    const wanted = parseStates(state);
    const swarm = await this.swarms.findOneBy({ leadRunId: run.id });
    if (!swarm) return { swarm: null, helpers: [] };
    const rows = await this.views.rowsOf(swarm.id);
    const views = await this.views.views(rows);
    return { swarm: await this.views.summary(swarm, rows), helpers: await this.shownTo(actor, swarm, rows, views, wanted) };
  }

  /** `GET /v1/swarms/:swarmId`: the swarm's person, and who can see its lead run. */
  async detail(actor: Actor, swarmId: string): Promise<{ swarm: SwarmSummary; lead: LeadRef; helpers: Array<HelperView | HiddenHelper> }> {
    const swarm = await this.swarmFor(actor, swarmId);
    const rows = await this.views.rowsOf(swarm.id);
    const views = await this.views.views(rows);
    return { swarm: await this.views.summary(swarm, rows), lead: await this.leadRef(swarm), helpers: await this.shownTo(actor, swarm, rows, views, null) };
  }

  /** `POST /v1/swarms/:swarmId/stop`: every helper of the swarm, without stopping its lead. The swarm's person; owners and admins. */
  async stopSwarm(actor: Actor, swarmId: string): Promise<{ helpersStopping: number }> {
    const swarm = await this.swarmFor(actor, swarmId);
    if (swarm.personId !== actor.userId) {
      const { role } = await this.access.membership(actor, swarm.workspaceId);
      if (role === 'member') throw forbidden("Only the person these agents work for, or an owner or admin, can stop them.");
    }
    const by: PersonRef = { userId: actor.userId, name: displayName(actor) };
    let count = 0;
    for (const row of await this.views.rowsOf(swarm.id)) {
      if (isEndedHelper(row.state)) continue;
      await this.stopHelperRun(row, { kind: 'person', name: by.name }, by);
      count += 1;
    }
    return { helpersStopping: count };
  }

  /**
   * `POST /v1/runs/:runId/review-all` and `POST /v1/swarms/:swarmId/review-all`: Keep all or Rewind
   * all, for every file the lead and its helpers changed, as their person. `409` while any of them is
   * going. Keep all moves helper tasks in In review to Done; Rewind all moves them to Canceled with a
   * comment. Files someone changed since are left as they are, listed as `conflict`.
   */
  async reviewAll(actor: Actor, target: { runId: string } | { swarmId: string }, decision: 'keep' | 'rewind'): Promise<ReviewAllAnswer> {
    if (decision !== 'keep' && decision !== 'rewind') throw invalid('decision must be keep or rewind.');
    let swarm: Swarm;
    let leadRun: Run | null = null;
    if ('runId' in target) {
      const { run } = await this.runs.findForActor(actor, target.runId, 'see');
      leadRun = run;
      const found = await this.swarms.findOneBy({ leadRunId: run.id });
      if (!found) throw notFound("This run started no agents.");
      swarm = found;
    } else {
      swarm = await this.swarmFor(actor, target.swarmId);
      leadRun = swarm.leadRunId ? await this.runRows.findOneBy({ id: swarm.leadRunId }) : null;
    }
    if (swarm.personId !== actor.userId) throw forbidden('Only the person these agents work for can review their changes.');
    const rows = await this.views.rowsOf(swarm.id);
    const runIds = [...new Set([...(leadRun ? [leadRun.id] : []), ...rows.flatMap((row) => row.runIds ?? [])])];
    const runs = runIds.length ? await this.runRows.findBy({ id: In(runIds) }) : [];
    if (runs.some((run) => isGoingStatus(run.status)) || rows.some((row) => !isEndedHelper(row.state))) {
      throw conflict('Some of these agents are still going. Review all once they ended.');
    }
    // A run that just ended may not be counted yet: its run-ended hook counts it a moment later.
    // Counting is done once per run, so counting it here first leaves none of its files out.
    for (const run of runs) {
      if (!run.fileChanges && run.changedFiles.length) run.fileChanges = await this.changes.count(run.id);
    }
    const { token } = await this.storageAccess.issue(actor, swarm.workspaceId);
    const session = this.storage.withToken(token);
    const files: ReviewAllAnswer['files'] = [];
    // The newest run's version of each file: the one to keep, or to rewind from.
    const latest = new Map<string, { run: Run; file: NonNullable<Run['fileChanges']>['files'][number]; base: number }>();
    for (const run of [...runs].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())) {
      for (const file of run.fileChanges?.files ?? []) {
        const known = latest.get(file.nodeId);
        latest.set(file.nodeId, { run, file, base: known ? known.base : file.baseVersion });
      }
    }
    for (const { run, file, base } of latest.values()) {
      const node = await session.node(file.nodeId).catch((error: unknown) => {
        if (error instanceof StorageError && (error.status === 404 || error.status === 403)) return null;
        throw error;
      });
      if (!node) {
        files.push({ path: file.path, nodeId: file.nodeId, runId: run.id, decision, result: 'not_found' });
        continue;
      }
      if ((node.version ?? 0) !== file.version) {
        files.push({ path: node.path ?? file.path, nodeId: file.nodeId, runId: run.id, decision, result: 'conflict' });
        continue;
      }
      if (decision === 'rewind') {
        if (base > 0) await session.restore(file.nodeId, base);
        else await session.remove(file.nodeId);
      }
      await this.dataSource.query(
        `INSERT INTO "file_reviews" ("workspace_id", "user_id", "node_id", "version", "decision", "agent", "rewound_to", "decided_at")
         VALUES ($1, $2, $3, $4, $5, $6, $7, now())
         ON CONFLICT ("workspace_id", "user_id", "node_id") DO UPDATE SET "version" = EXCLUDED."version", "decision" = EXCLUDED."decision",
           "agent" = EXCLUDED."agent", "rewound_to" = EXCLUDED."rewound_to", "decided_at" = now()
         WHERE "file_reviews"."version" <= EXCLUDED."version"`,
        [
          swarm.workspaceId,
          actor.userId,
          file.nodeId,
          file.version,
          decision === 'keep' ? 'kept' : 'rewound',
          JSON.stringify({ id: run.agent.id, name: run.agent.name }),
          decision === 'rewind' && base > 0 ? base : null,
        ],
      );
      files.push({ path: node.path ?? file.path, nodeId: file.nodeId, runId: run.id, decision, result: decision === 'keep' ? 'kept' : 'rewound' });
    }
    const tasks: ReviewAllAnswer['tasks'] = [];
    for (const row of rows) {
      try {
        const moved = await this.tasks.setStatusAs({
          workspaceId: swarm.workspaceId,
          taskId: row.taskId,
          userId: actor.userId,
          status: decision === 'keep' ? 'done' : 'canceled',
          onlyFrom: ['in_review'],
        });
        if (decision === 'rewind' && moved.status === 'canceled') {
          await this.tasks.addComment({ actor, agent: null }, row.taskId, 'Rewound with Rewind all: its changes were put back.', swarm.workspaceId);
        }
        tasks.push({ id: row.taskId, status: moved.status ?? 'todo' });
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        this.logger.warn(`Review all left ${row.taskId} as it was: ${error.message}`);
      }
    }
    return { files, tasks };
  }

  // --- starting ------------------------------------------------------------------------------------

  /** Checks a call in full, saving nothing. */
  private async check(caller: HelperCaller, input: StartHelpersInput, known?: Lead): Promise<CheckedStart> {
    const items = Array.isArray(input?.helpers) ? input.helpers : [];
    if (!items.length || items.length > MAX_HELPERS_PER_CALL) throw invalid(`helpers must list 1 to ${MAX_HELPERS_PER_CALL} helpers.`);
    const lead = known ?? (await this.leadOf(caller));
    const settings = await this.settings.helpers(lead.workspaceId);
    const routineMax = lead.routine ? await this.routineLimits.maxHelpers(lead.routine.routineId) : null;
    if (lead.run) {
      const refusal = canLead(lead.run, settings, routineMax);
      if (refusal) throw helperError(refusal.code, refusal.message);
    } else if (!settings.enabled) {
      throw helperError('helpers_off', 'Helpers are off in this workspace.');
    }
    const swarm = await this.swarmOf(caller, input.swarm, { required: !!input.swarm });
    const limits = limitsFor(settings, { routine: !!lead.routine, routineMaxHelpers: routineMax });
    if ((await this.treeRuns(lead, swarm)) + items.length > limits.maxPerLead) throw this.limitTotal(limits);

    const existing = swarm ? await this.views.rowsOf(swarm.id) : [];
    const repoFolders = await this.repoFolders(lead.workspaceId);
    const goingInTree = await this.goingScopes(lead, swarm);
    // The lead's own Mac or cloud machine, when its person lets its helpers use their plan (contracts/agent-swarms.md, "Plans").
    const spot = await this.plans.candidate(lead, DEFAULT_HELPER_WHERE);
    const checked: Array<Omit<CheckedHelper, 'slice' | 'place'> & { budget?: Partial<RunBudget> }> = [];
    for (const item of items) {
      const one = isRetry(item) ? await this.checkRetryItem(lead, existing, item, limits, spot) : await this.checkNewItem(lead, item, spot);
      const overlap = firstOverlap(one.scope, [...goingInTree, ...checked.map((done) => ({ helper: done.retry?.taskId ?? done.title, scope: done.scope }))], repoFolders);
      if (overlap) throw helperError('scope_overlap', overlap.message, { path: overlap.path, helper: overlap.helper });
      checked.push(one);
    }

    // The slices, from the lead's pool: a run's budget (its swarm's, or its own before its first helper), or a local agent's pool.
    const pool = swarm
      ? await this.views.pool(swarm, existing)
      : lead.run
        ? await this.views.pool({ leadRunId: lead.run.id, pool: null } as Swarm, [])
        : await this.newPool(lead, input.pool);
    // A helper on its person's plan reserves minutes and no money: a plan pays nothing in Otterflo's budgets.
    const sliced = planSlices(
      { budget: pool.budget, own: pool.own, reserved: pool.reserved, ended: pool.ended },
      checked.map((item) => item.budget),
      { money: checked.map((item) => !item.plan), who: lead.run ? 'run' : 'pool' },
    );
    if ('problem' in sliced) throw helperError('helper_budget', sliced.problem.message, { left: sliced.problem.left });

    // Each start's own checks (places, monthly budgets, the model's price), saving nothing.
    const done: CheckedHelper[] = [];
    const calls: Array<CallFloor | null> = [];
    const charges: RunCharge[] = [];
    for (const [index, item] of checked.entries()) {
      const slice = sliced.slices[index]!;
      const { place, call, charge } = await this.checkStart(lead, item, slice);
      const { budget: _budget, ...rest } = item;
      done.push({ ...rest, slice, place });
      calls.push(item.plan ? null : call);
      if (!item.plan) charges.push(charge);
    }
    // Each slice holds at least one model call of its helper's model, and together they fit in what
    // the budgets and included AI that charge them have left, or nothing starts (contracts/spend.md, "Sizing holds").
    const room = await this.ledger.helpersRoom(lead.workspaceId, lead.run?.id ?? null, charges);
    const fed = planSlices(
      { budget: pool.budget, own: pool.own, reserved: pool.reserved, ended: pool.ended },
      checked.map((item) => item.budget),
      { money: checked.map((item) => !item.plan), who: lead.run ? 'run' : 'pool', calls, room },
    );
    if ('problem' in fed) throw helperError('helper_budget', fed.problem.message, { left: fed.problem.left });
    // The card and the start use these slices: what the pool and the caps can fund.
    for (const [index, item] of done.entries()) item.slice = fed.slices[index]!;
    return { lead, swarm, limits, items: done, pool: pool.budget };
  }

  /**
   * A new helper of a call: its title and instructions, team and project, folder, scope, agent,
   * model, mode, place and how it combines. `spot`: its lead's Mac or cloud machine, where an agent
   * that place runs goes on its person's plan.
   */
  private async checkNewItem(
    lead: Lead,
    item: NewHelperInput,
    spot: PlanSpot | null,
  ): Promise<Omit<CheckedHelper, 'slice' | 'place'> & { budget?: Partial<RunBudget> }> {
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    if (!title || title.length > MAX_TITLE_CHARS || /[\r\n]/.test(title)) throw invalid(`A helper's title is 1 to ${MAX_TITLE_CHARS} characters, on one line.`);
    const instructions = typeof item.instructions === 'string' ? item.instructions.trim() : '';
    if (!instructions || instructions.length > MAX_INSTRUCTIONS_CHARS) throw invalid(`A helper's instructions are 1 to ${MAX_INSTRUCTIONS_CHARS} characters.`);
    const { team, projectId, folder } = await this.placeOfTask(lead, item);
    const scoped = checkScope(item.scope, folder);
    if ('problem' in scoped) {
      if (scoped.problem.code === 'scope_outside') throw helperError('scope_outside', scoped.problem.message, { path: scoped.problem.path });
      throw invalid(scoped.problem.message);
    }
    const where = item.where ?? DEFAULT_HELPER_WHERE;
    if (typeof where !== 'string' || !HELPER_WHERE_PATTERN.test(where)) throw invalid('where must be lead, auto, cloud or runner:<id>.');
    const at = where === 'lead' ? spot : null;
    const agent = await this.helperAgent(lead, item.agent, at);
    const plan = await this.planFor(lead, at, agent);
    const mode = this.helperMode(lead, item.mode);
    const combine = this.combineOf(lead, item.combine);
    const model = plan ? null : item.model ? { provider: item.model.provider, id: item.model.id } : this.leadModelFor(lead, agent.id);
    return { retry: null, title, instructions, team, projectId, folder, scope: scoped.scope, agent, model, mode, where, combine, budget: item.budget, plan };
  }

  /** A helper's place on its person's plan, when its agent runs at its lead's Mac or cloud machine; null: on keys. */
  private async planFor(lead: Lead, spot: PlanSpot | null, agent: { id: string; name: string }): Promise<PlannedOnPlan | null> {
    if (!spot) return null;
    const found = await this.availability.find(agent.id);
    const withHarness = { ...agent, harness: found?.harness ?? null };
    return this.plans.runsAgent(spot, withHarness) ? this.plans.place(lead, spot, withHarness) : null;
  }

  /** A retry of a helper of this swarm that ended: its task, scope and agent, with its own checks. */
  private async checkRetryItem(
    lead: Lead,
    existing: readonly SwarmHelper[],
    item: { retry: string; instructions?: string; budget?: Partial<RunBudget> },
    limits: SwarmLimits,
    spot: PlanSpot | null,
  ): Promise<Omit<CheckedHelper, 'slice' | 'place'> & { budget?: Partial<RunBudget> }> {
    const id = typeof item.retry === 'string' ? item.retry.trim().toUpperCase() : '';
    const row = existing.find((helper) => helper.taskId.toUpperCase() === id);
    if (!row) throw helperError('not_found', `${item.retry} isn't a helper of this swarm.`);
    await this.checkRetry(row, limits);
    const extra = typeof item.instructions === 'string' && item.instructions.trim() ? item.instructions.trim().slice(0, MAX_INSTRUCTIONS_CHARS) : null;
    const team = row.teamId ? await this.teamName(lead.workspaceId, row.teamId) : '';
    return {
      retry: row,
      title: row.title,
      instructions: extra,
      team: { id: row.teamId ?? '', name: team },
      projectId: null,
      folder: row.folder,
      scope: row.scope,
      agent: row.agent,
      model: row.model,
      mode: row.mode,
      where: row.where,
      combine: row.combine,
      budget: item.budget,
      // On its person's plan only as this call's checks say now.
      plan: await this.planFor(lead, row.where === 'lead' ? spot : null, row.agent),
    };
  }

  /** Whether an ended helper may run again: not one its person stopped, and within `retries`. */
  private async checkRetry(row: SwarmHelper, limits: SwarmLimits): Promise<void> {
    if (!isEndedHelper(row.state)) throw conflict(`${row.taskId} is still going. Retry it once it ended.`);
    if (row.stoppedBy?.kind === 'person') throw helperError('stopped_by_person', `${row.stoppedBy.name} stopped ${row.taskId}, so it isn't retried.`);
    if (row.attempts >= 1 + limits.retries) {
      throw helperError('limit_retries', `${row.taskId} ran ${row.attempts} times, the workspace's most for one helper (${limits.retries} retries).`);
    }
  }

  /** Where a new helper's task goes: a task lead's own team and project; a chat lead's or a local agent's named team. */
  private async placeOfTask(lead: Lead, item: NewHelperInput): Promise<{ team: { id: string; name: string }; projectId: string | null; folder: string }> {
    const scope = await this.taskAccess.scope(lead.actor, lead.workspaceId);
    const teams = await this.taskAccess.reachableTeams(scope);
    const named = (value: string) => {
      const wanted = value.trim().replace(/^\/+|\/+$/g, '').toLowerCase();
      return teams.find((team) => team.name.toLowerCase() === wanted || team.key.toLowerCase() === wanted || team.id === value.trim());
    };
    if (lead.kind === 'task' && lead.run?.taskId) {
      const { task, folder } = await this.tasks.forRun(lead.actor, lead.run.taskId, lead.workspaceId);
      const own = teams.find((team) => team.id === task.teamId);
      if (!own) throw helperError('team', `${lead.personName} can't create tasks in this task's team.`);
      if (item.team && named(item.team)?.id !== own.id) throw helperError('team', `A task run starts helpers in its own team only (${own.name}).`);
      return { team: { id: own.id, name: own.name }, projectId: task.projectId ?? null, folder: folder.path };
    }
    if (!item.team?.trim()) throw helperError('team', 'Name the team the helpers’ tasks go in (team), one you can create tasks in.');
    const team = named(item.team);
    if (!team) {
      throw helperError('team', `No team "${item.team}" that ${lead.personName} can create tasks in. Teams: ${teams.map((t) => `${t.name} (${t.key})`).join(', ')}.`);
    }
    if (item.project?.trim()) {
      const projects = await this.projects.list(lead.actor, lead.workspaceId, team.id);
      const wanted = item.project.trim().toLowerCase();
      const found = projects.filter((project) => project.id === item.project!.trim() || project.name.toLowerCase() === wanted);
      if (found.length !== 1) throw invalid(`No project "${item.project}" in ${team.name}. Projects: ${projects.map((p) => p.name).join(', ') || 'none yet'}.`);
      return { team: { id: team.id, name: team.name }, projectId: found[0]!.id, folder: found[0]!.path };
    }
    return { team: { id: team.id, name: team.name }, projectId: null, folder: await this.teamFolder(lead, team.rootId, team.name) };
  }

  /** A team folder's path, as the lead's person reads it. */
  private async teamFolder(lead: Lead, rootId: string, name: string): Promise<string> {
    try {
      const { token } = await this.storageAccess.issue(lead.actor, lead.workspaceId);
      const node = await this.storage.withToken(token).node(rootId);
      if (node?.path) return node.path;
    } catch (error) {
      if (!(error instanceof StorageError)) throw error;
    }
    return `/${name}`;
  }

  /**
   * A helper's agent: the call's, else the lead's own when it can run, else the workspace's default.
   * Never an assistant over MCP, nor Antigravity. At its lead's own Mac or cloud machine (`spot`), an
   * agent that place runs on its person's plan needn't run in Otterflo cloud.
   */
  private async helperAgent(lead: Lead, asked: string | undefined, spot: PlanSpot | null = null): Promise<{ id: string; name: string }> {
    const settings = await this.settings.resolved(lead.workspaceId);
    const pick = async (id: string) => {
      const agent = await this.availability.find(id);
      if (!agent || agent.kind === 'mcp' || typesOnly({ id: agent.id, harness: agent.harness })) return { refused: agent ? 'unavailable' : 'unknown', agent } as const;
      if (settings.disabledAgents.includes(agent.id)) return { refused: 'off', agent } as const;
      if (!agent.available && !(spot && this.plans.runsAgent(spot, agent))) return { refused: 'unavailable', agent } as const;
      return { agent } as const;
    };
    if (asked) {
      const found = await pick(asked);
      if ('refused' in found) {
        const name = found.agent?.name ?? asked;
        if (found.refused === 'off') throw helperError('agent_off', `${name} is turned off for this workspace.`);
        throw helperError('agent_unavailable', `${name} can't be started as a helper here. Pick an agent from the workspace's agents that can run tasks.`);
      }
      return { id: found.agent.id, name: found.agent.name };
    }
    for (const id of [lead.agent.id, settings.defaultAgent, 'otterflo']) {
      if (!id) continue;
      const found = await pick(id);
      if (!('refused' in found)) return { id: found.agent.id, name: found.agent.name };
    }
    throw helperError('agent_unavailable', 'No agent can be started as a helper here. Name one with agent.');
  }

  /** A helper's mode: the call's (default the lead's), never above the lead's. */
  private helperMode(lead: Lead, asked: RunMode | undefined): RunMode {
    const mode = asked ?? lead.mode;
    if (!(RUN_MODES as readonly string[]).includes(mode)) throw invalid(`mode must be one of ${RUN_MODES.join(', ')}.`);
    if (modeRank(mode) > modeRank(lead.mode)) throw helperError('mode_above_lead', `A helper's mode can't be above its lead's (${lead.mode}).`);
    return mode;
  }

  /** How a helper's code comes together: a task lead's on its branch by default; every other lead's through pull requests. */
  private combineOf(lead: Lead, asked: Combine | undefined): Combine {
    if (asked !== undefined && asked !== 'lead_branch' && asked !== 'pull_requests') throw invalid('combine must be lead_branch or pull_requests.');
    if (lead.kind !== 'task') {
      if (asked === 'lead_branch') throw invalid("Only a task run combines its helpers' code on its branch; this lead's helpers open pull requests (pull_requests).");
      return 'pull_requests';
    }
    return asked ?? 'lead_branch';
  }

  /** The lead's model for a helper on the same agent, when the lead isn't on a person's own place. */
  private leadModelFor(lead: Lead, agentId: string): RunModel | null {
    const run = lead.run;
    if (!run || run.agent.id !== agentId) return null;
    const own = run.sandbox?.kind === 'mac' || run.sandbox?.kind === 'server' || run.sandbox?.kind === 'machine';
    return own ? null : { provider: run.model.provider, id: run.model.id };
  }

  /**
   * One helper's start checks, saving nothing (RunsService.prepare): its place, the monthly budgets
   * and the model's price. Spend's and sandbox time's codes pass through as they are; any other
   * refusal is `place`, with its words.
   */
  private async checkStart(lead: Lead, item: Omit<CheckedHelper, 'slice' | 'place'>, slice: HelperSlice): Promise<{ place: HelperPlace; call: CallFloor; charge: RunCharge }> {
    try {
      const prepared = await this.runs.prepare({
        workspaceId: lead.workspaceId,
        kind: 'task',
        startedBy: lead.actor,
        instruction: item.title,
        agent: item.agent.id,
        model: item.model,
        effort: lead.run?.effort ?? null,
        // A plan pays nothing in Otterflo's budgets: its run keeps the workspace's default money budget, unspent.
        budget: item.plan ? { maxMinutes: slice.maxMinutes } : slice,
        mode: item.mode,
        where: (item.plan ? item.plan.plan.where : this.placeWhere(lead, item.where)) as never,
        chargeTeamId: item.team.id || null,
        routine: lead.routine,
        // The card this check pictures is the person's to answer (contracts/agent-swarms.md, "Plans", 6).
        ...(item.plan && lead.run ? { tree: this.planTree(lead, null, lead.personId) } : {}),
      });
      const location = prepared.placement?.location ?? locationFromSandbox({ sandbox: prepared.sandbox, runnerId: prepared.runnerId }, []);
      const call = { cents: prepared.charge.floorCents ?? 0, model: prepared.model.id };
      const place: HelperPlace = location
        ? { where: location.where, name: location.name, billing: { ...location.billing } }
        : { where: 'cloud', name: 'Otterflo cloud', billing: { model: 'keys', compute: 'own' } };
      return { place, call, charge: prepared.charge };
    } catch (error) {
      if (!(error instanceof AppError) || isHelperToolError(error)) throw error;
      throw helperError('place', error.message);
    }
  }

  /**
   * Where a helper's run is sent (contracts/agent-swarms.md, "Where helpers run"): `lead` is the lead's
   * place when it takes helpers (Otterflo cloud, or the remote runner it is on), and for a lead on a
   * person's own place (or a local agent) the workspace's `otterfloStarts`, as every agent's start.
   */
  private placeWhere(lead: Lead, where: string): string {
    if (where !== 'lead') return where;
    const at = lead.run ? whereOf(lead.run.sandbox) : null;
    if (!lead.run) return 'auto';
    if (!at || at === 'docker' || at === 'hosted' || at === 'runner' || at === 'desktop') return 'cloud';
    if (at.startsWith('runner:')) return at;
    // A person's own place takes only plan helpers (PlanHelpersService), which name it themselves;
    // any other helper of such a lead goes where any agent's start goes.
    return 'auto';
  }

  /** A helper's place in its lead's tree, with its plan pass: the Mac's and the machine's check 2 let it through. */
  private planTree(lead: Lead, swarmId: string | null, answeredBy: string): RunTree {
    return {
      parentRunId: lead.run?.id ?? null,
      rootRunId: lead.rootRunId,
      depth: (lead.run?.depth ?? 0) + 1,
      swarmId,
      plan: { leadRunId: lead.run!.id, answeredBy },
    };
  }

  // --- making helpers ------------------------------------------------------------------------------

  /** A new swarm for a lead. */
  private async newSwarm(lead: Lead, limits: SwarmLimits, pool: RunBudget): Promise<Swarm> {
    const row = this.swarms.create({
      workspaceId: lead.workspaceId,
      leadRunId: lead.run?.id ?? null,
      leadConnectionId: lead.connectionId,
      leadKeyId: lead.keyId,
      leadAgent: lead.agent,
      rootRunId: lead.rootRunId,
      personId: lead.personId,
      limits,
      pool: lead.run ? null : pool,
      state: 'active',
      turn: lead.run?.turnEnded?.turn ?? 0,
      prompts: [],
    });
    try {
      return await this.swarms.save(row);
    } catch (error) {
      // Two starts of one lead at once: the other made it (the tree's lock makes this rare).
      const found = lead.run ? await this.swarms.findOneBy({ leadRunId: lead.run.id }) : null;
      if (found) return found;
      throw error;
    }
  }

  /** A new helper: its task, made as "<lead agent> for <person>", and its row, pending. `plan`: on its person's plan, from their card. */
  private async newHelper(lead: Lead, swarm: Swarm, item: CheckedHelper, position: number, plan: HelperPlan | null): Promise<SwarmHelper> {
    const task = await this.tasks.create(
      { actor: lead.actor, agent: lead.agent },
      lead.workspaceId,
      { teamId: item.team.id, projectId: item.projectId ?? undefined, title: item.title, description: item.instructions ?? '' },
      lead.kind === 'task' && lead.run?.taskId ? { parent: lead.run.taskId } : {},
    );
    return this.helpers.save(
      this.helpers.create({
        swarmId: swarm.id,
        workspaceId: lead.workspaceId,
        taskId: task.id!,
        title: task.title,
        taskPath: task.path,
        teamId: item.team.id,
        folder: item.folder,
        scope: item.scope,
        combine: item.combine,
        where: item.where,
        plan,
        agent: item.agent,
        model: item.model,
        mode: item.mode,
        slice: item.slice,
        state: 'pending',
        attempts: 0,
        runIds: [],
        runId: null,
        position,
        nextInstruction: null,
        result: null,
        resultReadAt: null,
        stoppedBy: null,
      }),
    );
  }

  /**
   * A retry or a follow-up: the ended helper waits again, with a new slice when the call gives one,
   * and on its person's plan only when this call's checks and card put it there.
   */
  private async prepareRetry(row: SwarmHelper, item: { instructions: string | null; slice?: HelperSlice; plan: HelperPlan | null }): Promise<SwarmHelper> {
    await this.helpers.update(
      { id: row.id },
      // Its old run stays in `runIds`; the new one is claimed and started as a pending helper's.
      { state: 'pending', runId: null, stoppedBy: null, endedAt: null, nextInstruction: item.instructions ?? null, plan: item.plan, ...(item.slice ? { slice: item.slice } : {}) },
    );
    return (await this.helpers.findOneBy({ id: row.id }))!;
  }

  /**
   * Starts a swarm's pending helpers, in order, while its places allow (`maxAtOnce`: a run's whole
   * tree, or a local agent's connection or key over all its swarms): each is claimed under the
   * places' lock, then started as `POST /v1/tasks/:taskId/runs` does. One that can't start fails, as
   * any run that can't be queued does, and its task stays for the lead to retry. Safe to repeat.
   * Nothing starts once the lead's run ended, even before its run-ended hook ends the swarm: a lead
   * and its agent ending together (their runner went) run their hooks side by side.
   */
  async startPending(swarmId: string): Promise<number> {
    const swarm = await this.swarms.findOneBy({ id: swarmId });
    if (!swarm || swarm.state !== 'active') return 0;
    const places = placesOf(swarm);
    const claimed = await this.dataSource.transaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock($1::int, hashtext($2))', [SWARM_LOCK, `places:${places.key}`]);
      if (await this.leadRunEnded(swarm, tx)) return [] as SwarmHelper[];
      const going: Array<{ count: number }> = await tx.query(
        `SELECT count(*)::int AS "count" FROM "swarm_helpers" h JOIN "swarms" s ON s."id" = h."swarm_id"
         WHERE h."state" = 'queued' AND ${places.where}`,
        [places.id],
      );
      const free = swarm.limits.maxAtOnce - (going[0]?.count ?? 0);
      if (free <= 0) return [] as SwarmHelper[];
      const pending = await tx.find(SwarmHelper, { where: { swarmId, state: 'pending' }, order: { position: 'ASC' }, take: free });
      if (pending.length) await tx.update(SwarmHelper, { id: In(pending.map((row) => row.id)) }, { state: 'queued' });
      return pending;
    });
    for (const row of claimed) await this.startRun(swarm, row);
    return claimed.length;
  }

  /** Starts one claimed helper's run. */
  private async startRun(swarm: Swarm, row: SwarmHelper): Promise<void> {
    const lead = await this.leadOfSwarm(swarm);
    const attempt = row.attempts + 1;
    const lines = [
      helperInstruction({ leadAgent: swarm.leadAgent.name, person: lead.personName, scope: row.scope }),
      attempt > 1 || row.nextInstruction ? retryInstruction({ attempt, extra: row.nextInstruction }) : null,
    ].filter(Boolean);
    try {
      // On its person's plan: checked again now, at its lead's place (contracts/agent-swarms.md, "Plans": at each start).
      if (row.plan) await this.planStillHolds(lead, row);
      // A lead in Ask: its helpers ask before each change too (contracts/agent-runs.md, "Ask").
      const asks = lead.run?.permissionMode === 'ask' ? { permissionMode: 'ask' as const } : {};
      const run = await this.taskRuns.start(
        lead.actor,
        row.taskId,
        row.plan
          ? { agent: row.agent.id, mode: row.mode, ...asks, budget: { maxMinutes: row.slice.maxMinutes }, where: row.plan.where as never }
          : {
              agent: row.agent.id,
              model: row.model ?? undefined,
              // A helper works as hard as its lead (contracts/model-routing.md, "Effort").
              effort: lead.run?.effort,
              mode: row.mode,
              ...asks,
              budget: row.slice,
              where: this.placeWhere(lead, row.where) as never,
            },
        swarm.workspaceId,
        {
          ...(lead.routine ? { routine: lead.routine } : {}),
          extraInstruction: lines.join('\n\n'),
          helper: row.plan
            ? this.planTree(lead, swarm.id, row.plan.answeredBy)
            : { parentRunId: lead.run?.id ?? null, rootRunId: lead.rootRunId, depth: (lead.run?.depth ?? 0) + 1, swarmId: swarm.id },
        },
      );
      await this.helpers.update(
        { id: row.id },
        { runId: run.id, runIds: [...(row.runIds ?? []), run.id], attempts: attempt, nextInstruction: null, resultReadAt: null },
      );
      const fresh = await this.helpers.findOneByOrFail({ id: row.id });
      await this.leadEvent(swarm, HELPER_UPDATED, { helper: (await this.views.views([fresh]))[0] });
      // Its lead ended while this one started: its run-ended hook may have passed it by (it had no run yet), so it stops here.
      if (await this.leadRunEnded(swarm)) {
        await this.stopHelperRun(fresh, { kind: 'lead_ended', name: swarm.leadAgent.name }, { userId: swarm.personId, name: swarm.leadAgent.name }, 'lead_ended');
      }
    } catch (error) {
      const message = error instanceof AppError ? error.message : 'The run could not be started.';
      if (!(error instanceof AppError)) this.logger.error(`Helper ${row.taskId} of swarm ${swarm.id} could not start: ${String(error)}`);
      const result = emptyResult(row.taskId, 'failed', message);
      await this.helpers.update({ id: row.id }, { state: 'failed', result, endedAt: new Date(), resultReadAt: null });
      // A run that never started settles nothing: its slice goes back to the lead's pool here.
      await this.unreserve(swarm.leadRunId, [row.slice]);
      const fresh = await this.helpers.findOneByOrFail({ id: row.id });
      await this.leadEvent(swarm, HELPER_ENDED, { helper: (await this.views.views([fresh]))[0], result: shortResult(result) });
      if (swarm.leadRunId) await this.turns.wakeIfDue(swarm.leadRunId);
    }
  }

  /** Whether the swarm's lead run ended (a local agent's swarm has none: it ends with the swarm). */
  private async leadRunEnded(swarm: Swarm, manager: EntityManager = this.dataSource.manager): Promise<boolean> {
    if (!swarm.leadRunId) return false;
    const rows: Array<{ finished_at: Date | null }> = await manager.query(`SELECT "finished_at" FROM "runs" WHERE "id" = $1`, [swarm.leadRunId]);
    return Boolean(rows[0]?.finished_at);
  }

  /** A plan helper's start, checked again: its lead still lends its person's plan at the same place, with its agent signed in there. */
  private async planStillHolds(lead: Lead, row: SwarmHelper): Promise<void> {
    const spot = await this.plans.candidate(lead, row.where);
    const planned = spot && spot.where.toLowerCase() === row.plan!.where.toLowerCase() ? await this.planFor(lead, spot, row.agent) : null;
    if (!planned) {
      throw helperError('plan_not_allowed', `${row.taskId} can't use its person's plan any more: it is no longer turned on for the helpers their runs start, or its lead moved.`, {
        rule: 'person',
      });
    }
  }

  // --- ends and stops ------------------------------------------------------------------------------

  /** A run ended: as a helper, its result is kept and its lead hears; as a lead, its helpers still going stop. Safe to repeat. */
  private async ended(event: RunEndedEvent): Promise<void> {
    const row = await this.helpers.findOneBy({ runId: event.runId });
    if (row && !isEndedHelper(row.state)) await this.helperEnded(row, event.runId);
    const swarm = await this.swarms.findOneBy({ leadRunId: event.runId });
    if (swarm && swarm.state === 'active') await this.leadEnded(swarm, event);
  }

  /** A helper's run ended: its result and spend are kept, its lead hears, and the next pending one starts. */
  async helperEnded(row: SwarmHelper, runId: string, options: { afterMove?: boolean } = {}): Promise<void> {
    const run = await this.runRows.findOneBy({ id: runId });
    if (!run || !run.finishedAt) return;
    // Moved: the move carries the helper on in a new run (helperMoved), or ends it (helperNotMoved).
    if (!options.afterMove && (await this.movingOn(run))) return;
    const status = run.status === 'finished' || run.status === 'failed' || run.status === 'stopped' ? run.status : 'failed';
    const result = await this.resultOf(row, run, status);
    const minutes = run.startedAt ? (new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()) / 60_000 : 0;
    const spent = spentOfRun(row.slice, { costCents: run.usage?.costCents ?? null, minutes });
    const swarm = await this.swarms.findOneBy({ id: row.swarmId });
    const updated = await this.dataSource.transaction(async (tx) => {
      await tx.query('SELECT 1 FROM "swarms" WHERE "id" = $1 FOR UPDATE', [row.swarmId]);
      const current = await tx.findOne(SwarmHelper, { where: { id: row.id } });
      if (!current || current.runId !== runId || isEndedHelper(current.state)) return false;
      const total = { costCents: (current.spent?.costCents ?? 0) + spent.costCents, minutes: (current.spent?.minutes ?? 0) + spent.minutes };
      await tx.update(SwarmHelper, { id: row.id }, { state: status, result, spent: total, endedAt: new Date(), resultReadAt: current.stoppedBy?.kind === 'lead' ? new Date() : null });
      return true;
    });
    if (!updated || !swarm) return;
    const fresh = await this.helpers.findOneByOrFail({ id: row.id });
    // Its report first, so a chat that reads its messages again on `helper.ended` finds it.
    await this.reports.post({ swarm, helper: fresh, run, result });
    await this.leadEvent(swarm, HELPER_ENDED, { helper: (await this.views.views([fresh]))[0], result: shortResult(result) });
    await this.startPending(swarm.id);
    // A local agent's places are its connection's: the place freed may go to one of its other swarms.
    for (const other of await this.othersWaiting(swarm)) await this.startPending(other);
    if (swarm.leadRunId) await this.turns.wakeIfDue(swarm.leadRunId);
  }

  /** A local agent's other active swarms with helpers waiting for a place, oldest first; none for a run's tree. */
  private async othersWaiting(swarm: Swarm): Promise<string[]> {
    const places = placesOf(swarm);
    if (places.key === treeKeyOf(swarm)) return [];
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT s."id" FROM "swarms" s WHERE ${places.where} AND s."id" <> $2 AND s."state" = 'active'
         AND EXISTS (SELECT 1 FROM "swarm_helpers" h WHERE h."swarm_id" = s."id" AND h."state" = 'pending')
       ORDER BY s."created_at"`,
      [places.id, swarm.id],
    );
    return rows.map((row) => row.id);
  }

  /** A lead ended: its helpers still going stop (`lead_ended`, or `lead_stopped` for a stop), pending ones never start, and its swarm ends. */
  private async leadEnded(swarm: Swarm, event: RunEndedEvent): Promise<void> {
    const reason = event.status === 'stopped' ? 'lead_stopped' : 'lead_ended';
    const by: PersonRef = { userId: swarm.personId, name: `${swarm.leadAgent.name} for ${event.startedBy.name}` };
    for (const row of await this.views.rowsOf(swarm.id)) {
      if (isEndedHelper(row.state)) continue;
      await this.stopHelperRun(row, { kind: 'lead_ended', name: swarm.leadAgent.name }, by, reason);
    }
    await this.swarms.update({ id: swarm.id, state: 'active' }, { state: 'ended', endedAt: new Date() });
  }

  /** Stopping a lead stops the agents it started, pending ones included (RunCascades). Returns how many. */
  private async stopTree(run: Run, by: PersonRef, kind: StopKind): Promise<number> {
    const swarm = await this.swarms.findOneBy({ leadRunId: run.id });
    if (!swarm) return 0;
    const stoppedBy: HelperStoppedBy = kind === 'suspended' ? { kind: 'lead_ended', name: SUSPENSION_STOPPER.name } : { kind: 'person', name: by.name };
    let count = 0;
    for (const row of await this.views.rowsOf(swarm.id)) {
      if (isEndedHelper(row.state)) continue;
      await this.stopHelperRun(row, stoppedBy, by, 'lead_stopped');
      count += 1;
    }
    return count;
  }

  /** Stops one helper: a pending one ends here and never starts; a started one is stopped as a person's stop does. */
  async stopHelperRun(row: SwarmHelper, stoppedBy: HelperStoppedBy, by: PersonRef, reason?: 'lead_stopped' | 'lead_ended'): Promise<void> {
    if (isEndedHelper(row.state)) return;
    if (row.state === 'pending' || !row.runId) {
      const result = { ...emptyResult(row.taskId, 'stopped', null), stoppedBy };
      const changed = await this.helpers.update(
        { id: row.id, state: 'pending' },
        { state: 'stopped', stoppedBy, result, endedAt: new Date(), resultReadAt: stoppedBy.kind === 'lead' ? new Date() : null },
      );
      if (!changed.affected) return;
      const swarm = await this.swarms.findOneBy({ id: row.swarmId });
      // It never got a run: its slice goes back to its lead's pool.
      await this.unreserve(swarm?.leadRunId ?? null, [row.slice]);
      if (swarm) {
        await this.leadEvent(swarm, HELPER_ENDED, { helper: (await this.views.views([(await this.helpers.findOneByOrFail({ id: row.id }))]))[0], result: shortResult(result) });
        if (swarm.leadRunId && stoppedBy.kind !== 'lead') await this.turns.wakeIfDue(swarm.leadRunId);
      }
      return;
    }
    await this.helpers.update({ id: row.id }, { stoppedBy });
    const run = await this.runRows.findOneBy({ id: row.runId });
    if (run) await this.runs.stopFor(run, by, reason);
  }

  /** What a helper's run brought back. */
  private async resultOf(row: SwarmHelper, run: Run, status: 'finished' | 'failed' | 'stopped'): Promise<HelperResult> {
    const summary = run.summary ? cut(run.summary, RESULT_TEXT_CHARS) : null;
    const error = run.error ? cut(run.error, RESULT_TEXT_CHARS) : null;
    const finished: Array<{ data: Record<string, unknown> }> = await this.dataSource.query(
      `SELECT "data" FROM "run_events" WHERE "run_id" = $1 AND "type" IN ('run.finished', 'run.failed') ORDER BY "seq" DESC LIMIT 1`,
      [run.id],
    );
    const data = finished[0]?.data ?? {};
    const skipped = Array.isArray(data.skipped)
      ? (data.skipped as Array<{ path?: unknown; reason?: unknown }>)
          .filter((entry) => typeof entry?.path === 'string')
          .slice(0, 200)
          .map((entry) => ({ path: String(entry.path), reason: typeof entry.reason === 'string' ? entry.reason : "outside this helper's scope" }))
      : [];
    const planLimit = data.planLimit && typeof data.planLimit === 'object' ? (data.planLimit as { window?: unknown; resetsAt?: unknown }) : null;
    const repos = await this.repoResults.of(run.id);
    const minutes = run.startedAt && run.finishedAt ? Math.ceil((new Date(run.finishedAt).getTime() - new Date(run.startedAt).getTime()) / 60_000) : 0;
    const stoppedBy: HelperStoppedBy | null =
      row.stoppedBy ?? (status !== 'stopped' ? null : run.stoppedBy ? { kind: 'person', name: run.stoppedBy.name } : { kind: 'budget', name: 'Its budget' });
    return {
      helper: row.taskId,
      status,
      summary: summary?.text ?? null,
      error: error?.text ?? null,
      ...(summary?.truncated || error?.truncated ? { truncated: true as const } : {}),
      changedFiles: run.changedFiles ?? [],
      conflicts: (run.conflicts ?? []).map((path) => ({ path, reason: 'Someone else saved it while the agent worked, so its version was not saved.' })),
      skipped,
      branches: repos.branches,
      pullRequests: repos.pullRequests,
      usage: { costCents: run.usage?.costCents ?? null, minutes, inputTokens: run.usage?.inputTokens ?? 0, outputTokens: run.usage?.outputTokens ?? 0 },
      stoppedBy,
      planLimit: planLimit ? { window: String(planLimit.window ?? ''), resetsAt: typeof planLimit.resetsAt === 'string' ? planLimit.resetsAt : null } : null,
    };
  }

  /** A helper's run started, asked its person or was stopped: its lead's events say so (`helper.updated`). */
  private async helperChanged(event: StoredRunEvent): Promise<void> {
    const row = await this.helpers.findOneBy({ runId: event.runId });
    if (!row || isEndedHelper(row.state)) return;
    const swarm = await this.swarms.findOneBy({ id: row.swarmId });
    if (!swarm?.leadRunId) return;
    const [view] = await this.views.views([row]);
    await this.leadEvent(swarm, HELPER_UPDATED, { helper: view });
  }

  /** An event on the lead's run (a local agent's swarm has none). */
  private async leadEvent(swarm: Swarm, type: typeof HELPER_STARTED | typeof HELPER_UPDATED | typeof HELPER_ENDED, data: Record<string, unknown>): Promise<void> {
    if (!swarm.leadRunId) return;
    // `helper.ended` carries what the helper's runs used, as its report does, so a reader sees its summary and files only
    // when they could open all of it (contracts/chat-sharing.md, "Hidden parts"). Never sent on.
    if (type === HELPER_ENDED) data = { ...data, ...(await this.reports.endedUses(swarm, await this.endedRow(swarm, data))) };
    await this.streams.appendEvent(swarm.leadRunId, type, data).catch((error: unknown) => this.logger.warn(`Lead ${swarm.leadRunId}: ${type} not written: ${String(error)}`));
  }

  /** The row of the helper a `helper.ended` names. */
  private async endedRow(swarm: Swarm, data: Record<string, unknown>): Promise<Pick<SwarmHelper, 'teamId' | 'taskId'>> {
    const taskId = String((data.helper as { helper?: unknown } | undefined)?.helper ?? '');
    return (await this.helpers.findOneBy({ swarmId: swarm.id, taskId })) ?? { teamId: null, taskId };
  }

  // --- Run fields ----------------------------------------------------------------------------------

  /** A Run's `helper`, `swarm` and `helpersWait` (contracts/agent-swarms.md, "Run"). */
  private async runFields(runs: readonly Run[]): Promise<Map<string, Partial<RunDto>>> {
    const result = new Map<string, Partial<RunDto>>();
    const ids = runs.map((run) => run.id);
    const swarmIds = [...new Set(runs.map((run) => run.swarmId).filter((id): id is string => !!id))];
    const [led, member] = await Promise.all([
      this.swarms.find({ where: { leadRunId: In(ids) } }),
      swarmIds.length ? this.swarms.find({ where: { id: In(swarmIds) } }) : Promise.resolve([] as Swarm[]),
    ]);
    const rows = await this.views.rowsOfMany([...new Set([...led, ...member].map((swarm) => swarm.id))]);
    const leads = new Map<string, LeadRef>();
    for (const swarm of member) leads.set(swarm.id, await this.leadRef(swarm));
    for (const run of runs) {
      const fields: Partial<RunDto> = {};
      const swarm = led.find((candidate) => candidate.leadRunId === run.id);
      if (swarm) {
        fields.swarm = await this.views.runField(swarm, rows.get(swarm.id) ?? []);
        if (run.status === 'waiting_helpers' && swarm.waitingSince) {
          fields.helpersWait = { since: new Date(swarm.waitingSince).toISOString(), until: swarm.wakeUntil ?? 'all', helpers: swarm.wakeHelpers ?? [] };
        }
      }
      if (run.swarmId) {
        const row = (rows.get(run.swarmId) ?? []).find((candidate) => isRunOfHelper(candidate, run));
        const lead = leads.get(run.swarmId);
        if (row && lead) {
          fields.helper = {
            swarmId: run.swarmId,
            lead,
            scope: row.scope,
            combine: row.combine,
            slice: row.slice,
            attempt: Math.max(1, (row.runIds ?? []).indexOf(run.id) + 1),
          };
        }
      }
      if (Object.keys(fields).length) result.set(run.id, fields);
    }
    return result;
  }

  /** A swarm's lead as a helper's Run names it: a chat lead's chat never. */
  private async leadRef(swarm: Swarm): Promise<LeadRef> {
    const run = swarm.leadRunId ? await this.runRows.findOne({ where: { id: swarm.leadRunId }, select: { id: true, kind: true, taskId: true } }) : null;
    return {
      runId: swarm.leadRunId,
      connectionId: swarm.leadConnectionId,
      agent: { id: swarm.leadAgent.id, name: swarm.leadAgent.name },
      kind: run ? (run.kind === 'task' ? 'task' : 'chat') : 'local',
      taskId: run?.kind === 'task' ? run.taskId : null,
    };
  }

  // --- leads, swarms and trees ---------------------------------------------------------------------

  /** The lead of a call, as of now. A run's must still be at work. */
  private async leadOf(caller: HelperCaller): Promise<Lead> {
    if (caller.kind === 'run') {
      const run = await this.runRows.findOneBy({ id: caller.run.id });
      if (!run || !isGoingStatus(run.status)) throw helperError('ended', 'This run has ended.');
      return {
        workspaceId: run.workspaceId,
        actor: caller.actor,
        personId: run.startedBy,
        personName: displayName(caller.actor),
        agent: { id: run.agent.id, name: run.agent.name },
        run,
        kind: run.kind === 'task' && run.taskId ? 'task' : 'chat',
        connectionId: null,
        keyId: null,
        mode: run.mode ?? DEFAULT_RUN_MODE,
        rootRunId: run.rootRunId ?? run.id,
        treeKey: `run:${run.rootRunId ?? run.id}`,
        routine: run.routineId && run.firingId ? { routineId: run.routineId, firingId: run.firingId } : null,
      };
    }
    const workspaceId = caller.actor.activeWorkspaceId;
    if (!workspaceId) throw invalid('This connection has no workspace.');
    await this.access.membership(caller.actor, workspaceId);
    return {
      workspaceId,
      actor: caller.actor,
      personId: caller.actor.userId,
      personName: displayName(caller.actor),
      agent: caller.agent,
      run: null,
      kind: 'local',
      connectionId: caller.connectionId,
      keyId: caller.keyId,
      mode: caller.actor.connection?.mode ?? DEFAULT_RUN_MODE,
      rootRunId: null,
      treeKey: `local:${caller.connectionId ?? caller.keyId ?? caller.actor.userId}`,
      routine: null,
    };
  }

  /** The lead of a swarm, rebuilt to start its pending helpers when no call is going (a helper's end, the sweep). */
  private async leadOfSwarm(swarm: Swarm): Promise<Lead> {
    const user: Array<{ id: string; name: string; email: string; image: string | null }> = await this.dataSource.query(`SELECT "id", "name", "email", "image" FROM "users" WHERE "id" = $1`, [swarm.personId]);
    const person = user[0];
    if (!person) throw notFound('The person these agents work for is gone.');
    const run = swarm.leadRunId ? await this.runRows.findOneBy({ id: swarm.leadRunId }) : null;
    const actor: Actor = {
      userId: person.id,
      name: person.name,
      email: person.email,
      image: person.image,
      apiKey: { id: run ? `run:${run.id}` : (swarm.leadKeyId ?? swarm.leadConnectionId ?? swarm.id), name: swarm.leadAgent.name, workspaceId: swarm.workspaceId },
      activeWorkspaceId: swarm.workspaceId,
      ...(run ? { run: { id: run.id, agent: swarm.leadAgent, expiresAt: new Date(Date.now() + 3_600_000), record: run } } : {}),
    };
    return {
      workspaceId: swarm.workspaceId,
      actor,
      personId: person.id,
      personName: displayName(person),
      agent: swarm.leadAgent,
      run,
      kind: run ? (run.kind === 'task' && run.taskId ? 'task' : 'chat') : 'local',
      connectionId: swarm.leadConnectionId,
      keyId: swarm.leadKeyId,
      mode: run?.mode ?? DEFAULT_RUN_MODE,
      rootRunId: swarm.rootRunId,
      treeKey: treeKeyOf(swarm),
      routine: run?.routineId && run.firingId ? { routineId: run.routineId, firingId: run.firingId } : null,
    };
  }

  /** The caller's swarm: a run's own, or a local agent's by `swarm`. `required`: `not_found` when there is none. */
  private async swarmOf(caller: HelperCaller, swarmId: string | undefined, options: { required: boolean }): Promise<Swarm | null> {
    let swarm: Swarm | null = null;
    if (caller.kind === 'run') {
      swarm = await this.swarms.findOneBy({ leadRunId: caller.run.id });
    } else if (swarmId) {
      const found = isUuid(swarmId) ? await this.swarms.findOneBy({ id: swarmId }) : null;
      const mine =
        found &&
        found.personId === caller.actor.userId &&
        !found.leadRunId &&
        ((caller.connectionId && found.leadConnectionId === caller.connectionId) || (caller.keyId && found.leadKeyId === caller.keyId));
      swarm = mine ? found : null;
      if (!swarm) throw helperError('not_found', "That swarm isn't one of yours.");
    }
    if (!swarm && options.required) throw helperError('not_found', caller.kind === 'run' ? 'This run started no helpers.' : 'Name the swarm with swarm.');
    return swarm;
  }

  /** One of the caller's helpers, by its task's ID. */
  private async helperOfCaller(caller: HelperCaller, helper: string): Promise<{ swarm: Swarm; row: SwarmHelper }> {
    const id = typeof helper === 'string' ? (parseTaskId(helper)?.id ?? helper.trim().toUpperCase()) : '';
    let swarms: Swarm[];
    if (caller.kind === 'run') {
      swarms = await this.swarms.findBy({ leadRunId: caller.run.id });
    } else {
      swarms = await this.swarms.find({
        where: [
          ...(caller.connectionId ? [{ leadConnectionId: caller.connectionId, personId: caller.actor.userId }] : []),
          ...(caller.keyId ? [{ leadKeyId: caller.keyId, personId: caller.actor.userId }] : []),
        ],
      });
    }
    const rows = swarms.length ? await this.helpers.find({ where: { swarmId: In(swarms.map((swarm) => swarm.id)), taskId: id } }) : [];
    const row = rows[0];
    if (!row) throw helperError('not_found', `${helper} isn't one of your helpers.`);
    return { swarm: swarms.find((swarm) => swarm.id === row.swarmId)!, row };
  }

  /** A swarm a person may see: its person's, or one whose lead run they can see. 404 otherwise. */
  private async swarmFor(actor: Actor, swarmId: string): Promise<Swarm> {
    const swarm = isUuid(swarmId) ? await this.swarms.findOneBy({ id: swarmId }) : null;
    if (!swarm) throw notFound('Not found.');
    await this.access.membership(actor, swarm.workspaceId).catch(() => {
      throw notFound('Not found.');
    });
    if (swarm.personId === actor.userId) return swarm;
    if (!swarm.leadRunId) throw notFound('Not found.');
    await this.runs.findForActor(actor, swarm.leadRunId, 'see');
    return swarm;
  }

  /** Rows as one reader sees them: `{ hidden: true, team }` for a helper whose task they can't see. */
  private async shownTo(actor: Actor, swarm: Swarm, rows: readonly SwarmHelper[], views: readonly HelperView[], states: HelperState[] | null): Promise<Array<HelperView | HiddenHelper>> {
    const shown: Array<HelperView | HiddenHelper> = [];
    for (const [index, row] of rows.entries()) {
      const view = views[index]!;
      if (states && !states.includes(view.state)) continue;
      const visible = swarm.personId === actor.userId || (await this.tasks.canSeeRuns(actor, swarm.workspaceId, row.taskId));
      shown.push(visible ? view : { hidden: true, team: view.task.team });
    }
    return shown;
  }

  /** Helper runs a tree started, retries and follow-ups included, plus those waiting to start. */
  private async treeRuns(lead: Lead, swarm: Swarm | null): Promise<number> {
    const rows: Array<{ count: number }> = await this.dataSource.query(
      `SELECT COALESCE(sum(GREATEST(h."attempts", CASE WHEN h."state" = 'pending' THEN h."attempts" + 1 ELSE 0 END)), 0)::int AS "count"
       FROM "swarm_helpers" h JOIN "swarms" s ON s."id" = h."swarm_id"
       WHERE ${lead.rootRunId ? `s."root_run_id" = $1` : `s."id" = $1`}`,
      [lead.rootRunId ?? swarm?.id ?? '00000000-0000-0000-0000-000000000000'],
    );
    return rows[0]?.count ?? 0;
  }

  private limitTotal(limits: SwarmLimits): AppError {
    return helperError('limit_total', `This lead's agents reached the workspace's most for one lead: ${limits.maxPerLead} runs.`, { maxPerLead: limits.maxPerLead });
  }

  /** The scopes of helpers still going in the same tree. */
  private async goingScopes(lead: Lead, swarm: Swarm | null): Promise<Array<{ helper: string; scope: HelperScope }>> {
    if (!lead.rootRunId && !swarm) return [];
    const rows = await this.helpers
      .createQueryBuilder('h')
      .innerJoin(Swarm, 's', 's.id = h.swarmId')
      .where(lead.rootRunId ? 's.rootRunId = :key' : 's.id = :key', { key: lead.rootRunId ?? swarm!.id })
      .andWhere('h.state IN (:...states)', { states: [...GOING_HELPER_STATES] })
      .getMany();
    return rows.map((row) => ({ helper: row.taskId, scope: row.scope }));
  }

  /** The repo folders mounted in a workspace: inside them, scopes may overlap. */
  private async repoFolders(workspaceId: string): Promise<string[]> {
    const rows: Array<{ path: string }> = await this.dataSource.query(
      `SELECT '/' || t."name" || '/' || m."subpath" AS "path" FROM "repo_mounts" m JOIN "teams" t ON t."id" = m."team_id" WHERE m."workspace_id" = $1`,
      [workspaceId],
    );
    return rows.map((row) => row.path);
  }

  /** A local agent's new pool: the call's, else the person's role cap for one run and 4 × the default minutes. */
  private async newPool(lead: Lead, asked: Partial<RunBudget> | undefined): Promise<SwarmPool> {
    const settings = await this.settings.resolved(lead.workspaceId);
    const { role } = await this.access.membership(lead.actor, lead.workspaceId);
    const cap = settings.runBudgetCaps[role];
    const budget: RunBudget = {
      maxCostCents: Math.max(1, Math.min(asked?.maxCostCents ?? cap, cap)),
      maxMinutes: Math.max(1, Math.min(asked?.maxMinutes ?? settings.defaultBudget.maxMinutes * LOCAL_POOL_MINUTES_TIMES, settings.defaultBudget.maxMinutes * LOCAL_POOL_MINUTES_TIMES)),
    };
    const zero = { costCents: 0, minutes: 0 };
    return { budget, own: zero, reserved: zero, ended: zero, left: { costCents: budget.maxCostCents, minutes: budget.maxMinutes } };
  }

  private async teamName(workspaceId: string, teamId: string): Promise<string> {
    const rows: Array<{ name: string }> = await this.dataSource.query(`SELECT "name" FROM "teams" WHERE "id" = $1 AND "workspace_id" = $2`, [teamId, workspaceId]);
    return rows[0]?.name ?? '';
  }

  private async workspaceName(lead: Lead): Promise<string> {
    return (await this.access.membership(lead.actor, lead.workspaceId)).workspace.name;
  }

  /**
   * Reserves slices from a lead run's pool, on its ledger row (contracts/spend.md, "Runs that start
   * runs"): the lead's own borrows since the check count too, so a call that no longer fits answers
   * `helper_budget`. A local agent's pool is its swarm's, which the check held them to.
   */
  private async reserve(lead: Lead, slices: readonly HelperSlice[]): Promise<void> {
    if (!lead.run) return;
    const reserved = await this.ledger.reserve(lead.run.id, sliceCents(slices));
    if (!reserved.reserved) {
      throw helperError('helper_budget', `This run has ${dollars(reserved.leftCents)} left for the agents it starts. Start fewer, or give each one less.`, {
        left: { costCents: reserved.leftCents },
      });
    }
  }

  /** One model call of a helper's last run's model, for a follow-up run's slice (contracts/spend.md, "Sizing holds"); null without a run. */
  /**
   * What a follow-up run on a helper that ended will be charged, as its last run was, in this month,
   * and one model call of that run's model; null without a run that spent money.
   */
  private async lastRunCharge(workspaceId: string, row: SwarmHelper): Promise<{ call: CallFloor; charge: RunCharge } | null> {
    const runId = row.runId ?? row.runIds.at(-1);
    if (!runId) return null;
    const rows: Array<{ model: RunModel | null; included: boolean | null; user_id: string | null; team_id: string | null; money: boolean | null }> = await this.dataSource.query(
      `SELECT r."model", s."included", s."user_id", s."team_id", s."money" FROM "runs" r LEFT JOIN "run_spend" s ON s."run_id" = r."id" WHERE r."id" = $1`,
      [runId],
    );
    const found = rows[0];
    if (!found?.model) return null;
    const call = { cents: await this.ledger.callFloor(workspaceId, found.model, { included: !!found.included }), model: found.model.id };
    if (!found.user_id || !found.money) return { call, charge: { userId: '', teamId: null, money: false, month: monthOf(new Date()) } };
    return { call, charge: { userId: found.user_id, teamId: found.team_id, money: true, month: monthOf(new Date()), included: !!found.included, parentRunId: null } };
  }

  /** Gives slices back to a lead run's pool, for helpers that never got a run. */
  private async unreserve(leadRunId: string | null, slices: readonly HelperSlice[]): Promise<void> {
    if (!leadRunId || !slices.length) return;
    await this.ledger.unreserve(leadRunId, sliceCents(slices));
  }

  /**
   * Starts in one tree take turns, across API instances: an advisory lock in a transaction of its own,
   * held while the call is checked and its helpers made (storage calls included), and let go when that
   * transaction ends, however the work ends. A call waits `TREE_LOCK_WAIT` at most for it; a caller has
   * at most `TREE_CALLS_PER_CALLER` such calls at work and this instance `TREE_CALLS_AT_ONCE`, the rest
   * turned away at once. Each answers `busy` (contracts/agent-swarms.md, "Errors"), so calls on one tree
   * never take the database's connections from other requests.
   */
  private async withTreeLock<T>(caller: HelperCaller, key: string, work: () => Promise<T>): Promise<T> {
    const mine = this.callerSlots.take(callerKey(caller));
    if (!mine) {
      throw helperError('busy', `You already have ${TREE_CALLS_PER_CALLER} calls starting or messaging helpers at work. Wait for their answers, then try again.`);
    }
    const ours = this.treeSlots.take('all');
    if (!ours) {
      mine();
      throw helperError('busy', 'Otterflo is starting other helpers right now. Try again in a few seconds.');
    }
    try {
      const runner = this.dataSource.createQueryRunner();
      await runner.connect();
      try {
        await runner.startTransaction();
        await runner.query(`SET LOCAL lock_timeout = '${TREE_LOCK_WAIT}'`);
        try {
          await runner.query('SELECT pg_advisory_xact_lock($1::int, hashtext($2))', [SWARM_LOCK, key]);
        } catch (error) {
          if (isLockTimeout(error)) throw helperError('busy', 'Another call is starting or messaging helpers in this tree. Try again in a few seconds.');
          throw error;
        }
        return await work();
      } finally {
        // The transaction holds the lock and nothing else: ending it lets the lock go.
        if (runner.isTransactionActive) await runner.rollbackTransaction().catch(() => undefined);
        await runner.release();
      }
    } finally {
      ours();
      mine();
    }
  }
}

/** What slices hold of money, in cents. */
const sliceCents = (slices: readonly HelperSlice[]): number => slices.reduce((sum, slice) => sum + Math.max(0, slice.maxCostCents), 0);

/** Postgres: a lock not had within `lock_timeout`. */
const LOCK_NOT_AVAILABLE = '55P03';

function isLockTimeout(error: unknown): boolean {
  const failed = error as { code?: unknown; driverError?: { code?: unknown } } | null;
  return (failed?.driverError?.code ?? failed?.code) === LOCK_NOT_AVAILABLE;
}

/** Who a helper tool's call is from, for its cap: a run, or a local agent's connection or key. */
function callerKey(caller: HelperCaller): string {
  if (caller.kind === 'run') return `run:${caller.run.id}`;
  if (caller.connectionId) return `connection:${caller.connectionId}`;
  if (caller.keyId) return `key:${caller.keyId}`;
  return `person:${caller.actor.userId}`;
}

/** A tree's key: its top lead run, or a local agent's swarm. */
function treeKeyOf(swarm: Pick<Swarm, 'rootRunId' | 'id'>): string {
  return swarm.rootRunId ? `run:${swarm.rootRunId}` : `swarm:${swarm.id}`;
}

/**
 * Where a swarm's helpers at work count against `maxAtOnce` (contracts/agent-swarms.md, "Limits"):
 * a run's whole tree, from its root lead; a local agent's connection, or its API key, over all its
 * swarms; else the swarm alone. `where` is over `s`, the swarms, with `$1` the `id`.
 */
function placesOf(swarm: Pick<Swarm, 'rootRunId' | 'id' | 'leadConnectionId' | 'leadKeyId'>): { key: string; where: string; id: string } {
  if (swarm.rootRunId) return { key: treeKeyOf(swarm), where: `s."root_run_id" = $1`, id: swarm.rootRunId };
  if (swarm.leadConnectionId) return { key: `connection:${swarm.leadConnectionId}`, where: `s."lead_connection_id" = $1`, id: swarm.leadConnectionId };
  if (swarm.leadKeyId) return { key: `key:${swarm.leadKeyId}`, where: `s."lead_key_id" = $1`, id: swarm.leadKeyId };
  return { key: treeKeyOf(swarm), where: `s."id" = $1`, id: swarm.id };
}

/** `?state=`: states separated by commas, or `going`. */
function parseStates(value: string | undefined): HelperState[] | null {
  const text = value?.trim();
  if (!text) return null;
  const states = new Set<HelperState>();
  for (const part of text.split(',').map((item) => item.trim())) {
    if (part === GOING_FILTER) for (const state of GOING_HELPER_STATES) states.add(state);
    else if ((HELPER_STATES as readonly string[]).includes(part)) states.add(part as HelperState);
    else throw invalid(`state must be going, or one or more of ${HELPER_STATES.join(', ')}.`);
  }
  return [...states];
}

/** A result with nothing in it: a helper that never ran, or couldn't start. */
function emptyResult(helper: string, status: 'failed' | 'stopped', error: string | null): HelperResult {
  return {
    helper,
    status,
    summary: null,
    error,
    changedFiles: [],
    conflicts: [],
    skipped: [],
    branches: [],
    pullRequests: [],
    usage: { costCents: 0, minutes: 0, inputTokens: 0, outputTokens: 0 },
    stoppedBy: null,
    planLimit: null,
  };
}

/** `helper.ended`'s result in short. */
function shortResult(result: HelperResult): { status: HelperResult['status']; summary: string | null; changedFiles: string[]; conflicts: string[] } {
  return { status: result.status, summary: result.summary ?? result.error, changedFiles: result.changedFiles, conflicts: result.conflicts.map((conflict) => conflict.path) };
}

/** A whole slice as spent: what a helper that moved with nothing left of it spent. */
function sliceAsSpentOf(slice: RunBudget): { costCents: number; minutes: number } {
  return { costCents: slice.maxCostCents, minutes: slice.maxMinutes };
}
