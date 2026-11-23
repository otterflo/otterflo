import type pg from 'pg';
import type { Usage } from './protocol.js';

/** The approval a waiting run is suspended on: the Mastra tool call it answers. */
export interface PendingApproval {
  id: string;
  toolCallId: string;
  toolName: string;
  title: string;
}

/** What the worker keeps about a run between its segments (start, and each resume after an approval). */
export interface RunState {
  runId: string;
  /** `running` while a worker works on it, `waiting_approval` while it waits, then `ended`. */
  status: 'running' | 'waiting_approval' | 'ended';
  owner: string | null;
  /** Usage of finished model steps. */
  usage: Usage;
  /** Usage of the model step a waiting run is suspended in; counted again when that step finishes. */
  pendingUsage: Usage | null;
  /** Working time so far. Time spent waiting for an approval doesn't count. */
  activeMs: number;
  changedFiles: string[];
  approval: PendingApproval | null;
}

const EMPTY_USAGE: Usage = { inputTokens: 0, outputTokens: 0, costCents: 0 };

function fromRow(row: Record<string, unknown>): RunState {
  return {
    runId: row.run_id as string,
    status: row.status as RunState['status'],
    owner: (row.owner as string | null) ?? null,
    usage: (row.usage as Usage | null) ?? { ...EMPTY_USAGE },
    pendingUsage: (row.pending_usage as Usage | null) ?? null,
    activeMs: Number(row.active_ms ?? 0),
    changedFiles: (row.changed_files as string[] | null) ?? [],
    approval: (row.approval as PendingApproval | null) ?? null,
  };
}

/**
 * The worker's own table in its Postgres schema, next to Mastra's. A row is claimed atomically,
 * so a run is started once, and a resume is applied once, however many workers read the streams.
 */
export class RunStateStore {
  private readonly table: string;

  constructor(
    private readonly pool: pg.Pool,
    private readonly schema: string,
  ) {
    this.table = `"${schema}"."otterflo_run_state"`;
  }

  async init(): Promise<void> {
    await this.pool.query(`CREATE SCHEMA IF NOT EXISTS "${this.schema}"`);
    await this.pool.query(`CREATE TABLE IF NOT EXISTS ${this.table} (
      "run_id" uuid PRIMARY KEY,
      "status" text NOT NULL CHECK ("status" IN ('running', 'waiting_approval', 'ended')),
      "owner" text,
      "heartbeat_at" timestamptz,
      "usage" jsonb NOT NULL,
      "pending_usage" jsonb,
      "active_ms" bigint NOT NULL DEFAULT 0,
      "changed_files" jsonb NOT NULL DEFAULT '[]',
      "approval" jsonb,
      "created_at" timestamptz NOT NULL DEFAULT now(),
      "updated_at" timestamptz NOT NULL DEFAULT now()
    )`);
    await this.pool.query(`CREATE INDEX IF NOT EXISTS "idx_otterflo_run_state_owner_status" ON ${this.table} ("owner", "status")`);
  }

  async get(runId: string): Promise<RunState | null> {
    const { rows } = await this.pool.query(`SELECT * FROM ${this.table} WHERE "run_id" = $1`, [runId]);
    return rows[0] ? fromRow(rows[0]) : null;
  }

  /** Claims a new run for `owner`. Null when the run was claimed before (a redelivered entry). */
  async claimStart(runId: string, owner: string): Promise<RunState | null> {
    const { rows } = await this.pool.query(
      `INSERT INTO ${this.table} ("run_id", "status", "owner", "heartbeat_at", "usage") VALUES ($1, 'running', $2, now(), $3)
       ON CONFLICT ("run_id") DO NOTHING RETURNING *`,
      [runId, owner, JSON.stringify(EMPTY_USAGE)],
    );
    return rows[0] ? fromRow(rows[0]) : null;
  }

  /** Claims a waiting run for the resume that answers `approvalId`. Null when it isn't waiting on it. */
  async claimResume(runId: string, approvalId: string, owner: string): Promise<RunState | null> {
    const { rows } = await this.pool.query(
      `UPDATE ${this.table} SET "status" = 'running', "owner" = $3, "heartbeat_at" = now(), "updated_at" = now()
       WHERE "run_id" = $1 AND "status" = 'waiting_approval' AND "approval"->>'id' = $2 RETURNING *`,
      [runId, approvalId, owner],
    );
    return rows[0] ? fromRow(rows[0]) : null;
  }

