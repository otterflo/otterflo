import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Redis } from 'ioredis';
import type { DataSource } from 'typeorm';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { AppError, notFound, unauthorized, unavailable } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { BUSY_SECONDS, busyKey } from '../../run-locations/lib/runner-rows.js';
import { entryFields, RUN_CONTROL_STREAM, type StreamEntry } from '../../runs/lib/run-events.js';
import { deriveSourceKey, open, replyAad, requestAad, seal } from '../../sources/lib/envelope.js';
import { sourceReplyKey, SOURCE_REPLY_TTL_SECONDS } from '../../sources/lib/source-channel.js';
import type { WorkAnswer, WorkItem } from '../dto/runners.dto.js';
import type { Runner } from '../entities/runner.entity.js';
import {
  CONTROL_BRIDGE_GROUP,
  DEFAULT_WAIT_SECONDS,
  inboxKey,
  type InboxItem,
  MAX_WAIT_SECONDS,
  pendingSourceKey,
  type RunnerControl,
  type RunnerServes,
} from '../lib/runner-types.js';
import { belowMinVersion, updateRequiredMessage } from '../lib/runner-heartbeat.js';
import { RunnerReleasesService } from './runner-releases.service.js';
import { RunnersService } from './runners.service.js';

const STREAM_ID = /^\d{1,20}-\d{1,20}$/;
/** Runs one poll lists at most. */
const RUNS_PER_POLL = 20;
const ITEMS_PER_POLL = 50;
/** Ended sessions a poll from the start lists at most. */
const ENDED_SESSIONS_PER_POLL = 100;
const CONTROL_TYPES = new Set(['stop', 'resume', 'hold', 'release', 'message', 'drop_message', 'rules']);

export interface WorkQuery {
  wait?: number;
  after?: string;
  /** False: leave runs out (the runner is at its concurrency). */
  runs?: boolean;
}

/**
 * A remote runner's channel (contracts/remote-runners.md, "The channel"): the work poll, which
 * reads the runner's inbox and the runs queued for it; source requests to the runner that serves
 * them and their replies; and the control messages of runner runs, passed on from
 * `otterflo:run-control` to their runner's inbox.
 *
 * Source requests and replies stay sealed in Redis with the key derived from AGENTS_SERVICE_TOKEN,
 * as for server runners: this service opens a request only to hand it to its runner over HTTPS,
 * and seals the reply before it goes to the waiting API instance.
 */
