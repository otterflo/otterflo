import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AppError, forbidden, invalid } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { type CloudEvent, CloudEventsService } from '../../cloud/services/cloud-events.service.js';
import type { RecordSandboxTimeDto, SandboxTimeAnswer } from '../dto/sandbox-time.dto.js';
import {
  CHECK_CACHE_MS,
  type LimitRow,
  minuteRecords,
  monthBounds,
  type RecordRow,
  SANDBOX_SERVICE,
  SANDBOX_TIME_SPENT,
  SANDBOX_TIME_SPENT_FREE,
  sandboxTimeOn,
  type SandboxTimeState,
  stateOf,
} from '../lib/sandbox-time.js';

/** The instance's own scope: a linked server's account pays (no workspace in the event). */
const INSTANCE_SCOPE = 'instance';

/** A month's sandbox time, for Usage (contracts/run-locations.md, "What people see"). */
export interface SandboxMonth {
  includedSeconds: number | null;
  usedSeconds: number;
  overageSeconds: number;
  byTeam: Map<string | null, number>;
  byPerson: Map<string, number>;
  byAgent: Map<string, number>;
}

/**
 * Otterflo's sandbox time (contracts/run-locations.md, "Otterflo's sandboxes"): the usage records
 * hosted Otterflo's runners send (once per sandbox, minute and meter), what billing's `usage.limit`
 * says about each payer's time, the check at the door (cached a minute), and the sums a run's usage
 * and Usage show. With `SANDBOX_TIME=off` (self-hosted) nothing counts and nothing is refused.
 */
