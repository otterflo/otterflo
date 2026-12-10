import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AgentAvailabilityService } from '../../../agent-settings/services/agent-availability.service.js';
import { AUTO_MODEL } from '../../../model-providers/lib/routing-catalog.js';
import { AgentSettingsService } from '../../../agent-settings/services/agent-settings.service.js';
import type { Actor } from '../../../auth/lib/actor.js';
import { cloudModel } from '../../../mac-runs/lib/finish-in-cloud.js';
import { ModelProvidersService } from '../../../model-providers/services/model-providers.service.js';
import { RedisService } from '../../../redis/services/redis.service.js';
import type { Run } from '../../../runs/entities/run.entity.js';
import type { RunModel, RunWhere } from '../../../runs/lib/run-types.js';
import { RunsService } from '../../../runs/services/runs.service.js';
import { SessionsService } from '../../../sessions/services/sessions.service.js';
import { LedgerService } from '../../../spend/services/ledger.service.js';
import { readRunLocationEnv } from '../../lib/run-location-env.js';
import { type Place } from '../../lib/places.js';
import { placesForPlan } from '../../../plans/lib/plan-words.js';
import { awayReason, type FallbackReason, locationOf, type Placement, type RunFallback, type RunLocation, type RunWaiting, walk, whenAwayAction } from '../../lib/placement.js';
import { awaySeconds, presence, repoRunsOf, RUNNER_PLACE_COLUMNS, runnerPlace, type RunnerPlaceRow } from '../../lib/runner-rows.js';
import { type PlaceAsker, PlacesService } from '../../services/places.service.js';
import { RunLocationSettingsService } from '../../services/run-location-settings.service.js';
import { otterfloOrder, RunLocationsService } from '../../services/run-locations.service.js';
import { RunMovesService } from './run-moves.service.js';
import { RunOrdersService } from '../../services/run-orders.service.js';

const SWEEP_EVERY_MS = 15_000;
export const SWEEP_LOCK_KEY = 'otterflo:run-locations:sweep';
const BATCH = 50;

interface SweptRow {
  run_id: string;
  workspace_id: string;
  user_id: string;
  personal: boolean;
  reroutes: number;
  location: RunLocation;
  waiting: RunWaiting | null;
  kept_waiting_at: Date | null;
  agent: { id: string; name: string; harness: string };
  runner: RunnerPlaceRow;
  /** `planning` for a run that plans first and whose plan isn't approved: it is never placed where plan first can't run. */
  plan_status: string | null;
}

/** What one sweep did. */
export interface SweepResult {
  rerouted: string[];
  moved: string[];
  waiting: string[];
  back: string[];
}

/**
 * Placing again (contracts/run-locations.md, "Before it starts: rerouting" and "While it works:
 * moving"). Every 15 seconds, on one API instance at a time (a Redis lock):
 *
 * - a run started with `auto` that its Mac or server didn't claim within CLAIM_WITHIN_SECONDS
 *   while that place is away is placed again from the next place in the order, keeping its id
 *   (at most MAX_REROUTES times; then it waits where it is);
 * - a working run whose Mac or server has been away for the person's `moveAfterSeconds` follows
 *   their `whenAway`: it moves (a Mac run with repo changes asks instead), asks, or waits;
 * - a run whose place came back stops waiting.
 *
 * Only runs with a placement are swept: placing records one at every start (the hooks).
 */
