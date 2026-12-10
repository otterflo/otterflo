import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { AgentAvailabilityService } from '../../agent-settings/services/agent-availability.service.js';
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden, invalid } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { isRunEventType, RUN_EVENTS_STREAM } from '../../runs/lib/run-events.js';
import type { RunSandbox } from '../../runs/lib/run-types.js';
import { SandboxTimeService } from '../../sandbox-time/services/sandbox-time.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { AUTO_WHERE, billingOf, CLOUD_PLACE, kindAllowed, kindOffMessage, type OrderPlace, parseWhere, type Place, type RunLocationSettings } from '../lib/places.js';
import { locationOf, type Placement, refOf, type RunFallback, type RunLocation, type RunWaiting, walk } from '../lib/placement.js';
import { placesForPlan } from '../../plans/lib/plan-words.js';
import { RUNNER_PLACE_COLUMNS } from '../lib/runner-rows.js';
import { CLOUD_NAME, MACHINE_NAME, type PlaceAsker, PlacesService } from './places.service.js';
import { RunLocationSettingsService } from './run-location-settings.service.js';
import { RunOrdersService } from './run-orders.service.js';

/** A start, as placing reads it: `RunsService.prepare`'s input (contracts/run-locations.md, "The run picker"). */
export interface PlaceStart {
  workspaceId: string;
  startedBy: Actor;
  agentId: string;
  where: string | null | undefined;
  /** A routine's firing: placed by the workspace's `otterfloStarts`, never on a personal place. */
  routine: boolean;
  /** A run that plans first: `auto` never places it where plan first can't run (contracts/agent-runs.md, "Plan first"). */
  planFirst?: boolean;
}

/** What placing records with the run (`record`). */
export interface PlacementRecord {
  auto: boolean;
  /** Placed by the person's own order (their own start); false: by the workspace's `otterfloStarts`. */
  personal?: boolean;
  location: RunLocation;
  fallback: RunFallback | null;
  waiting: RunWaiting | null;
  ask: boolean;
  movedFrom?: string | null;
}

/** What `prepare` goes on with. */
export interface PlacedStart {
  /** `mac:<id>`, `server:<id>`, `runner:<id>`, a sandbox kind as before, or null for Otterflo cloud (the deployment's own runners). */
  where: string | null;
  /** What `insert` records with the run; null when there is nothing to record. */
  placement: PlacementRecord | null;
  /** The workspace's `otterfloStarts` chose the place: a team server it names takes the start whoever's it is. */
  byWorkspace?: boolean;
}

/** What a Run gains (contracts/run-locations.md, "Fields and events"). */
export interface RunLocationFields {
  location: RunLocation | null;
  fallback: RunFallback | null;
  movedFrom: { runId: string } | null;
  waiting: RunWaiting | null;
}

interface PlacementRow {
  run_id: string;
  location: RunLocation;
  fallback: RunFallback | null;
  moved_from: string | null;
  waiting: RunWaiting | null;
}

/** The legacy sandbox kinds that are the deployment's own runners: Otterflo cloud. */
const CLOUD_KINDS = new Set(['docker', 'hosted']);

/**
 * Placing runs (contracts/run-locations.md, "Placing a run"): `where: "auto"` walks the starting
 * person's order (or, for a routine's, an API key's or an agent's start, the workspace's
 * `otterfloStarts`), `cloud` names the deployment's own runners, and every start's place is
 * recorded with the run. `RunsService.prepare` calls `place`, `insert` calls `record`, and the
 * enqueue calls `announce` (the hooks). It needs nothing of RunsModule, which imports it.
 */
@Injectable()
export class RunLocationsService {
  private readonly logger = new Logger(RunLocationsService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly availability: AgentAvailabilityService,
    private readonly places: PlacesService,
    private readonly orders: RunOrdersService,
    private readonly settings: RunLocationSettingsService,
    private readonly redis: RedisService,
    private readonly sandboxTime: SandboxTimeService,
  ) {}

