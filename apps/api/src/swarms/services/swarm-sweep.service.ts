import { Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, In, type Repository } from 'typeorm';
import { RunSweeps } from '../../runs/services/run-sweeps.js';
import { SwarmHelper } from '../entities/swarm-helper.entity.js';
import { Swarm } from '../entities/swarm.entity.js';
import { HELPERS_WAIT_HOURS, LOST_WAKE_MS, pastSlice, waitedTooLong, wakeLost } from '../lib/helper-state.js';
import { SwarmsService } from './swarms.service.js';
import { SwarmTurnsService } from './swarm-turns.service.js';

/** What one sweep did, step by step. */
export interface SwarmSweepCounts {
  /** Leads whose wake was lost, woken. */
  lostWakes: number;
  /** Pending helpers started as places freed. */
  started: number;
  /** Helpers still going whose lead ended, stopped. */
  orphans: number;
  /** Leads that waited past HELPERS_WAIT_HOURS, woken (their helpers going stopped first). */
  timedOut: number;
  /** Helpers on a Mac past their slice's minutes, stopped. */
  overSlice: number;
  /** Helper rows brought in line with their runs. */
  reconciled: number;
}

export const NO_SWEEP: SwarmSweepCounts = { lostWakes: 0, started: 0, orphans: 0, timedOut: 0, overSlice: 0, reconciled: 0 };

/** Rows one step takes at most per sweep. */
const BATCH = 100;
/** A helper claimed to start this long ago without a run lost its start: it waits for a place again. */
const LOST_START_MS = 2 * 60_000;

/**
 * The swarm sweep (contracts/agent-swarms.md, "Stuck helpers"), with the run-events leader's sweep
 * every 30 seconds on one API instance: it reconciles `swarm_helpers` with the runs table, stops
 * helpers whose lead ended (orphans), wakes leads past HELPERS_WAIT_HOURS (their helpers still going
 * stopped first), wakes leads whose wake was lost, starts pending helpers when a place is free, and
 * stops Mac helpers past their slice. Every step is safe to repeat: a claim starts a run once, and a
 * woken lead is queued only from `waiting_helpers`.
 */