@Injectable()
export class RunnerChannelService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(RunnerChannelService.name);
  private readonly key: Buffer | null;
  private readonly consumer = `api-${hostname()}`;
  private bridge: Redis | null = null;
  private running = false;
  private loop: Promise<void> | null = null;

  constructor(
    private readonly redis: RedisService,
    private readonly runners: RunnersService,
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectEnv() env: Env,
    private readonly releases: RunnerReleasesService,
  ) {
    this.key = env.AGENTS_SERVICE_TOKEN ? deriveSourceKey(env.AGENTS_SERVICE_TOKEN) : null;
  }

  onApplicationBootstrap(): void {
    // A dedicated connection: XREADGROUP BLOCK holds it.
    this.bridge = this.redis.client.duplicate({ maxRetriesPerRequest: null });
    this.bridge.on('error', () => undefined);
    this.running = true;
    this.loop = this.bridgeControl();
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.running = false;
    this.bridge?.disconnect();
    await this.loop?.catch(() => undefined);
  }

  // --- the work poll -------------------------------------------------------------------------

  /**
   * The runner's work: the runs queued for it that nobody claimed, and what its inbox holds after
   * `after`. Waits up to `wait` seconds when there is none. 401 once the runner is revoked.
   */
  async work(runner: Runner, query: WorkQuery, signal?: AbortSignal): Promise<WorkAnswer> {
    await this.runners.touch(runner.id);
    // A runner older than the release this server takes work from gets none, saying how to update ("Updates").
    const minVersion = this.releases.known()?.minVersion ?? null;
    if (belowMinVersion(runner.version, minVersion)) {
      throw new AppError('upgrade_required', updateRequiredMessage(runner.name, runner.version!, minVersion!), 426, { version: runner.version, minVersion });
    }
    const key = inboxKey(runner.id);
    const wait = Math.min(Math.max(Math.floor(query.wait ?? DEFAULT_WAIT_SECONDS), 0), MAX_WAIT_SECONDS);
    const withRuns = query.runs !== false;
    if (!withRuns) void this.redis.client.set(busyKey(runner.id), '1', 'EX', BUSY_SECONDS).catch(() => undefined);
    let cursor = query.after && STREAM_ID.test(query.after) ? query.after : await this.tail(key);
    let entries = await this.read(key, cursor, 0);
    let runs = withRuns ? await this.queuedRuns(runner.id) : [];
    // A poll from the start (the runner started again) also hears of the sessions ended while it was away.
    const ended = !query.after && (runner.serves as RunnerServes | null)?.sessions === true ? await this.endedSessions(runner.id) : [];
    if (!entries.length && !runs.length && !ended.length && wait > 0 && !signal?.aborted) {
      entries = await this.read(key, cursor, wait * 1000, signal);
      if (withRuns && entries.some(([, fields]) => parseItem(fields)?.type === 'run')) runs = await this.queuedRuns(runner.id);
    }
    const items: WorkItem[] = [...runs.map((runId): WorkItem => ({ type: 'run', runId })), ...ended];
    for (const [id, fields] of entries) {
      cursor = id;
      const item = parseItem(fields);
      if (!item) continue;
      if (item.type === 'revoked') throw unauthorized('This runner token is not valid. It may have been revoked.');
      if (item.type === 'source') {
        const request = this.openRequest(item.id, item.sealed);
        if (request) items.push({ type: 'source', request });
      } else if (item.type === 'control') {
        items.push({ type: 'control', control: { ...item.control } });
      } else if (item.type === 'session') {
        items.push({ type: 'session', session: { id: item.session.id, action: 'end', reason: item.session.reason ?? null } });
      }
    }
    return { cursor, items };
  }

  /**
   * The runner's sessions that ended in the last day (contracts/run-locations.md, "Sessions on a
   * server"), as `session` items: its inbox is read from now on, so a runner that was away hears of
   * them here. Ending one twice changes nothing on the runner.
   */
  private async endedSessions(runnerId: string): Promise<WorkItem[]> {
    const rows: Array<{ id: string; end_reason: string | null }> = await this.dataSource.query(
      `SELECT "id", "end_reason" FROM "agent_sessions" WHERE "key" LIKE $1 AND "ended_at" > now() - interval '1 day' ORDER BY "ended_at" DESC LIMIT $2`,
      [`runner:${runnerId}:%`, ENDED_SESSIONS_PER_POLL],
    );
    return rows.map((row) => ({ type: 'session', session: { id: row.id, action: 'end', reason: row.end_reason } }));
  }

  /** The id of the inbox's last entry: a poll without `after` starts from now. */
  private async tail(key: string): Promise<string> {
    const last = (await this.redis.client.xrevrange(key, '+', '-', 'COUNT', 1)) as StreamEntry[];
    return last[0]?.[0] ?? '0-0';
  }

  /** Entries after `cursor`; with `blockMs`, waits that long for one on a connection of its own. */
  private async read(key: string, cursor: string, blockMs: number, signal?: AbortSignal): Promise<StreamEntry[]> {
    if (!blockMs) {
      return (await this.redis.client.xrange(key, `(${cursor}`, '+', 'COUNT', ITEMS_PER_POLL)) as StreamEntry[];
    }
    const reader = this.redis.client.duplicate({ maxRetriesPerRequest: 1 });
    reader.on('error', () => undefined);
    const hangUp = () => reader.disconnect();
    signal?.addEventListener('abort', hangUp, { once: true });
    try {
      const reply = (await reader.xread('COUNT', ITEMS_PER_POLL, 'BLOCK', blockMs, 'STREAMS', key, cursor)) as Array<[string, StreamEntry[]]> | null;
      return reply?.[0]?.[1] ?? [];
    } catch (error) {
      if (signal?.aborted) return [];
      throw error;
    } finally {
      signal?.removeEventListener('abort', hangUp);
      reader.disconnect();
    }
  }

  private async queuedRuns(runnerId: string): Promise<string[]> {
    const rows: Array<{ id: string }> = await this.dataSource.query(
      `SELECT "id" FROM "runs" WHERE "runner_id" = $1 AND "status" = 'queued' AND "claimed_at" IS NULL AND "finished_at" IS NULL
       ORDER BY "created_at" LIMIT $2`,
      [runnerId, RUNS_PER_POLL],
    );
    return rows.map((row) => row.id);
  }

  /** A sealed source request, opened for its runner; null when it can't be opened or has expired. */
  private openRequest(id: string, sealed: string): Record<string, unknown> | null {
    if (!this.key) return null;
    const opened = open(this.key, requestAad(id), sealed);
    if (!opened) {
      this.logger.warn(`Source request ${id}: it can't be opened with this API's AGENTS_SERVICE_TOKEN`);
      return null;
    }
    try {
      const request = JSON.parse(opened.toString('utf8')) as Record<string, unknown>;
      const expires = typeof request.expiresAt === 'string' ? Date.parse(request.expiresAt) : NaN;
      return Number.isFinite(expires) && expires > Date.now() ? request : null;
    } catch {
      return null;
    }
  }

  // --- source requests -----------------------------------------------------------------------

  /**
   * Hands a sealed source request to the runner that serves its source, and remembers which runner
   * that was until the reply lands or `waitMs` passes.
   */
  async sendSource(runnerId: string, id: string, sealed: string, waitMs: number): Promise<void> {
    await this.redis.client.set(pendingSourceKey(id), runnerId, 'PX', waitMs + 5_000);
    await this.runners.inbox(runnerId, { type: 'source', id, sealed });
  }

  /**
   * A runner's reply to a source request it was sent, once: sealed, it goes on the list the asking
   * API instance waits on. 404 for a request it wasn't sent, or that expired or was answered.
   */
  async reply(runner: Runner, requestId: string, body: unknown): Promise<void> {
    const missing = notFound('No source request with that id is waiting for this runner.');
    if (!isUuid(requestId)) throw missing;
    if (!this.key) throw unavailable('Data sources need AGENTS_SERVICE_TOKEN set in the API.');
    const pending = pendingSourceKey(requestId);
    const owner = await this.redis.client.get(pending);
    if (owner !== runner.id) throw missing;
    // Once: a second reply finds nothing waiting.
    if (!(await this.redis.client.del(pending))) throw missing;
    const reply = cleanReply(body);
    const sealed = seal(this.key, replyAad(requestId), Buffer.from(JSON.stringify(reply), 'utf8'));
    const key = sourceReplyKey(requestId);
    await this.redis.client.multi().rpush(key, sealed).expire(key, SOURCE_REPLY_TTL_SECONDS).exec();
  }

  // --- control messages ----------------------------------------------------------------------

  /**
   * Passes control messages for runner runs from `otterflo:run-control` to their runner's inbox,
   * with a consumer group of the API's own, so server runners' reading is untouched.
   */
  private async bridgeControl(): Promise<void> {
    const redis = this.bridge!;
    let from = '0';
    while (this.running) {
      try {
        await redis.xgroup('CREATE', RUN_CONTROL_STREAM, CONTROL_BRIDGE_GROUP, '$', 'MKSTREAM').catch((error: unknown) => {
          if (!String(error).includes('BUSYGROUP')) throw error;
        });
        for (;;) {
          if (!this.running) return;
          // This consumer's own unacknowledged entries first (after a restart), then new ones.
          const reply = (
            from === '>'
              ? await redis.xreadgroup('GROUP', CONTROL_BRIDGE_GROUP, this.consumer, 'COUNT', 50, 'BLOCK', 2_000, 'STREAMS', RUN_CONTROL_STREAM, '>')
              : await redis.xreadgroup('GROUP', CONTROL_BRIDGE_GROUP, this.consumer, 'COUNT', 50, 'STREAMS', RUN_CONTROL_STREAM, from)
          ) as Array<[string, StreamEntry[]]> | null;
          const entries = reply?.[0]?.[1] ?? [];
          if (from === '0' && !entries.length) {
            from = '>';
            continue;
          }
          if (entries.length) await this.passOn(entries);
        }
      } catch (error) {
        if (!this.running) return;
        this.logger.warn(`Passing control messages on to remote runners: ${String(error)}; retrying`);
        await sleep(2_000);
      }
    }
  }

  private async passOn(entries: StreamEntry[]): Promise<void> {
    const controls = entries.map(([id, fields]) => ({ id, control: parseControl(entryFields(fields)) }));
    const runIds = [...new Set(controls.flatMap(({ control }) => (control ? [control.runId] : [])))];
    const rows: Array<{ id: string; runner_id: string }> = runIds.length
      ? await this.dataSource.query(`SELECT "id", "runner_id" FROM "runs" WHERE "id" = ANY($1::uuid[]) AND "runner_id" IS NOT NULL`, [runIds])
      : [];
    const runners = new Map(rows.map((row) => [row.id, row.runner_id]));
    for (const { control } of controls) {
      const runnerId = control ? runners.get(control.runId) : undefined;
      if (control && runnerId) await this.runners.inbox(runnerId, { type: 'control', control });
    }
    await this.bridge!.xack(RUN_CONTROL_STREAM, CONTROL_BRIDGE_GROUP, ...entries.map(([id]) => id));
  }
}

