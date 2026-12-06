import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, In, type Repository } from 'typeorm';
import { isUuid } from '../../common/lib/ids.js';
import { billingOf } from '../../run-locations/lib/places.js';
import { CLOUD_NAME } from '../../run-locations/services/places.service.js';
import { RunLocationsService } from '../../run-locations/services/run-locations.service.js';
import { Run } from '../../runs/entities/run.entity.js';
import { isActiveStatus, type RunBudget, type RunFileChanges } from '../../runs/lib/run-types.js';
import { SandboxTimeService } from '../../sandbox-time/services/sandbox-time.service.js';
import { SwarmHelper } from '../entities/swarm-helper.entity.js';
import type { Swarm } from '../entities/swarm.entity.js';
import { type HelperWaitState, liveState } from '../lib/helper-state.js';
import { poolLeft, type PoolState, sliceAsSpent, sumSpent } from '../lib/slices.js';
import {
  type HelperPlace,
  type HelperReview,
  type HelperState,
  type HelperView,
  type HelperWaitingFor,
  isEndedHelper,
  isGoingHelper,
  NO_COUNTS,
  NO_SPEND,
  type RunSwarmField,
  type SwarmCounts,
  type SwarmSummary,
} from '../lib/swarm-types.js';

/** A lead's pool now, with what is left for new slices. */
export type SwarmPool = PoolState & { left: { costCents: number; minutes: number } };

interface RunRow {
  id: string;
  status: Run['status'];
  sandbox: Run['sandbox'];
  runner_id: string | null;
  started_at: Date | null;
  finished_at: Date | null;
  file_changes: RunFileChanges | null;
  started_by: string;
}

/** The newest version the person reviewed of each file, as Keep and Rewind recorded it. */
interface ReviewRow {
  node_id: string;
  version: number;
  decision: 'kept' | 'rewound';
}

/**
 * How a swarm reads (contracts/agent-swarms.md, "Helper"): its helpers in the contract's shape, from
 * their rows, their runs, their events and their cards, the lead's pool, and what waiting reads.
 * States come only from these records, never from an agent's text.
 */