  /** Whether a start was made by its person themselves, signed in (not an API key, an agent or a routine). */
  static personal(start: Pick<PlaceStart, 'startedBy' | 'routine'>): boolean {
    return !start.routine && !start.startedBy.apiKey && !start.startedBy.run;
  }

  /**
   * Where a start goes. `auto` walks the order; `cloud` is the deployment's own runners; a place
   * named by id is that place only (its own start checks stay in `prepare`). Throws `400` when no
   * place in the order can run the agent. Saves nothing.
   */
  async place(start: PlaceStart): Promise<PlacedStart> {
    const parsed = parseWhere(start.where);
    if (start.where?.toLowerCase() === AUTO_WHERE) return this.walkFor(start);
    // A kind of place the workspace turned off: starts there are 403 (runs already going finish).
    if (parsed && (parsed.kind === 'mac' || parsed.kind === 'server' || parsed.kind === 'machine')) {
      const settings = await this.settings.of(start.workspaceId);
      if (!kindAllowed(settings.allow, parsed.kind)) throw forbidden(kindOffMessage((await this.access.membership(start.startedBy, start.workspaceId)).workspace.name, parsed.kind));
    }
    if (parsed?.kind === 'cloud' || !start.where || CLOUD_KINDS.has(start.where)) {
      // Otterflo's sandbox time, checked at the door (403 sandbox_time_spent once it is used up with extra time off): the
      // workspace's, and its person's own across their workspaces (contracts/plans-and-billing.md, "The alpha's spend guard").
      if (this.sandboxTime.on) await this.sandboxTime.check(start.workspaceId, start.startedBy.userId);
      const location = { where: 'cloud', kind: 'cloud' as const, name: CLOUD_NAME, billing: billingOf('cloud', { sandboxTime: this.sandboxTime.on }) };
      return { where: parsed?.kind === 'cloud' ? null : (start.where ?? null), placement: { auto: false, personal: RunLocationsService.personal(start), location, fallback: null, waiting: null, ask: false } };
    }
    // The person's own cloud machine: its start's checks are the machine's own (MachinesService.forRun).
    if (parsed?.kind === 'machine') {
      const location = { where: 'machine', kind: 'machine' as const, name: MACHINE_NAME, billing: billingOf('machine') };
      return { where: 'machine', placement: { auto: false, personal: RunLocationsService.personal(start), location, fallback: null, waiting: null, ask: false } };
    }
    if (parsed?.id) {
      const rows: Array<{ id: string; name: string }> = await this.dataSource.query(`SELECT "id", "name" FROM "runners" WHERE "id" = $1 AND "workspace_id" = $2`, [
        parsed.id,
        start.workspaceId,
      ]);
      const row = rows[0];
      const placement = row
        ? { auto: false, personal: RunLocationsService.personal(start), location: { where: start.where, kind: parsed.kind, name: row.name, billing: billingOf(parsed.kind) }, fallback: null, waiting: null, ask: false }
        : null;
      return { where: start.where, placement };
    }
    return { where: start.where, placement: null };
  }