function parseItem(fields: string[]): InboxItem | null {
  const { item } = entryFields(fields);
  if (!item) return null;
  try {
    const parsed = JSON.parse(item) as InboxItem;
    return parsed && typeof parsed === 'object' && typeof parsed.type === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

/** A control message as `otterflo:run-control` has it, for a runner's inbox. */
export function parseControl(fields: Record<string, string>): RunnerControl | null {
  const { runId, type } = fields;
  if (!isUuid(runId) || !type || !CONTROL_TYPES.has(type)) return null;
  const control: RunnerControl = { runId, type: type as RunnerControl['type'] };
  if (fields.approvalId) control.approvalId = fields.approvalId;
  // A move's stop: commit and push the conversation's branches first (contracts/github.md, "Moving keeps the code").
  if (type === 'stop' && fields.reason === 'moved') {
    control.reason = 'moved';
    control.from = fields.from || null;
  }
  // A person's message sent while the run works, and its removal (contracts/agent-runs.md, "Messages while a run works").
  if (type === 'message' || type === 'drop_message') {
    if (!isUuid(fields.messageId)) return null;
    control.messageId = fields.messageId;
  }
  if (type === 'message') {
    if (!fields.text || (fields.delivery !== 'steer' && fields.delivery !== 'follow_up')) return null;
    control.text = fields.text;
    control.name = fields.name ?? '';
    control.delivery = fields.delivery;
  }
  // A run's new rules (a plan approved: contracts/agent-runs.md, "Plan first"), as an object; one that can't be read is dropped.
  if (type === 'rules') {
    const rules = parseRules(fields.rules);
    if (!rules) return null;
    control.rules = rules;
  }
  if (type === 'resume') {
    control.decision = fields.decision;
    control.message = fields.message || null;
    try {
      control.by = fields.by ? (JSON.parse(fields.by) as RunnerControl['by']) : null;
    } catch {
      control.by = null;
    }
  }
  return control;
}

/** A `rules` control's rules: an object of at least one tool's rule, else null. */
function parseRules(value: string | undefined): Record<string, string> | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const rules = Object.fromEntries(Object.entries(parsed).filter(([, rule]) => rule === 'allowed' || rule === 'ask' || rule === 'off')) as Record<string, string>;
    return Object.keys(rules).length ? rules : null;
  } catch {
    return null;
  }
}

/** A runner's reply, kept to its two shapes: `{ ok: true, result }` or `{ ok: false, error }`. */
export function cleanReply(body: unknown): Record<string, unknown> {
  const reply = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  if (reply.ok === true) return { ok: true, result: reply.result ?? null };
  const error = (reply.error && typeof reply.error === 'object' ? reply.error : {}) as Record<string, unknown>;
  const codes = ['rejected', 'query_failed', 'unreachable', 'timeout', 'internal'];
  return {
    ok: false,
    error: {
      code: typeof error.code === 'string' && codes.includes(error.code) ? error.code : 'internal',
      message: typeof error.message === 'string' && error.message.trim() ? error.message.slice(0, 2_000) : 'The runner could not answer.',
      ...(typeof error.sqlstate === 'string' && /^[0-9A-Z]{5}$/.test(error.sqlstate) ? { sqlstate: error.sqlstate } : {}),
    },
  };
}