@Injectable()
export class SwarmViewsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(SwarmHelper) private readonly helpers: Repository<SwarmHelper>,
    @InjectRepository(Run) private readonly runs: Repository<Run>,
    private readonly runLocations: RunLocationsService,
    private readonly sandboxTime: SandboxTimeService,
  ) {}

  /** A swarm's helpers, in the order they were started. */
  rowsOf(swarmId: string): Promise<SwarmHelper[]> {
    return this.helpers.find({ where: { swarmId }, order: { position: 'ASC' } });
  }

  /** The newest run of each helper, by run id. */
  async runsOf(helpers: readonly SwarmHelper[]): Promise<Map<string, RunRow>> {
    const ids = helpers.map((helper) => helper.runId).filter((id): id is string => !!id && isUuid(id));
    if (!ids.length) return new Map();
    const rows: RunRow[] = await this.dataSource.query(
      `SELECT "id", "status", "sandbox", "runner_id", "started_at", "finished_at", "file_changes", "started_by" FROM "runs" WHERE "id" = ANY($1::uuid[])`,
      [ids],
    );
    return new Map(rows.map((row) => [row.id, row]));
  }

  /** Each helper's state now (see liveState). */
  async states(helpers: readonly SwarmHelper[]): Promise<Map<string, HelperState>> {
    const runs = await this.runsOf(helpers);
    return new Map(helpers.map((helper) => [helper.id, liveState(helper.state, helper.runId ? (runs.get(helper.runId) ?? null) : null)]));
  }

  /** What waiting reads of each helper: its state now, and whether its lead has its result. */
  async waitStates(helpers: readonly SwarmHelper[]): Promise<HelperWaitState[]> {
    const states = await this.states(helpers);
    return helpers.map((helper) => ({
      helper: helper.taskId,
      state: states.get(helper.id) ?? helper.state,
      unread: isEndedHelper(helper.state) && !helper.resultReadAt,
    }));
  }

  /** The contract's Helper for each row, in order. `recent`: also its last 10 steps' titles. */
  async views(helpers: readonly SwarmHelper[]): Promise<HelperView[]> {
    if (!helpers.length) return [];
    const runs = await this.runsOf(helpers);
    const runIds = [...runs.keys()];
    const teamIds = [...new Set(helpers.map((helper) => helper.teamId).filter((id): id is string => !!id))];
    const [teams, progress, cards, places, reviews] = await Promise.all([
      teamIds.length
        ? this.dataSource.query(`SELECT "id", "name" FROM "teams" WHERE "id" = ANY($1::uuid[])`, [teamIds]).then((rows: Array<{ id: string; name: string }>) => new Map(rows.map((row) => [row.id, row.name])))
        : Promise.resolve(new Map<string, string>()),
      this.progressOf(runIds),
      this.cardsOf(runIds),
      this.runLocations.fieldsFor(
        [...runs.values()].map((run) => ({ id: run.id, sandbox: run.sandbox, runnerId: run.runner_id })),
      ),
      this.reviewsOf(helpers, runs),
    ]);
    return helpers.map((helper) => {
      const run = helper.runId ? (runs.get(helper.runId) ?? null) : null;
      const state = liveState(helper.state, run);
      const location = run ? places.get(run.id)?.location : null;
      const step = run ? progress.get(run.id) : undefined;
      const card = run ? cards.get(run.id) : undefined;
      return {
        helper: helper.taskId,
        task: { id: helper.taskId, title: helper.title, path: helper.taskPath, team: (helper.teamId && teams.get(helper.teamId)) || '' },
        state,
        run: run
          ? {
              id: run.id,
              status: run.status,
              attempt: helper.attempts,
              startedAt: run.started_at ? new Date(run.started_at).toISOString() : null,
              finishedAt: run.finished_at ? new Date(run.finished_at).toISOString() : null,
            }
          : null,
        agent: { id: helper.agent.id, name: helper.agent.name },
        model: helper.model ? { provider: helper.model.provider, id: helper.model.id } : null,
        mode: helper.mode,
        where: location ? { where: location.where, name: location.name, billing: { ...location.billing } } : this.askedPlace(helper),
        scope: { write: [...helper.scope.write], shared: [...helper.scope.shared] },
        combine: helper.combine,
        slice: { maxCostCents: helper.slice.maxCostCents, maxMinutes: helper.slice.maxMinutes },
        spent: { costCents: Math.round(helper.spent?.costCents ?? 0), minutes: helper.spent?.minutes ?? 0 },
        progress: { steps: step?.steps ?? 0, lastStep: step?.lastStep ?? null, lastEventAt: step?.lastEventAt ?? null },
        waitingFor: waitingFor(state, card),
        review: state === 'finished' ? (reviews.get(helper.id) ?? null) : null,
      };
    });
  }

  /** A helper's last 10 steps' titles with their times, newest last. */
  async recentSteps(runId: string | null): Promise<Array<{ title: string; at: string }>> {
    if (!runId || !isUuid(runId)) return [];
    const rows: Array<{ title: string | null; created_at: Date }> = await this.dataSource.query(
      `SELECT "data"->>'title' AS "title", "created_at" FROM "run_events" WHERE "run_id" = $1 AND "type" = 'step.started' ORDER BY "seq" DESC LIMIT 10`,
      [runId],
    );
    return rows.reverse().map((row) => ({ title: row.title ?? '', at: new Date(row.created_at).toISOString() }));
  }

  /** Where a helper waiting for a place will go: its lead's own Mac or cloud machine for a plan helper, else what the call asked. */
  private askedPlace(helper: Pick<SwarmHelper, 'where' | 'plan'>): HelperPlace {
    if (helper.plan) return { where: helper.plan.where, name: helper.plan.name, billing: billingOf(helper.plan.where === 'machine' ? 'machine' : 'mac') };
    const where = helper.where;
    if (where.startsWith('runner:')) return { where, name: 'A runner', billing: billingOf('runner') };
    return { where: 'cloud', name: CLOUD_NAME, billing: billingOf('cloud', { sandboxTime: this.sandboxTime.on }) };
  }

  /** Each run's steps so far, its last step's title, and its last event's time. */
  private async progressOf(runIds: string[]): Promise<Map<string, { steps: number; lastStep: string | null; lastEventAt: string | null }>> {
    if (!runIds.length) return new Map();
    const rows: Array<{ run_id: string; steps: number; last_step: string | null; last_event_at: Date | null }> = await this.dataSource.query(
      `SELECT r."id" AS "run_id",
         (SELECT count(*)::int FROM "run_events" e WHERE e."run_id" = r."id" AND e."type" = 'step.started') AS "steps",
         (SELECT e."data"->>'title' FROM "run_events" e WHERE e."run_id" = r."id" AND e."type" = 'step.started' ORDER BY e."seq" DESC LIMIT 1) AS "last_step",
         (SELECT max(e."created_at") FROM "run_events" e WHERE e."run_id" = r."id") AS "last_event_at"
       FROM "runs" r WHERE r."id" = ANY($1::uuid[])`,
      [runIds],
    );
    return new Map(
      rows.map((row) => [row.run_id, { steps: Number(row.steps ?? 0), lastStep: row.last_step ?? null, lastEventAt: row.last_event_at ? new Date(row.last_event_at).toISOString() : null }]),
    );
  }

  /** The tool of each run's oldest card waiting for its person. A helper's summary names the tool, never the card. */
  private async cardsOf(runIds: string[]): Promise<Map<string, string>> {
    if (!runIds.length) return new Map();
    const rows: Array<{ run_id: string; tool: string }> = await this.dataSource.query(
      `SELECT DISTINCT ON ("run_id") "run_id", "tool" FROM "approvals" WHERE "run_id" = ANY($1::uuid[]) AND "status" = 'pending' ORDER BY "run_id", "created_at"`,
      [runIds],
    );
    return new Map(rows.map((row) => [row.run_id, row.tool]));
  }

  /** What is left to review of each finished helper: its run's files, and what its person kept or rewound. */
  private async reviewsOf(helpers: readonly SwarmHelper[], runs: Map<string, RunRow>): Promise<Map<string, HelperReview>> {
    const result = new Map<string, HelperReview>();
    const finished = helpers.filter((helper) => helper.state === 'finished' && helper.runId && runs.get(helper.runId));
    if (!finished.length) return result;
    const nodeIds = [...new Set(finished.flatMap((helper) => runs.get(helper.runId!)!.file_changes?.files.map((file) => file.nodeId) ?? []))].filter(isUuid);
    const person = runs.get(finished[0]!.runId!)!.started_by;
    const rows: ReviewRow[] = nodeIds.length
      ? await this.dataSource.query(`SELECT "node_id", "version", "decision" FROM "file_reviews" WHERE "user_id" = $1 AND "node_id" = ANY($2::uuid[])`, [person, nodeIds])
      : [];
    const reviewed = new Map(rows.map((row) => [row.node_id, row]));
    for (const helper of finished) {
      const changes = runs.get(helper.runId!)!.file_changes;
      const files = changes?.files ?? [];
      let kept = 0;
      let rewound = 0;
      for (const file of files) {
        const review = reviewed.get(file.nodeId);
        if (!review || review.version < file.version) continue;
        if (review.decision === 'kept') kept += 1;
        else rewound += 1;
      }
      result.set(helper.id, { files: files.length, kept, rewound, lines: { added: changes?.added ?? 0, removed: changes?.removed ?? 0 }, pullRequest: null });
    }
    return result;
  }

  /** Helpers by state, for a lead's Run. */
  async counts(helpers: readonly SwarmHelper[]): Promise<SwarmCounts> {
    const states = await this.states(helpers);
    const counts: SwarmCounts = { ...NO_COUNTS };
    for (const state of states.values()) {
      if (state === 'needs_person') counts.needsPerson += 1;
      else counts[state] += 1;
    }
    return counts;
  }

  /**
   * A lead's pool now: its budget (a run's, or a local agent's pool), its own spend (what it spent or
   * holds borrowed, and its working minutes so far), the slices of helpers going and what ended ones
   * spent.
   */
  async pool(swarm: Swarm, helpers: readonly SwarmHelper[], now = new Date()): Promise<SwarmPool> {
    const lead = swarm.leadRunId ? await this.runs.findOneBy({ id: swarm.leadRunId }) : null;
    const budget: RunBudget = lead ? { ...lead.budget } : { ...(swarm.pool ?? { maxCostCents: 0, maxMinutes: 0 }) };
    const own = lead ? await this.ownSpend(lead, now) : { ...NO_SPEND };
    const reserved = sumSpent(helpers.filter((helper) => !isEndedHelper(helper.state)).map((helper) => sliceAsSpent(helper.slice)));
    const ended = sumSpent(helpers.map((helper) => helper.spent ?? NO_SPEND));
    const state: PoolState = { budget, own, reserved, ended };
    return { ...state, left: poolLeft(state) };
  }

  /**
   * A lead run's own spend so far: the money it spent or holds borrowed (the ledger's), and its
   * working minutes: its turns' reports, plus the whole minutes of the turn it is in now (counted
   * from when it started, time on cards included). The runner holds it to its own budget besides.
   */
  async ownSpend(lead: Run, now = new Date()): Promise<{ costCents: number; minutes: number }> {
    const rows: Array<{ spent_cents: string; held_cents: string }> = await this.dataSource.query(
      `SELECT "spent_cents", "held_cents" FROM "run_spend" WHERE "run_id" = $1`,
      [lead.id],
    );
    const ledger = rows[0] ? Number(rows[0].spent_cents) + Number(rows[0].held_cents) : 0;
    const costCents = Math.max(lead.usage?.costCents ?? 0, ledger);
    const reported = (lead.turnEnded?.workingSeconds ?? 0) / 60;
    let current = 0;
    if (isActiveStatus(lead.status) && lead.startedAt) {
      const since = Math.max(
        new Date(lead.startedAt).getTime(),
        lead.wokenAt ? new Date(lead.wokenAt).getTime() : 0,
        lead.turnEnded?.answer.next === 'prompt' ? new Date(lead.turnEnded.at).getTime() : 0,
      );
      current = Math.max(0, now.getTime() - since) / 60_000;
    }
    return { costCents, minutes: Math.ceil(reported) + Math.floor(current) };
  }

  /** The swarm as the tools and lists show it. */
  async summary(swarm: Swarm, helpers: readonly SwarmHelper[]): Promise<SwarmSummary> {
    const [pool, states] = await Promise.all([this.pool(swarm, helpers), this.states(helpers)]);
    const all = [...states.values()];
    return {
      id: swarm.id,
      left: pool.left,
      going: all.filter((state) => isGoingHelper(state) && state !== 'pending').length,
      pending: all.filter((state) => state === 'pending').length,
      total: helpers.length,
      limits: { maxPerLead: swarm.limits.maxPerLead, maxAtOnce: swarm.limits.maxAtOnce, maxDepth: swarm.limits.maxDepth },
    };
  }

  /** A lead's Run's `swarm` field. */
  async runField(swarm: Swarm, helpers: readonly SwarmHelper[]): Promise<RunSwarmField> {
    const reserved = sumSpent(helpers.filter((helper) => !isEndedHelper(helper.state)).map((helper) => sliceAsSpent(helper.slice)));
    const spent = sumSpent(helpers.map((helper) => helper.spent ?? NO_SPEND));
    return {
      id: swarm.id,
      counts: await this.counts(helpers),
      reservedCents: Math.round(reserved.costCents),
      reservedMinutes: reserved.minutes,
      spentCents: Math.round(spent.costCents),
      spentMinutes: spent.minutes,
    };
  }

  /** Every helper row of these swarms, by swarm. */
  async rowsOfMany(swarmIds: readonly string[]): Promise<Map<string, SwarmHelper[]>> {
    const result = new Map<string, SwarmHelper[]>();
    if (!swarmIds.length) return result;
    const rows = await this.helpers.find({ where: { swarmId: In([...swarmIds]) }, order: { position: 'ASC' } });
    for (const row of rows) result.set(row.swarmId, [...(result.get(row.swarmId) ?? []), row]);
    return result;
  }
}

/** What a going helper waits for: its person's card, or a place. */
function waitingFor(state: HelperState, cardTool: string | undefined): HelperWaitingFor | null {
  if (state === 'pending') return { kind: 'slot' };
  if (state === 'needs_person' && cardTool) return { kind: 'approval', tool: cardTool };
  return null;
}