@Injectable()
export class SwarmSweepService implements OnModuleInit {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(SwarmHelper) private readonly helpers: Repository<SwarmHelper>,
    @InjectRepository(Swarm) private readonly swarms: Repository<Swarm>,
    private readonly sweeps: RunSweeps,
    private readonly supervisor: SwarmsService,
    private readonly turns: SwarmTurnsService,
  ) {}

  onModuleInit(): void {
    this.sweeps.add('swarms', async () => {
      await this.sweep();
    });
  }

  /** One pass; `now` for tests (a fake clock). */
  async sweep(now: Date = new Date()): Promise<SwarmSweepCounts> {
    const counts: SwarmSweepCounts = { ...NO_SWEEP };
    counts.reconciled = await this.reconcile(now);
    counts.orphans = await this.orphans();
    counts.timedOut = await this.timeouts(now);
    counts.lostWakes = await this.lostWakes(now);
    counts.started = await this.pending();
    counts.overSlice = await this.pastSlices(now);
    return counts;
  }

  /** Helpers whose run ended but whose row didn't hear (a lost hook), and claims whose start was lost. */
  private async reconcile(now: Date): Promise<number> {
    const ended: Array<{ id: string; run_id: string }> = await this.dataSource.query(
      `SELECT h."id", h."run_id" FROM "swarm_helpers" h JOIN "runs" r ON r."id" = h."run_id"
       WHERE h."state" IN ('pending', 'queued') AND r."finished_at" IS NOT NULL LIMIT ${BATCH}`,
    );
    for (const row of ended) {
      const helper = await this.helpers.findOneBy({ id: row.id });
      if (helper) await this.supervisor.helperEnded(helper, row.run_id);
    }
    const lost = await this.dataSource.query(
      `UPDATE "swarm_helpers" SET "state" = 'pending' WHERE "state" = 'queued' AND "run_id" IS NULL AND "updated_at" < $1 RETURNING "id"`,
      [new Date(now.getTime() - LOST_START_MS)],
    );
    const relost = Array.isArray(lost[0]) ? (lost[0] as unknown[]).length : (lost as unknown[]).length;
    return ended.length + relost;
  }

  /** Helpers still going whose lead ended: they stop, and the lead's swarm ends. */
  private async orphans(): Promise<number> {
    const rows: Array<{ id: string; lead_status: string; lead_agent: { id: string; name: string }; person_id: string; swarm_id: string }> = await this.dataSource.query(
      `SELECT h."id", l."status" AS "lead_status", s."lead_agent", s."person_id", s."id" AS "swarm_id"
       FROM "swarm_helpers" h JOIN "swarms" s ON s."id" = h."swarm_id" JOIN "runs" l ON l."id" = s."lead_run_id"
       WHERE h."state" IN ('pending', 'queued') AND l."finished_at" IS NOT NULL
       LIMIT ${BATCH}`,
    );
    for (const row of rows) {
      const helper = await this.helpers.findOneBy({ id: row.id });
      if (!helper) continue;
      const reason = row.lead_status === 'stopped' ? 'lead_stopped' : 'lead_ended';
      await this.supervisor.stopHelperRun(helper, { kind: 'lead_ended', name: row.lead_agent.name }, { userId: row.person_id, name: row.lead_agent.name }, reason);
    }
    await this.dataSource.query(
      `UPDATE "swarms" s SET "state" = 'ended', "ended_at" = now() FROM "runs" l
       WHERE l."id" = s."lead_run_id" AND s."state" = 'active' AND l."finished_at" IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM "swarm_helpers" h WHERE h."swarm_id" = s."id" AND h."state" IN ('pending', 'queued'))`,
    );
    return rows.length;
  }

  /**
   * Leads that waited past HELPERS_WAIT_HOURS: their helpers still going stop, then they wake (`timeout`).
   * A run waiting only for its person's answer to a card has nothing to stop, and waits on, holding nothing.
   */
  private async timeouts(now: Date): Promise<number> {
    const swarms = await this.waitingLeads(
      `s."waiting_since" < $1 AND EXISTS (SELECT 1 FROM "swarm_helpers" h WHERE h."swarm_id" = s."id" AND h."state" IN ('pending', 'queued'))`,
      [new Date(now.getTime() - HELPERS_WAIT_HOURS * 3_600_000)],
    );
    let count = 0;
    for (const swarm of swarms) {
      if (!waitedTooLong(swarm.waitingSince, now)) continue;
      for (const row of await this.helpers.find({ where: { swarmId: swarm.id } })) {
        if (row.state !== 'pending' && row.state !== 'queued') continue;
        await this.supervisor.stopHelperRun(row, { kind: 'lead_ended', name: `${swarm.leadAgent.name} waited ${HELPERS_WAIT_HOURS} hours` }, { userId: swarm.personId, name: 'Otterflo' });
      }
      if (await this.turns.wake(swarm.leadRunId!, 'timeout')) count += 1;
    }
    return count;
  }

  /** Leads still waiting whose news came but whose wake was lost (never asked for, or over a minute ago). */
  private async lostWakes(now: Date): Promise<number> {
    const swarms = await this.waitingLeads(`(s."wake_requested_at" IS NULL OR s."wake_requested_at" < $1)`, [new Date(now.getTime() - LOST_WAKE_MS)]);
    let count = 0;
    for (const swarm of swarms) {
      if (!wakeLost(swarm.wakeRequestedAt, now)) continue;
      if (await this.turns.wakeIfDue(swarm.leadRunId!)) count += 1;
    }
    return count;
  }

  /** Pending helpers start in order as places free. */
  private async pending(): Promise<number> {
    const rows: Array<{ swarm_id: string }> = await this.dataSource.query(
      `SELECT DISTINCT h."swarm_id" FROM "swarm_helpers" h JOIN "swarms" s ON s."id" = h."swarm_id" WHERE h."state" = 'pending' AND s."state" = 'active' LIMIT ${BATCH}`,
    );
    let started = 0;
    for (const row of rows) started += await this.supervisor.startPending(row.swarm_id);
    return started;
  }

  /**
   * Helpers on a person's Mac past their slice's minutes: a Mac doesn't enforce `maxMinutes`, so they
   * stop here. Working time is read from their events: from their start, less the time their cards waited.
   */
  private async pastSlices(now: Date): Promise<number> {
    const rows: Array<{ id: string; started_at: Date; max_minutes: number; held_ms: string | number | null }> = await this.dataSource.query(
      `SELECT h."id", r."started_at", (h."slice"->>'maxMinutes')::int AS "max_minutes",
         (SELECT COALESCE(sum(EXTRACT(EPOCH FROM (COALESCE(a."decided_at", $1) - a."created_at")) * 1000), 0) FROM "approvals" a WHERE a."run_id" = r."id") AS "held_ms"
       FROM "swarm_helpers" h JOIN "runs" r ON r."id" = h."run_id"
       WHERE h."state" = 'queued' AND r."finished_at" IS NULL AND r."sandbox"->>'kind' = 'mac' AND r."started_at" IS NOT NULL
       LIMIT ${BATCH}`,
      [now],
    );
    let count = 0;
    for (const row of rows) {
      if (!pastSlice({ startedAt: new Date(row.started_at), heldMs: Number(row.held_ms ?? 0), maxMinutes: Number(row.max_minutes) }, now)) continue;
      const helper = await this.helpers.findOneBy({ id: row.id });
      const swarm = helper ? await this.swarms.findOneBy({ id: helper.swarmId }) : null;
      if (!helper || !swarm) continue;
      await this.supervisor.stopHelperRun(helper, { kind: 'budget', name: `Its ${helper.slice.maxMinutes} minutes` }, { userId: swarm.personId, name: 'Otterflo' });
      count += 1;
    }
    return count;
  }

  /** Swarms whose lead waits for its helpers, filtered further by `where` (over `s` and `r`). */
  private async waitingLeads(where: string, params: unknown[]): Promise<Swarm[]> {
    const ids: Array<{ id: string }> = await this.dataSource.query(
      `SELECT s."id" FROM "swarms" s JOIN "runs" r ON r."id" = s."lead_run_id" WHERE r."status" = 'waiting_helpers' AND ${where} LIMIT ${BATCH}`,
      params,
    );
    return ids.length ? this.swarms.findBy({ id: In(ids.map((row) => row.id)) }) : [];
  }
}