  /** Ends a waiting run (stopped while it waited). Null when it isn't waiting. */
  async claimStopWaiting(runId: string): Promise<RunState | null> {
    const { rows } = await this.pool.query(
      `UPDATE ${this.table} SET "status" = 'ended', "owner" = NULL, "approval" = NULL, "updated_at" = now()
       WHERE "run_id" = $1 AND "status" = 'waiting_approval' RETURNING *`,
      [runId],
    );
    return rows[0] ? fromRow(rows[0]) : null;
  }

  async markWaiting(state: Pick<RunState, 'runId' | 'usage' | 'pendingUsage' | 'activeMs' | 'changedFiles' | 'approval'>): Promise<void> {
    await this.pool.query(
      `UPDATE ${this.table} SET "status" = 'waiting_approval', "owner" = NULL, "usage" = $2, "pending_usage" = $3,
       "active_ms" = $4, "changed_files" = $5, "approval" = $6, "updated_at" = now() WHERE "run_id" = $1`,
      [state.runId, JSON.stringify(state.usage), JSON.stringify(state.pendingUsage), Math.round(state.activeMs), JSON.stringify(state.changedFiles), JSON.stringify(state.approval)],
    );
  }

  async markEnded(state: Pick<RunState, 'runId' | 'usage' | 'activeMs' | 'changedFiles'>): Promise<void> {
    await this.pool.query(
      `UPDATE ${this.table} SET "status" = 'ended', "owner" = NULL, "usage" = $2, "pending_usage" = NULL, "active_ms" = $3,
       "changed_files" = $4, "approval" = NULL, "updated_at" = now() WHERE "run_id" = $1`,
      [state.runId, JSON.stringify(state.usage), Math.round(state.activeMs), JSON.stringify(state.changedFiles)],
    );
  }

  /** Records that `owner` is still working on its runs. */
  async heartbeat(owner: string): Promise<void> {
    await this.pool.query(`UPDATE ${this.table} SET "heartbeat_at" = now() WHERE "owner" = $1 AND "status" = 'running'`, [owner]);
  }

  /** Runs at work whose worker has sent no heartbeat for `staleSeconds`, with that worker. */
  async staleRuns(staleSeconds: number): Promise<{ runId: string; owner: string | null }[]> {
    const { rows } = await this.pool.query(
      `SELECT "run_id", "owner" FROM ${this.table} WHERE "status" = 'running' AND "heartbeat_at" < now() - make_interval(secs => $1)`,
      [staleSeconds],
    );
    return rows.map((row) => ({ runId: row.run_id as string, owner: (row.owner as string | null) ?? null }));
  }

  /**
   * Ends a stale run, once, if it is still `owner`'s and still stale: a worker that came back,
   * or another that took it first, keeps it. Returns it, to report it failed.
   */
  async claimStale(runId: string, owner: string | null, staleSeconds: number): Promise<RunState | null> {
    const { rows } = await this.pool.query(
      `UPDATE ${this.table} SET "status" = 'ended', "owner" = NULL, "approval" = NULL, "updated_at" = now()
       WHERE "run_id" = $1 AND "status" = 'running' AND "owner" IS NOT DISTINCT FROM $2 AND "heartbeat_at" < now() - make_interval(secs => $3)
       RETURNING *`,
      [runId, owner, staleSeconds],
    );
    return rows[0] ? fromRow(rows[0]) : null;
  }

  /**
   * Ends runs a worker was working on when it stopped: `owner`'s own (after a restart), or any
   * whose worker has sent no heartbeat for `staleSeconds`. Returns them, to report them failed.
   */
  async takeInterrupted(owner: string, staleSeconds: number | null): Promise<RunState[]> {
    const where = staleSeconds === null ? `"owner" = $1` : `"heartbeat_at" < now() - make_interval(secs => $1)`;
    const { rows } = await this.pool.query(
      `UPDATE ${this.table} SET "status" = 'ended', "owner" = NULL, "approval" = NULL, "updated_at" = now()
       WHERE "status" = 'running' AND ${where} RETURNING *`,
      [staleSeconds === null ? owner : staleSeconds],
    );
    return rows.map(fromRow);
  }
}
