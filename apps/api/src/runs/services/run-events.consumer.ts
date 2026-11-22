import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Redis } from 'ioredis';
import pg from 'pg';
import { rowToApproval, toApprovalDto } from '../../approvals/lib/approval-mapper.js';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { RedisService } from '../../redis/services/redis.service.js';
import type { Run } from '../entities/run.entity.js';
import {
  cleanApproval,
  cleanChangedFiles,
  cleanDelta,
  cleanError,
  cleanMessageText,
  cleanStepFinished,
  cleanStepStarted,
  cleanSummary,
  cleanUsage,
} from '../lib/run-event-data.js';
import {
  parseRunEventEntry,
  RUN_EVENTS_GROUP,
  RUN_EVENTS_STREAM,
  type RunEventType,
  type StoredRunEvent,
  type StreamEntry,
} from '../lib/run-events.js';
import { RunEventsHub } from './run-events.hub.js';
import { type RunEndedEvent, RunHooks } from './run-hooks.js';
import { rowToRun, toRunDto } from '../lib/run-mapper.js';
import { RunStreamsService } from './run-streams.service.js';
import { isActiveStatus, type PersonRef, type RunStatus } from '../lib/run-types.js';

/** Only the API instance holding this Postgres advisory lock reads the stream ("ofre"). */
const LEADER_LOCK = 0x6f66_7265;
const LEADER_RETRY_MS = 5_000;
const BATCH = 100;
const BLOCK_MS = 2_000;
/** A run no worker has picked up after this long fails, with a message saying so. */
export const QUEUE_TIMEOUT_MINUTES = 10;
const SWEEP_EVERY_MS = 30_000;

/** `now()` in a column update. */
const NOW = Symbol('now');
type ColumnValue = string | number | boolean | null | object | typeof NOW;

interface Applied {
  /** The event's data as stored; a function when it needs the run after the update. */
  data: Record<string, unknown> | ((run: Run) => Record<string, unknown>);
  changes?: Record<string, ColumnValue>;
  ended?: boolean;
}

interface Stored {
  event?: StoredRunEvent;
  ended?: RunEndedEvent;
}

function compareIds(a: string, b: string): number {
  const [aMs, aSeq] = a.split('-').map(Number) as [number, number];
  const [bMs, bSeq] = b.split('-').map(Number) as [number, number];
  return aMs - bMs || aSeq - bSeq;
}

/**
 * Reads the worker's events from `otterflo:run-events` (consumer group `api`), numbers and
 * stores them, applies them (run status, approvals, the chat's assistant messages), tells every
 * API instance about them, and calls the run-ended listeners.
 *
 * Several API instances can run: only the one holding a Postgres advisory lock reads, and it
 * writes on the connection that holds the lock, so a run's events are stored in stream order
 * even across a takeover. Delivery is at least once; each entry's stream id is stored, so a
 * redelivered entry is a no-op. An entry is acknowledged only after it is stored.
 */