@Injectable()
export class SandboxTimeService implements OnModuleInit {
  private readonly logger = new Logger(SandboxTimeService.name);
  private readonly cache = new Map<string, { at: number; state: Exclude<SandboxTimeState, 'off'> }>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly cloudEvents: CloudEventsService,
  ) {}

  onModuleInit(): void {
    this.cloudEvents.on('usage.limit', (event) => this.usageLimit(event));
  }

  /** Whether this server's own runners use Otterflo's sandbox time (`SANDBOX_TIME`). */
  get on(): boolean {
    return sandboxTimeOn();
  }

  /** The payer's sandbox time now: `off`, `included`, `overage` or `spent`, cached a minute. */
  async state(workspaceId: string): Promise<SandboxTimeState> {
    if (!this.on) return 'off';
    const cached = this.cache.get(workspaceId);
    if (cached && Date.now() - cached.at < CHECK_CACHE_MS) return cached.state;
    const rows: Array<LimitRow & { scope: string }> = await this.dataSource.query(
      `SELECT "scope", "state", "overage", "cap_reached" AS "capReached", "resets_at" AS "resetsAt" FROM "sandbox_time_limits" WHERE "scope" = ANY($1::text[])`,
      [[workspaceId, INSTANCE_SCOPE]],
    );
    const states = rows.map((row) => stateOf(row));
    const state = states.includes('spent') ? 'spent' : states.includes('overage') ? 'overage' : 'included';
    this.cache.set(workspaceId, { at: Date.now(), state });
    return state;
  }

  /**
   * The check at the door: when a run is placed on Otterflo's time, and when a session or machine
   * wakes. `403 sandbox_time_spent` once the time is used up with extra time off.
   */
  async check(workspaceId: string): Promise<SandboxTimeState> {
    const state = await this.state(workspaceId);
    if (state === 'spent') throw new AppError('sandbox_time_spent', (await this.onFree(workspaceId)) ? SANDBOX_TIME_SPENT_FREE : SANDBOX_TIME_SPENT, 403);
    return state;
  }

  /** Whether a hosted workspace is on Free, as billing last said: its refusal says to upgrade, not to buy credit. */
  private async onFree(workspaceId: string): Promise<boolean> {
    const rows: Array<{ plan_id: string }> = await this.dataSource.query(`SELECT "plan_id" FROM "workspace_plans" WHERE "workspace_id" = $1`, [workspaceId]).catch(() => []);
    return rows[0]?.plan_id === 'free';
  }

  /**
   * `usage.limit` for `sandboxes` at 80% and 100%: what billing says, per payer. Past the allowance,
   * credit paying on (`paidFromCredit`) lets runs go on as extra time does; credit run out
   * (`creditOut`) stops them as the cap does (contracts/plans-and-billing.md, "What the product is told").
   */
  private async usageLimit(event: CloudEvent): Promise<void> {
    const data = event.data as {
      service?: unknown;
      meter?: unknown;
      state?: unknown;
      resetsAt?: unknown;
      overage?: unknown;
      capReached?: unknown;
      includedSeconds?: unknown;
      paidFromCredit?: unknown;
      creditOut?: unknown;
    };
    if (data.service !== SANDBOX_SERVICE || data.meter !== 'sandbox_seconds') return;
    if ((data.state !== 'warning' && data.state !== 'reached') || typeof data.resetsAt !== 'string' || Number.isNaN(Date.parse(data.resetsAt))) return;
    const scope = event.workspaceId && isUuid(event.workspaceId) ? event.workspaceId.toLowerCase() : INSTANCE_SCOPE;
    const included = typeof data.includedSeconds === 'number' && Number.isFinite(data.includedSeconds) && data.includedSeconds >= 0 ? data.includedSeconds : null;
    await this.dataSource.query(
      `INSERT INTO "sandbox_time_limits" ("scope", "state", "overage", "cap_reached", "included_seconds", "resets_at", "updated_at") VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT ("scope") DO UPDATE SET "state" = EXCLUDED."state", "overage" = EXCLUDED."overage", "cap_reached" = EXCLUDED."cap_reached",
         "included_seconds" = COALESCE(EXCLUDED."included_seconds", "sandbox_time_limits"."included_seconds"), "resets_at" = EXCLUDED."resets_at", "updated_at" = now()`,
      [scope, data.state, data.overage === true || data.paidFromCredit === true, data.capReached === true || data.creditOut === true, included, data.resetsAt],
    );
    this.cache.clear();
  }

  // --- the runners' records -------------------------------------------------------------------

  /**
   * Stores a runner's records, each once (`ref` with its meter): a retry is a duplicate. Refused
   * when this server doesn't count sandbox time, and for a workspace that doesn't exist.
   */
  async record(body: RecordSandboxTimeDto): Promise<SandboxTimeAnswer> {
    if (!this.on) throw forbidden("This server doesn't count Otterflo's sandbox time (SANDBOX_TIME is off), so it takes no records.");
    const rows: RecordRow[] = [];
    for (const minute of body.records ?? []) {
      rows.push(
        ...minuteRecords({
          ref: minute.ref,
          workspaceId: minute.workspaceId.toLowerCase(),
          kind: minute.kind,
          size: minute.size,
          provider: minute.provider,
          region: minute.region ?? null,
          sessionId: minute.sessionId ?? null,
          machineId: minute.machineId ?? null,
          runId: minute.runId?.toLowerCase() ?? null,
          userId: minute.userId?.toLowerCase() ?? null,
          seconds: minute.seconds,
          at: new Date(minute.at),
        }),
      );
    }
    for (const gauge of body.paused ?? []) {
      rows.push({
        workspaceId: gauge.workspaceId.toLowerCase(),
        meter: 'paused_gib_hours',
        quantity: gauge.gibHours,
        unit: 'hours',
        dimensions: { ...(gauge.sessionId ? { sessionId: gauge.sessionId } : {}), ...(gauge.machineId ? { machineId: gauge.machineId } : {}) },
        runId: null,
        at: new Date(gauge.at),
        ref: gauge.ref,
      });
    }
    if (!rows.length) throw invalid('Send records or paused.');
    const workspaces = [...new Set(rows.map((row) => row.workspaceId))];
    const known: Array<{ id: string }> = await this.dataSource.query(`SELECT "id" FROM "workspaces" WHERE "id" = ANY($1::uuid[])`, [workspaces]);
    const missing = workspaces.filter((id) => !known.some((row) => row.id === id));
    if (missing.length) throw invalid(`There is no workspace ${missing[0]}.`);
    let accepted = 0;
    for (const row of rows) {
      const inserted: unknown[] = await this.dataSource.query(
        `INSERT INTO "sandbox_usage_records" ("workspace_id", "service", "meter", "quantity", "unit", "dimensions", "run_id", "at", "ref")
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT ("meter", "ref") DO NOTHING RETURNING "id"`,
        [row.workspaceId, SANDBOX_SERVICE, row.meter, row.quantity, row.unit, JSON.stringify(row.dimensions), row.runId, row.at, row.ref],
      );
      if ((Array.isArray(inserted[0]) ? (inserted[0] as unknown[]) : inserted).length) accepted++;
    }
    return { accepted, duplicates: rows.length - accepted };
  }

  // --- what people see ------------------------------------------------------------------------

  /** Run usage's `sandboxSeconds` for these runs: only runs that had Otterflo's time have an entry. */
  async runSeconds(runIds: string[]): Promise<Map<string, number>> {
    const ids = runIds.filter(isUuid);
    if (!ids.length) return new Map();
    const rows: Array<{ run_id: string; seconds: string }> = await this.dataSource.query(
      `SELECT "run_id", sum("quantity") AS "seconds" FROM "sandbox_usage_records" WHERE "run_id" = ANY($1::uuid[]) AND "meter" = 'sandbox_seconds' GROUP BY "run_id"`,
      [ids],
    );
    return new Map(rows.map((row) => [row.run_id, Number(row.seconds)]));
  }

  /**
   * A month's time for Usage: what the workspace used, the plan's included time when billing said
   * it, and the part past it; and by team, person and agent, for runs (a machine's own time counts
   * for its person). `userId`: only that person's (a member's own Usage).
   */
  async month(workspaceId: string, month: string, userId: string | null = null): Promise<SandboxMonth> {
    const { start, end } = monthBounds(month);
    const rows: Array<{ team_id: string | null; user_id: string | null; agent_id: string | null; seconds: string }> = await this.dataSource.query(
      `SELECT s."team_id", COALESCE(r."started_by", (u."dimensions"->>'userId')::uuid) AS "user_id", r."agent"->>'id' AS "agent_id", sum(u."quantity") AS "seconds"
       FROM "sandbox_usage_records" u
       LEFT JOIN "runs" r ON r."id" = u."run_id"
       LEFT JOIN "run_spend" s ON s."run_id" = u."run_id"
       WHERE u."workspace_id" = $1 AND u."meter" = 'sandbox_seconds' AND u."at" >= $2 AND u."at" < $3
         AND ($4::uuid IS NULL OR COALESCE(r."started_by", (u."dimensions"->>'userId')::uuid) = $4::uuid)
       GROUP BY 1, 2, 3`,
      [workspaceId, start, end, userId],
    );
    const add = <K>(map: Map<K, number>, key: K, value: number) => map.set(key, (map.get(key) ?? 0) + value);
    const result: SandboxMonth = { includedSeconds: null, usedSeconds: 0, overageSeconds: 0, byTeam: new Map(), byPerson: new Map(), byAgent: new Map() };
    for (const row of rows) {
      const seconds = Number(row.seconds);
      result.usedSeconds += seconds;
      add(result.byTeam, row.team_id, seconds);
      if (row.user_id) add(result.byPerson, row.user_id, seconds);
      if (row.agent_id) add(result.byAgent, row.agent_id, seconds);
    }
    const limits: Array<{ included_seconds: string | null; resets_at: Date }> = await this.dataSource.query(
      `SELECT "included_seconds", "resets_at" FROM "sandbox_time_limits" WHERE "scope" = ANY($1::text[]) AND "included_seconds" IS NOT NULL ORDER BY "scope" = $2 DESC`,
      [[workspaceId, INSTANCE_SCOPE], workspaceId],
    );
    const included = limits.find((limit) => limit.resets_at > start);
    if (included) {
      result.includedSeconds = Number(included.included_seconds);
      result.overageSeconds = Math.max(0, result.usedSeconds - result.includedSeconds);
    }
    return result;
  }
}