@Injectable()
export class RunReroutesService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(RunReroutesService.name);
  private timer: NodeJS.Timeout | null = null;
  private readonly env = readRunLocationEnv();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly redis: RedisService,
    private readonly runs: RunsService,
    private readonly ledger: LedgerService,
    private readonly sessions: SessionsService,
    private readonly places: PlacesService,
    private readonly orders: RunOrdersService,
    private readonly settings: RunLocationSettingsService,
    private readonly locations: RunLocationsService,
    private readonly moves: RunMovesService,
    private readonly availability: AgentAvailabilityService,
    private readonly agentSettings: AgentSettingsService,
    private readonly providers: ModelProvidersService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      void this.sweepOnce().catch((error: unknown) => this.logger.warn(`Sweeping placed runs: ${String(error)}`));
    }, SWEEP_EVERY_MS);
    this.timer.unref();
  }

  beforeApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async sweepOnce(): Promise<void> {
    const locked = await this.redis.client.set(SWEEP_LOCK_KEY, '1', 'PX', SWEEP_EVERY_MS - 1_000, 'NX');
    if (locked) await this.sweep();
  }

  async sweep(now = Date.now()): Promise<SweepResult> {
    const result: SweepResult = { rerouted: [], moved: [], waiting: [], back: [] };
    for (const row of await this.unclaimed()) {
      try {
        const outcome = await this.rerouteOne(row, now);
        if (outcome === 'rerouted') result.rerouted.push(row.run_id);
        else if (outcome === 'waiting') result.waiting.push(row.run_id);
      } catch (error) {
        this.logger.warn(`Run ${row.run_id}: not rerouted: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    for (const row of await this.working()) {
      try {
        const outcome = await this.whileAway(row, now);
        if (outcome === 'moved') result.moved.push(row.run_id);
        else if (outcome === 'waiting') result.waiting.push(row.run_id);
      } catch (error) {
        this.logger.warn(`Run ${row.run_id}: not moved: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    result.back = await this.cameBack(now);
    return result;
  }

  // --- before it starts -----------------------------------------------------------------------

  /** Runs placed by `auto` on a Mac or a server, queued and unclaimed past CLAIM_WITHIN_SECONDS. */
  private unclaimed(): Promise<SweptRow[]> {
    return this.rows(
      `p."auto" AND p."kept_waiting_at" IS NULL AND r."status" = 'queued' AND r."claimed_at" IS NULL AND p."reroutes" < $1 AND p."placed_at" < now() - make_interval(secs => $2)`,
      [this.env.maxReroutes, this.env.claimWithinSeconds],
    );
  }

  private async rerouteOne(row: SweptRow, now: number): Promise<'rerouted' | 'waiting' | 'stays'> {
    const agent = { name: row.agent.name, harness: row.agent.harness, runnable: true };
    const current = runnerPlace(row.runner, agent, { busy: false, off: null, now });
    if (current.state !== 'asleep' && current.state !== 'offline' && current.state !== 'signed_out') return 'stays';
    const decision = await this.decide(row, current, awayReason(current.state));
    if (!decision) return 'stays';
    if (decision.action === 'wait') return (await this.setWaiting(row, decision)) ? 'waiting' : 'stays';
    if (decision.action !== 'place') return 'stays';
    return (await this.reroute(row, decision.place, { ...decision.fallback!, at: new Date(now).toISOString() })) ? 'rerouted' : 'stays';
  }

  /**
   * Places a queued run again, keeping its id: prepares it for the new place as a start would (its
   * sandbox, model, budget, money and session), withdraws it from the old place in the same step
   * (a late claim there finds nothing), queues it at the new one, and adds `run.rerouted`.
   */
  private async reroute(row: SweptRow, to: Place, fallback: RunFallback): Promise<boolean> {
    const run = await this.runs.byId(row.run_id);
    if (!run || run.status !== 'queued' || run.claimedAt || run.finishedAt) return false;
    const person = await this.personOf(row.user_id, row.workspace_id);
    if (!person) return false;
    const where = (to.kind === 'cloud' ? null : to.where) as RunWhere | null;
    const prepared = await this.runs.prepare({
      workspaceId: run.workspaceId,
      kind: run.kind,
      startedBy: person,
      instruction: run.instruction,
      agent: run.agent.id,
      // A run on Auto stays on Auto, at its effort: its table is built again for the new place
      // (its providers there, one cloud token's worth), never kept from the old one (contracts/model-routing.md).
      model: run.routing && to.kind !== 'mac' && to.kind !== 'server' ? { ...AUTO_MODEL } : await this.modelFor(run, to),
      effort: run.effort,
      budget: run.budget,
      chatId: run.chatId,
      messageId: run.messageId,
      taskId: run.taskId,
      mode: run.mode,
      // Placed again as it started: a run that plans first is refused where plan first can't run.
      planFirst: run.planStatus === 'planning',
      // Ask stays with the run's row; named here so the check is the start's own.
      permissionMode: run.permissionMode,
      where,
      routine: run.routineId && run.firingId ? { routineId: run.routineId, firingId: run.firingId } : null,
      fixesCheck: run.fixesCheck,
      writeScope: run.writeScope,
    });
    const moved = await this.dataSource.transaction(async (tx) => {
      const updated: unknown[] = await tx.query(
        `UPDATE "runs" SET "runner_id" = $2, "sandbox" = $3, "model" = $4, "budget" = $5, "agent" = $6, "effort" = $8, "routing" = $9, "updated_at" = now()
         WHERE "id" = $1 AND "status" = 'queued' AND "claimed_at" IS NULL AND "finished_at" IS NULL AND "runner_id" IS NOT DISTINCT FROM $7 RETURNING "id"`,
        [
          run.id,
          prepared.runnerId,
          JSON.stringify(prepared.sandbox),
          JSON.stringify(prepared.model),
          JSON.stringify(prepared.budget),
          JSON.stringify(prepared.agent),
          run.runnerId,
          prepared.effort,
          prepared.routing ? JSON.stringify(prepared.routing) : null,
        ],
      );
      if (!(Array.isArray(updated[0]) ? (updated[0] as unknown[]) : updated).length) return null;
      // Nothing was borrowed yet (it was never claimed): who it charges is made again for the new place.
      await tx.query(`DELETE FROM "run_spend" WHERE "run_id" = $1 AND "settled_at" IS NULL`, [run.id]);
      await this.ledger.record(run.id, run.workspaceId, prepared.charge, prepared.budget.maxCostCents, tx);
      const next = {
        ...run,
        runnerId: prepared.runnerId,
        sandbox: prepared.sandbox,
        model: prepared.model,
        effort: prepared.effort,
        routing: prepared.routing,
        budget: prepared.budget,
        agent: prepared.agent,
      } as Run;
      await this.sessions.attach(next, tx);
      await tx.query(
        `UPDATE "run_placements" SET "location" = $2, "fallback" = $3, "waiting" = NULL, "ask" = false, "kept_waiting_at" = NULL,
           "reroutes" = "reroutes" + 1, "placed_at" = now(), "updated_at" = now() WHERE "run_id" = $1`,
        [run.id, JSON.stringify(locationOf(to)), JSON.stringify(fallback)],
      );
      return next;
    });
    if (!moved) return false;
    await this.runs.enqueue(moved);
    // `to` is the run's whole location, and `allowedBy` and `at` come along, so a client redraws its note from the event alone.
    await this.locations.event(run.id, 'run.rerouted', {
      from: fallback.from,
      to: locationOf(to),
      reason: fallback.reason,
      billingChanged: fallback.billingChanged,
      allowedBy: fallback.allowedBy,
      at: fallback.at,
    });
    return true;
  }

  // --- while it works -------------------------------------------------------------------------

  /** Working runs (not waiting for an approval) on a person's Mac or server, unless the person said Keep waiting. */
  private working(): Promise<SweptRow[]> {
    return this.rows(`p."personal" AND p."kept_waiting_at" IS NULL AND r."status" = 'running' AND r."claimed_at" IS NOT NULL AND n."kind" IN ('mac', 'server')`, []);
  }

  private async whileAway(row: SweptRow, now: number): Promise<'moved' | 'waiting' | 'stays'> {
    const away = awaySeconds(row.runner, now);
    if (!away) return 'stays';
    const order = await this.orders.valueFor(row.workspace_id, row.user_id);
    if (away < order.moveAfterSeconds) return 'stays';
    const current = runnerPlace(row.runner, { name: row.agent.name, harness: row.agent.harness, runnable: true }, { busy: false, off: null, now });
    const reason: FallbackReason = presence(row.runner, now) === 'asleep' ? 'asleep' : 'offline';
    const action = whenAwayAction(order.whenAway, repoRunsOf(row.runner.serves).includes(row.run_id));
    // Asked or waiting already: only a move tries again, in case a free place came up since.
    if (row.waiting && action !== 'move') return 'stays';
    const decision = await this.decide(row, current, reason, action === 'move' ? order.whenItCosts : 'wait');
    if (!decision) return 'stays';
    if (action === 'move' && decision.action === 'place') {
      const person = await this.personOf(row.user_id, row.workspace_id);
      if (!person) return 'stays';
      await this.moves.move(person, row.run_id, decision.place.where, { allowedBy: decision.costs ? 'setting' : null });
      return 'moved';
    }
    // Ask, wait, or a move with nowhere free to go: it waits, with what could take it now.
    const offers =
      decision.action === 'place' ? [{ where: decision.place.where, name: decision.place.name, billing: decision.place.billing, costs: decision.costs }] : decision.action === 'wait' ? decision.offers : [];
    const ask = action !== 'wait' && offers.length > 0;
    if (row.waiting && row.waiting.reason === reason && JSON.stringify(row.waiting.offers) === JSON.stringify(offers)) return 'stays';
    const waiting: RunWaiting = { for: { where: current.where, name: current.name }, since: row.waiting?.since ?? new Date(now).toISOString(), reason, offers };
    await this.dataSource.query(`UPDATE "run_placements" SET "waiting" = $2, "ask" = $3, "kept_waiting_at" = NULL, "updated_at" = now() WHERE "run_id" = $1`, [
      row.run_id,
      JSON.stringify(waiting),
      ask,
    ]);
    await this.locations.event(row.run_id, 'run.waiting', { for: waiting.for, since: waiting.since, reason, offers });
    return 'waiting';
  }

  /** Runs that waited for a place that is back: their card goes. */
  private async cameBack(now: number): Promise<string[]> {
    const rows = await this.rows(`p."waiting" IS NOT NULL`, []);
    const back = rows.filter((row) => presence(row.runner, now) === 'here').map((row) => row.run_id);
    if (back.length) {
      await this.dataSource.query(`UPDATE "run_placements" SET "waiting" = NULL, "ask" = false, "updated_at" = now() WHERE "run_id" = ANY($1::uuid[])`, [back]);
    }
    return back;
  }

  // --- shared ---------------------------------------------------------------------------------

  /** The walk from the run's current, away place, by the person's order or the workspace's `otterfloStarts`. */
  private async decide(row: SweptRow, current: Place, reason: FallbackReason, whenItCosts?: 'wait' | 'ask' | 'allow'): Promise<Placement | null> {
    const settings = await this.settings.of(row.workspace_id);
    const workspace: Array<{ name: string }> = await this.dataSource.query(`SELECT "name" FROM "workspaces" WHERE "id" = $1`, [row.workspace_id]);
    const membership: Array<{ role: string }> = await this.dataSource.query(`SELECT "role" FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = $2`, [
      row.workspace_id,
      row.user_id,
    ]);
    if (!membership[0]) return null;
    const role = /owner/.test(membership[0].role) ? 'owner' : /admin/.test(membership[0].role) ? 'admin' : 'member';
    const asker: PlaceAsker = { workspaceId: row.workspace_id, workspaceName: workspace[0]?.name ?? '', userId: row.user_id, role, personal: row.personal };
    const agent = await this.availability.find(row.agent.id);
    if (!agent?.harness) return null;
    // A run that plans first goes only where plan first runs (contracts/agent-runs.md, "Plan first").
    const planFirst = row.plan_status === 'planning';
    if (!row.personal) {
      const { places, overage } = await this.places.fill({ ...asker, role: 'admin' }, settings, otterfloOrder(settings), agent.id);
      return walk({ places: placesForPlan(places, planFirst), harness: agent.harness, whenItCosts: 'allow', keysFallback: 'within_budget', overage, from: { place: current, reason } });
    }
    const order = await this.orders.valueFor(row.workspace_id, row.user_id, settings);
    const { places, overage } = await this.places.fill(asker, settings, order.order, agent.id);
    return walk({
      places: placesForPlan(places, planFirst),
      harness: agent.harness,
      whenItCosts: whenItCosts ?? order.whenItCosts,
      keysFallback: settings.keysFallback,
      overage,
      from: { place: current, reason },
    });
  }

  /** Records what the run waits for (and the card, when it asks), once: an unchanged wait writes nothing. */
  private async setWaiting(row: SweptRow, decision: Extract<Placement, { action: 'wait' }>): Promise<boolean> {
    const same = row.waiting && row.waiting.reason === decision.reason && JSON.stringify(row.waiting.offers) === JSON.stringify(decision.offers);
    if (same) return false;
    const waiting: RunWaiting = { for: { where: decision.place.where, name: decision.place.name }, since: row.waiting?.since ?? new Date().toISOString(), reason: decision.reason, offers: decision.offers };
    await this.dataSource.query(`UPDATE "run_placements" SET "waiting" = $2, "ask" = $3, "updated_at" = now() WHERE "run_id" = $1`, [row.run_id, JSON.stringify(waiting), decision.ask]);
    await this.locations.event(row.run_id, 'run.waiting', { for: waiting.for, since: waiting.since, reason: waiting.reason, offers: waiting.offers });
    return true;
  }

  /** The model for the new place: a Mac's or a server's is the person's own CLI's; elsewhere the workspace's of the agent's provider. */
  private async modelFor(run: Run, to: Place): Promise<RunModel | null> {
    if (to.kind === 'mac' || to.kind === 'server') return null;
    if (run.model.id !== 'default') return run.model;
    const [settings, models] = await Promise.all([this.agentSettings.resolved(run.workspaceId), this.providers.models(run.workspaceId)]);
    return cloudModel(settings.defaultModel, models, run.model.provider);
  }

  /** The person a run acts for, as the API acts for them in its own moves. Null once they left the workspace. */
  private async personOf(userId: string, workspaceId: string): Promise<Actor | null> {
    const rows: Array<{ id: string; name: string; email: string; image: string | null }> = await this.dataSource.query(
      `SELECT u."id", u."name", u."email", u."image" FROM "users" u JOIN "workspace_members" m ON m."user_id" = u."id" AND m."workspace_id" = $2 WHERE u."id" = $1`,
      [userId, workspaceId],
    );
    const user = rows[0];
    return user ? { userId: user.id, name: user.name, email: user.email, image: user.image, apiKey: null, activeWorkspaceId: workspaceId, run: null, desktop: null } : null;
  }

  private rows(where: string, params: unknown[]): Promise<SweptRow[]> {
    const offset = params.length;
    return this.dataSource
      .query(
        `SELECT p."run_id", p."workspace_id", p."user_id", p."personal", p."reroutes", p."location", p."waiting", p."kept_waiting_at", r."agent", r."plan_status", row_to_json(n) AS "runner"
         FROM "run_placements" p
         JOIN "runs" r ON r."id" = p."run_id"
         JOIN LATERAL (SELECT ${RUNNER_PLACE_COLUMNS('x')} FROM "runners" x WHERE x."id" = r."runner_id") n ON true
         WHERE r."finished_at" IS NULL AND r."status" IN ('queued', 'running', 'waiting_approval') AND ${where}
         ORDER BY p."placed_at" LIMIT $${offset + 1}`,
        [...params, BATCH],
      )
      .then((rows: Array<Omit<SweptRow, 'runner'> & { runner: RunnerPlaceRow & { last_seen_at: string | null } }>) =>
        rows.map((row) => ({ ...row, runner: { ...row.runner, last_seen_at: row.runner.last_seen_at ? new Date(row.runner.last_seen_at) : null } })),
      );
  }
}