@Injectable()
export class RunEventsConsumer implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(RunEventsConsumer.name);
  private readonly consumer = `api-${hostname()}`;
  private redis: Redis | null = null;
  private client: pg.Client | null = null;
  private running = false;
  private loop: Promise<void> | null = null;

  constructor(
    private readonly redisService: RedisService,
    private readonly hub: RunEventsHub,
    private readonly hooks: RunHooks,
    private readonly streams: RunStreamsService,
    @InjectEnv() private readonly env: Env,
  ) {}

  onApplicationBootstrap(): void {
    // A dedicated connection: XREADGROUP BLOCK holds it.
    this.redis = this.redisService.client.duplicate({ maxRetriesPerRequest: null });
    this.redis.on('error', () => undefined);
    this.running = true;
    this.loop = this.run();
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.running = false;
    this.redis?.disconnect();
    // Closing the connection releases the lock, so another instance takes over at once.
    await this.client?.end().catch(() => undefined);
    await this.loop;
  }

  private async run(): Promise<void> {
    while (this.running) {
      const client = new pg.Client({ connectionString: this.env.DATABASE_URL, application_name: 'otterflo-api-run-events' });
      client.on('error', () => undefined);
      try {
        await client.connect();
        const { rows } = await client.query<{ locked: boolean }>('SELECT pg_try_advisory_lock($1) AS "locked"', [LEADER_LOCK]);
        if (!rows[0]?.locked) {
          await client.end().catch(() => undefined);
          await sleep(LEADER_RETRY_MS);
          continue;
        }
        this.client = client;
        this.logger.log('Reading run events (this API instance holds the lock)');
        await this.lead(client);
      } catch (error) {
        if (!this.running) break;
        this.logger.warn(`Run events: ${error instanceof Error ? error.message : String(error)}; retrying`);
        await sleep(2_000);
      } finally {
        this.client = null;
        await client.end().catch(() => undefined);
      }
    }
  }

  /** The loop of the instance that holds the lock. */
  private async lead(client: pg.Client): Promise<void> {
    await this.ensureGroup();
    await this.refireHooks(client);
    let lastSweep = 0;
    while (this.running) {
      if (Date.now() - lastSweep > SWEEP_EVERY_MS) {
        lastSweep = Date.now();
        await this.sweepQueued(client);
      }
      const reply = (await this.redis!.xreadgroup(
        'GROUP',
        RUN_EVENTS_GROUP,
        this.consumer,
        'COUNT',
        BATCH,
        'BLOCK',
        BLOCK_MS,
        'STREAMS',
        RUN_EVENTS_STREAM,
        '>',
      )) as Array<[string, StreamEntry[]]> | null;
      const fresh = reply?.[0]?.[1] ?? [];
      // Entries another reader took but never stored (a previous holder of the lock) come first,
      // in stream order, so a takeover never reorders a run's events.
      const pending = await this.claimPending();
      const byId = new Map<string, StreamEntry>();
      for (const entry of [...pending, ...fresh]) byId.set(entry[0], entry);
      const entries = [...byId.values()].sort((a, b) => compareIds(a[0], b[0]));
      for (const entry of entries) await this.handle(client, entry);
    }
  }

  private async ensureGroup(): Promise<void> {
    try {
      await this.redis!.xgroup('CREATE', RUN_EVENTS_STREAM, RUN_EVENTS_GROUP, '0', 'MKSTREAM');
    } catch (error) {
      if (!String(error).includes('BUSYGROUP')) throw error;
    }
  }

  /** Every entry still pending in the group, whoever read it. Only the lock holder stores, so they are all ours now. */
  private async claimPending(): Promise<StreamEntry[]> {
    const claimed: StreamEntry[] = [];
    let cursor = '0-0';
    do {
      const [next, entries] = (await this.redis!.xautoclaim(RUN_EVENTS_STREAM, RUN_EVENTS_GROUP, this.consumer, 0, cursor, 'COUNT', BATCH)) as [
        string,
        StreamEntry[],
      ];
      claimed.push(...entries);
      cursor = next;
    } while (cursor !== '0-0' && this.running);
    return claimed;
  }

  private async handle(client: pg.Client, entry: StreamEntry): Promise<void> {
    const [streamId, fields] = entry;
    // Entries trimmed from the stream come back from XAUTOCLAIM without fields.
    const stored = Array.isArray(fields) ? await this.store(client, streamId, fields) : {};
    await this.redis!.xack(RUN_EVENTS_STREAM, RUN_EVENTS_GROUP, streamId);
    if (stored.event) await this.hub.publish(stored.event);
    if (stored.ended) await this.fireEnded(client, stored.ended);
  }

  /** Stores one entry and applies it, in one transaction on the lock's connection. */
  private async store(client: pg.Client, streamId: string, fields: string[]): Promise<Stored> {
    const parsed = parseRunEventEntry(fields);
    if ('skip' in parsed) {
      this.logger.warn(`Skipping run event ${streamId}: ${parsed.skip}`);
      return {};
    }
    const { runId, type, data } = parsed.event;
    await client.query('BEGIN');
    try {
      const seen = await client.query('SELECT 1 FROM "run_events" WHERE "stream_id" = $1', [streamId]);
      if (seen.rowCount) {
        await client.query('COMMIT');
        return {};
      }
      const found = await client.query(
        `SELECT r.*, u."name" AS "person_name", u."email" AS "person_email"
         FROM "runs" r JOIN "users" u ON u."id" = r."started_by" WHERE r."id" = $1 FOR UPDATE OF r`,
        [runId],
      );
      const row = found.rows[0] as Record<string, unknown> | undefined;
      if (!row) {
        await client.query('COMMIT');
        this.logger.warn(`Skipping run event ${streamId}: no run ${runId}`);
        return {};
      }
      const run = rowToRun(row);
      const person: PersonRef = { userId: run.startedBy, name: String(row.person_name ?? '').trim() || String(row.person_email ?? '') };
      // A run takes no events after its last one.
      if (run.finishedAt) {
        await client.query('COMMIT');
        return {};
      }
      const applied = await this.apply(client, run, person, type, data);
      if (!applied) {
        await client.query('COMMIT');
        this.logger.warn(`Skipping run event ${streamId} (${type}): its data is not valid`);
        return {};
      }
      const updated = await this.updateRun(client, run.id, applied.changes ?? {});
      const eventData = typeof applied.data === 'function' ? applied.data(updated) : applied.data;
      await client.query(`INSERT INTO "run_events" ("run_id", "seq", "type", "data", "stream_id") VALUES ($1, $2, $3, $4, $5)`, [
        run.id,
        updated.lastSeq,
        type,
        JSON.stringify(eventData),
        streamId,
      ]);
      await client.query('COMMIT');
      const event: StoredRunEvent = { runId: run.id, seq: updated.lastSeq, type, data: eventData };
      return { event, ended: applied.ended ? this.endedEvent(updated, person) : undefined };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  /** What an event changes, and the data stored with it. Null: invalid data, nothing stored. */
  private async apply(client: pg.Client, run: Run, person: PersonRef, type: RunEventType, data: Record<string, unknown>): Promise<Applied | null> {
    switch (type) {
      case 'run.started': {
        const changes: Record<string, ColumnValue> = {};
        if (run.status === 'queued') changes.status = 'running';
        if (!run.startedAt) changes.started_at = NOW;
        return { changes, data: (updated) => ({ run: toRunDto(updated, person.name) }) };
      }
      case 'message.delta': {
        const text = cleanDelta(data.text);
        return text ? { data: { text } } : null;
      }
      case 'message.completed': {
        const text = cleanMessageText(data.text);
        if (!text?.trim()) return null;
        let messageId: string | null = null;
        if (run.kind === 'chat' && run.chatId) {
          const saved = await client.query<{ id: string }>(
            `INSERT INTO "chat_messages" ("chat_id", "role", "content", "attachments", "author_name", "author_agent", "author_user_id", "run_id")
             VALUES ($1, 'assistant', $2, '[]', $3, $4, $5, $6) RETURNING "id"`,
            [run.chatId, text, person.name, JSON.stringify({ id: run.agent.id, name: run.agent.name }), run.startedBy, run.id],
          );
          messageId = saved.rows[0]!.id;
          await client.query(`UPDATE "chats" SET "updated_at" = now() WHERE "id" = $1`, [run.chatId]);
        }
        return { data: { messageId, text } };
      }
      case 'step.started': {
        const step = cleanStepStarted(data);
        return step ? { data: { ...step } } : null;
      }
      case 'step.finished': {
        const step = cleanStepFinished(data);
        return step ? { data: { ...step } } : null;
      }
      case 'approval.requested': {
        const approval = cleanApproval(data.approval);
        if (!approval) return null;
        // A run someone already stopped gets the approval, but nobody is asked.
        const status = isActiveStatus(run.status) ? 'pending' : 'canceled';
        const inserted = await client.query(
          `INSERT INTO "approvals" ("id", "run_id", "workspace_id", "requested_for", "tool", "title", "details", "input", "status", "source", "expires_at")
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT ("id") DO NOTHING RETURNING *`,
          [
            approval.id,
            run.id,
            run.workspaceId,
            run.startedBy,
            approval.tool,
            approval.title,
            approval.details,
            JSON.stringify(approval.input),
            status,
            approval.source,
            approval.expiresAt,
          ],
        );
        const row = inserted.rows[0] as Record<string, unknown> | undefined;
        if (!row) return null;
        const changes: Record<string, ColumnValue> = status === 'pending' ? { status: 'waiting_approval' } : {};
        return { changes, data: { approval: toApprovalDto(rowToApproval(row), run, person.name) } };
      }
      case 'approval.resolved': {
        // Nobody answered a tool call the MCP server held: the card goes, if it is still open.
        const expired = data.status === 'expired';
        if (expired && isUuid(data.approvalId)) {
          await client.query(
            `UPDATE "approvals" SET "status" = 'expired', "decided_at" = now() WHERE "id" = $1 AND "run_id" = $2 AND "status" = 'pending'`,
            [data.approvalId, run.id],
          );
        }
        const open = await client.query(`SELECT 1 FROM "approvals" WHERE "run_id" = $1 AND "status" = 'pending' LIMIT 1`, [run.id]);
        const changes: Record<string, ColumnValue> = run.status === 'waiting_approval' && !open.rowCount ? { status: 'running' } : {};
        const status = expired ? 'expired' : data.decision === 'deny' ? 'denied' : 'allowed';
        return { changes, data: { approvalId: data.approvalId, status, decision: expired ? null : data.decision, by: expired ? null : data.by } };
      }
      case 'run.stopped': {
        await this.cancelApprovals(client, run.id);
        const by = (data.by && typeof data.by === 'object' ? data.by : null) as PersonRef | null;
        const changes: Record<string, ColumnValue> = isActiveStatus(run.status) ? { status: 'stopped', stopped_by: by } : {};
        return { changes, data: { by } };
      }
      case 'run.finished': {
        await this.cancelApprovals(client, run.id);
        const status: RunStatus = data.status === 'stopped' ? 'stopped' : 'finished';
        const summary = cleanSummary(data.summary);
        const usage = cleanUsage(data.usage);
        const changedFiles = cleanChangedFiles(data.changedFiles);
        const conflicts = cleanChangedFiles(data.conflicts);
        return {
          changes: { status, summary, usage, changed_files: changedFiles, conflicts, finished_at: NOW },
          data: { status, summary, usage, changedFiles, conflicts },
          ended: true,
        };
      }
      case 'run.failed': {
        await this.cancelApprovals(client, run.id);
        const error = cleanError(data.error);
        const changes: Record<string, ColumnValue> = { status: 'failed', error, finished_at: NOW };
        if (data.usage) changes.usage = cleanUsage(data.usage);
        if (data.changedFiles) changes.changed_files = cleanChangedFiles(data.changedFiles);
        if (data.conflicts) changes.conflicts = cleanChangedFiles(data.conflicts);
        if (data.summary) changes.summary = cleanSummary(data.summary);
        return { changes, data: { error }, ended: true };
      }
    }
  }

  private async cancelApprovals(client: pg.Client, runId: string): Promise<void> {
    await client.query(`UPDATE "approvals" SET "status" = 'canceled' WHERE "run_id" = $1 AND "status" = 'pending'`, [runId]);
  }

  /** Numbers the event (`last_seq`) and applies `changes`; returns the run as updated. */
  private async updateRun(client: pg.Client, runId: string, changes: Record<string, ColumnValue>): Promise<Run> {
    const params: unknown[] = [runId];
    const sets = ['"last_seq" = "last_seq" + 1', '"updated_at" = now()'];
    for (const [column, value] of Object.entries(changes)) {
      if (value === NOW) {
        sets.push(`"${column}" = now()`);
      } else {
        params.push(value !== null && typeof value === 'object' ? JSON.stringify(value) : value);
        sets.push(`"${column}" = $${params.length}`);
      }
    }
    const { rows } = await client.query(`UPDATE "runs" SET ${sets.join(', ')} WHERE "id" = $1 RETURNING *`, params);
    return rowToRun(rows[0] as Record<string, unknown>);
  }

  private endedEvent(run: Run, person: PersonRef): RunEndedEvent {
    return {
      runId: run.id,
      workspaceId: run.workspaceId,
      kind: run.kind,
      ...(run.chatId ? { chatId: run.chatId } : {}),
      ...(run.taskId ? { taskId: run.taskId } : {}),
      status: run.status,
      summary: run.summary ?? run.error,
      changedFiles: run.changedFiles ?? [],
      startedBy: person,
    };
  }

  private async fireEnded(client: pg.Client, event: RunEndedEvent): Promise<void> {
    await this.hooks.ended(event);
    await client.query(`UPDATE "runs" SET "ended_hook_at" = now() WHERE "id" = $1`, [event.runId]);
  }

  /** Runs that ended while no instance could call their listeners (it stopped first). */
  private async refireHooks(client: pg.Client): Promise<void> {
    const { rows } = await client.query(
      `SELECT r.*, u."name" AS "person_name", u."email" AS "person_email" FROM "runs" r JOIN "users" u ON u."id" = r."started_by"
       WHERE r."finished_at" IS NOT NULL AND r."ended_hook_at" IS NULL AND r."finished_at" > now() - interval '1 day'
       ORDER BY r."finished_at" LIMIT 500`,
    );
    for (const row of rows as Array<Record<string, unknown>>) {
      const run = rowToRun(row);
      const name = String(row.person_name ?? '').trim() || String(row.person_email ?? '');
      await this.fireEnded(client, this.endedEvent(run, { userId: run.startedBy, name }));
    }
  }

  /** Fails runs no worker picked up in time, so they don't wait forever. */
  private async sweepQueued(client: pg.Client): Promise<void> {
    const { rows } = await client.query<{ id: string }>(
      `SELECT "id" FROM "runs" WHERE "status" = 'queued' AND "finished_at" IS NULL
       AND "created_at" < now() - make_interval(mins => $1) LIMIT 100`,
      [QUEUE_TIMEOUT_MINUTES],
    );
    for (const { id } of rows) {
      await this.streams.appendEvent(id, 'run.failed', {
        error: `No agent worker picked up this run within ${QUEUE_TIMEOUT_MINUTES} minutes. Check that the agent worker is running, then try again.`,
      });
    }
  }
}