  /** `auto`: the person's order for their own start, else the workspace's `otterfloStarts`. */
  private async walkFor(start: PlaceStart): Promise<PlacedStart> {
    const agent = await this.availability.find(start.agentId);
    // An unknown agent: prepare says so, in its own words.
    if (!agent?.harness) return { where: null, placement: null };
    const settings = await this.settings.of(start.workspaceId);
    const { workspace, role } = await this.access.membership(start.startedBy, start.workspaceId);
    const personal = RunLocationsService.personal(start);
    const asker: PlaceAsker = { workspaceId: workspace.id, workspaceName: workspace.name, userId: start.startedBy.userId, role, personal };
    let decision: Placement;
    if (personal) {
      const order = await this.orders.valueFor(workspace.id, start.startedBy.userId, settings);
      const { places, overage } = await this.places.fill(asker, settings, order.order, agent.id);
      decision = walk({ places: placesForPlan(places, !!start.planFirst), harness: agent.harness, whenItCosts: order.whenItCosts, keysFallback: settings.keysFallback, overage });
    } else {
      // An admin chose where Otterflo's own starts go: that team server takes them whoever's they are.
      const { places, overage } = await this.places.fill({ ...asker, role: 'admin' }, settings, otterfloOrder(settings), agent.id);
      decision = walk({ places: placesForPlan(places, !!start.planFirst), harness: agent.harness, whenItCosts: 'allow', keysFallback: 'within_budget', overage });
    }
    return { ...this.placed(decision, agent.name, personal), byWorkspace: !personal };
  }

  private placed(decision: Placement, agentName: string, personal: boolean): PlacedStart {
    const at = new Date().toISOString();
    if (decision.action === 'none') {
      const why = decision.reasons[0] ? ` ${decision.reasons[0]}` : '';
      throw invalid(`None of the places in your run order can run ${agentName} now.${why}`, { reasons: decision.reasons });
    }
    const where = decision.place.kind === 'cloud' ? null : decision.place.where;
    if (decision.action === 'place') {
      return { where, placement: { auto: true, personal, location: locationOf(decision.place), fallback: decision.fallback ? { ...decision.fallback, at } : null, waiting: null, ask: false } };
    }
    const waiting: RunWaiting = { for: refOf(decision.place), since: at, reason: decision.reason, offers: decision.offers };
    return { where, placement: { auto: true, personal, location: locationOf(decision.place), fallback: null, waiting, ask: decision.ask } };
  }

  /** Records where a new run was placed, in `manager`'s transaction when given. */
  async record(run: { id: string; workspaceId: string; startedBy: string }, placement: PlacementRecord | null, manager: EntityManager = this.dataSource.manager): Promise<void> {
    if (!placement) return;
    await manager.query(
      `INSERT INTO "run_placements" ("run_id", "workspace_id", "user_id", "auto", "location", "fallback", "moved_from", "waiting", "ask", "personal")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       ON CONFLICT ("run_id") DO UPDATE SET "auto" = EXCLUDED."auto", "personal" = EXCLUDED."personal", "location" = EXCLUDED."location", "fallback" = EXCLUDED."fallback",
         "moved_from" = EXCLUDED."moved_from", "waiting" = EXCLUDED."waiting", "ask" = EXCLUDED."ask", "updated_at" = now()`,
      [
        run.id,
        run.workspaceId,
        run.startedBy,
        placement.auto,
        JSON.stringify(placement.location),
        placement.fallback ? JSON.stringify(placement.fallback) : null,
        placement.movedFrom ?? null,
        placement.waiting ? JSON.stringify(placement.waiting) : null,
        placement.ask,
        placement.personal ?? true,
      ],
    );
  }

  /**
   * After a placed run is queued: `run.waiting` when it waits for an away place, so clients draw its
   * card. Written only once the runs module knows the event (RUN_EVENT_TYPES).
   */
  async announce(runId: string): Promise<void> {
    if (!isUuid(runId)) return;
    const rows: Array<{ waiting: RunWaiting | null }> = await this.dataSource.query(`SELECT "waiting" FROM "run_placements" WHERE "run_id" = $1`, [runId]);
    const waiting = rows[0]?.waiting;
    if (!waiting) return;
    await this.event(runId, 'run.waiting', { for: waiting.for, since: waiting.since, reason: waiting.reason, offers: waiting.offers });
  }

  /**
   * Appends one of placing's own events to the run's stream, as the API writes `run.stopped`
   * (RunStreamsService.appendEvent), once the runs module takes the type (RUN_EVENT_TYPES).
   */
  async event(runId: string, type: 'run.waiting' | 'run.rerouted', data: Record<string, unknown>): Promise<void> {
    if (!isRunEventType(type)) return;
    await this.redis.client
      .xadd(RUN_EVENTS_STREAM, 'MAXLEN', '~', 100_000, '*', 'runId', runId, 'type', type, 'data', JSON.stringify(data))
      .catch((error: unknown) => this.logger.warn(`Run ${runId}: ${type} not written: ${String(error)}`));
  }

  /**
   * The Run fields for these runs: from their placement, or for a run without one (started before
   * run locations, or by a hook-less start) from its `sandbox`.
   */
  async fieldsFor(runs: ReadonlyArray<{ id: string; sandbox: RunSandbox | null; runnerId: string | null }>): Promise<Map<string, RunLocationFields>> {
    const ids = runs.map((run) => run.id).filter(isUuid);
    const result = new Map<string, RunLocationFields>();
    if (!ids.length) return result;
    const rows: PlacementRow[] = await this.dataSource.query(
      `SELECT "run_id", "location", "fallback", "moved_from", "waiting" FROM "run_placements" WHERE "run_id" = ANY($1::uuid[])`,
      [ids],
    );
    const runnerIds = [...new Set(runs.filter((run) => !rows.some((row) => row.run_id === run.id) && run.runnerId).map((run) => run.runnerId!))];
    const runners: Array<{ id: string; name: string; kind: string }> = runnerIds.length
      ? await this.dataSource.query(`SELECT ${RUNNER_PLACE_COLUMNS('n')} FROM "runners" n WHERE n."id" = ANY($1::uuid[])`, [runnerIds])
      : [];
    for (const run of runs) {
      const row = rows.find((candidate) => candidate.run_id === run.id);
      if (row) {
        result.set(run.id, { location: row.location, fallback: row.fallback, movedFrom: row.moved_from ? { runId: row.moved_from } : null, waiting: row.waiting });
        continue;
      }
      result.set(run.id, { location: locationFromSandbox(run, runners, this.sandboxTime.on), fallback: null, movedFrom: null, waiting: null });
    }
    return result;
  }

}

/** The places runs Otterflo starts try: the workspace's choice, then Otterflo cloud when it says so. */
export function otterfloOrder(settings: RunLocationSettings): OrderPlace[] {
  const first = { where: settings.otterfloStarts.where };
  return settings.otterfloStarts.then === 'cloud' && first.where !== 'cloud' ? [first, CLOUD_PLACE] : [first];
}

/** A run's location from its sandbox, for a run without a placement. */
export function locationFromSandbox(
  run: { sandbox: RunSandbox | null; runnerId: string | null },
  runners: ReadonlyArray<{ id: string; name: string; kind: string }>,
  sandboxTime = false,
): RunLocation | null {
  const sandbox = run.sandbox;
  if (!sandbox || CLOUD_KINDS.has(sandbox.kind)) return { where: 'cloud', kind: 'cloud', name: CLOUD_NAME, billing: billingOf('cloud', { sandboxTime }) };
  // A person's cloud machine (contracts/agent-runs.md): one per person, so its name is enough.
  if (sandbox.kind === 'machine') return { where: 'machine', kind: 'machine', name: MACHINE_NAME, billing: billingOf('machine') };
  const runnerId = sandbox.runnerId ?? run.runnerId;
  if (!runnerId || (sandbox.kind !== 'mac' && sandbox.kind !== 'runner' && (sandbox.kind as string) !== 'server')) return null;
  const runner = runners.find((candidate) => candidate.id === runnerId);
  const kind: Place['kind'] = sandbox.kind === 'mac' ? 'mac' : runner?.kind === 'server' || (sandbox.kind as string) === 'server' ? 'server' : 'runner';
  return { where: `${kind}:${runnerId}`, kind, name: sandbox.name ?? runner?.name ?? 'A runner', billing: billingOf(kind) };
}
