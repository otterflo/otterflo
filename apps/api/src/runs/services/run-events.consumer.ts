import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Redis } from 'ioredis';
import pg from 'pg';
import type { DataSource } from 'typeorm';
import { rowToApproval, toApprovalDto } from '../../approvals/lib/approval-mapper.js';
import { DECISION_CARD_SQL, isDecisionCard } from '../../approvals/lib/decision-cards.js';
import { cardToReplace, closeReplaced } from '../../approvals/lib/replaced-cards.js';
import { replacesOf } from '../../approvals/lib/write-cards.js';
import { isUuid } from '../../common/lib/ids.js';
import { clipText, safeJson, safeText } from '../../common/lib/safe-text.js';
import { isHelperResultTool, OTTERFLO_SERVER, RECALL_USE_REF } from '../../sharing/lib/step-places.js';
import { SANDBOX_TOOLS } from '../../tool-rules/lib/tool-catalog.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { iamAuthOf, type PgConnection, pgConnection } from '../../database/lib/database-connection.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { ACCOUNT_USE_ROWS, HELPER_USE_REF, isPluginCallTool, PLUGIN_USE_REF } from '../../sharing/lib/plugin-uses.js';
import { isSourceTool, useKey, usesOfKeys } from '../../sharing/lib/source-uses.js';
import { HelperUsesService } from '../../sharing/services/helper-uses.service.js';
import { PluginUsesService } from '../../sharing/services/plugin-uses.service.js';
import { ShareRootsService, type StepUse } from '../../sharing/services/share-roots.service.js';
import { SourceUsesService } from '../../sharing/services/source-uses.service.js';
import type { Run } from '../entities/run.entity.js';
import type { RunRootKind } from '../entities/run-root.entity.js';
import { MAP_ROOTS_REF, MAP_ROOTS_SEQ } from '../../workspace-map/lib/chat-scope.js';
import {
  cleanApproval,
  cleanChangedFiles,
  cleanDelta,
  cleanError,
  cleanMessageDelivered,
  cleanMessageText,
  cleanPerson,
  cleanPlanEntries,
  cleanRouted,
  cleanPushed,
  cleanStepFinished,
  cleanStepStarted,
  cleanSummary,
  cleanUnpushed,
  cleanUsage,
  cleanUsedSources,
  cleanViewRoots,
  MAX_USED_AT_ONCE,
  redactedEventData,
} from '../lib/run-event-data.js';
import {
  entryFields,
  FINAL_EVENT_TYPES,
  parseRunEventEntry,
  RUN_EVENTS_GROUP,
  RUN_EVENTS_STREAM,
  type RunEventEntry,
  type RunEventType,
  type StoredRunEvent,
  type StreamEntry,
} from '../lib/run-events.js';
import { cleanPost, finalAnswerText, type SessionEvent } from '../lib/posts.js';
import { answerKey } from '../lib/source-answers.js';
import { runFailedLine } from '../lib/failure-reasons.js';
import { RunEventsHub } from './run-events.hub.js';
import { type RunEndedEvent, RunHooks } from './run-hooks.js';
import { rowToRun, toRunDto } from '../lib/run-mapper.js';
import { RunStreamsService } from './run-streams.service.js';
import { RunStorageService } from './run-storage.service.js';
import { RunSweeps } from './run-sweeps.js';
import { RunEventListeners } from './run-event-listeners.js';
import { RunStepHooks } from './run-step-hooks.js';
import { isActiveStatus, isGoingStatus, type PersonRef, RUN_MODES, type RunMode, type RunStatus, type RunUsage } from '../lib/run-types.js';
import { onMachine } from '../../machines/lib/anthropic-tokens.js';
import { cleanPlanLimit } from '../../machines/lib/machine-types.js';
import { cleanActionDone } from '../lib/action-notices.js';

/** Only the API instance holding this Postgres advisory lock reads the stream ("ofre"). */
const LEADER_LOCK = 0x6f66_7265;
const LEADER_RETRY_MS = 5_000;
const BATCH = 100;
const BLOCK_MS = 2_000;
/** The rule keys of sandbox tools: a runner card for one is a sandbox tool's, whatever the agent. */
const SANDBOX_TOOL_KEYS: ReadonlySet<string> = new Set(SANDBOX_TOOLS.map((tool) => tool.tool));
/** A run no runner has picked up after this long fails, with a message saying so. */
export const QUEUE_TIMEOUT_MINUTES = 10;
/** A stopped run the runner never ended (no event for this long) is ended by the API. */
export const STOP_GRACE_MINUTES = 10;
/** An MCP card still pending this long past `expires_at` lost the instance that held its call. */
const MCP_CARD_GRACE_SECONDS = 60;
/** A decision on a runner's card the run hasn't moved past after this long is sent again. */
const RESUME_GRACE_SECONDS = 60;
/** The same decision is sent again at most this often. */
const RESUME_AGAIN_MS = 5 * 60_000;
const SWEEP_EVERY_MS = 30_000;
/** The leader's queries fail after this long instead of holding the lock (a partition, a stuck lock). */
const STATEMENT_TIMEOUT_MS = 30_000;
const QUERY_TIMEOUT_MS = 45_000;
/** An entry that keeps failing for a reason that isn't the database being away is set aside after this many deliveries. */
const MAX_DELIVERIES = 10;
/** Run-ended hooks run next to the event loop, a few at a time. */
const HOOK_CONCURRENCY = 4;
/** How long shutdown waits for hooks that are running. */
const HOOK_SHUTDOWN_MS = 5_000;

/** A decision's message from an event, when the card has none on record. */
const cleanReason = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? clipText(value.trim(), 2000) : null);

/** `now()` in a column update. */
const NOW = Symbol('now');
type ColumnValue = string | number | boolean | null | object | typeof NOW;

interface Applied {
  /** The event's data as stored; a function when it needs the run after the update. */
  data: Record<string, unknown> | ((run: Run) => Record<string, unknown>);
  changes?: Record<string, ColumnValue>;
  ended?: boolean;
  /** Runs in the event's transaction once it is stored, with its `seq`. */
  after?: (seq: number) => Promise<void>;
  /** The card a new one took the place of, for the run it was asked in. */
  replaced?: ReplacedCard;
}

interface ReplacedCard {
  runId: string;
  approvalId: string;
  by: string;
}

/** The `run_roots` ref of what a run's workspace view touched (`view.roots`). */
export const VIEW_ROOTS_REF = 'workspace-view';

/** A chat run: its steps record the share roots they use, for its chat's hidden parts. */
const isChatRun = (run: Run) => run.kind === 'chat' && !!run.chatId;

/** A task run: it records only what it drew from someone's own account (contracts/plugins.md, "Task runs"). */
const isTaskRun = (run: Run) => run.kind === 'task' && !!run.taskId;

interface Stored {
  event?: StoredRunEvent;
  ended?: RunEndedEvent;
  replaced?: ReplacedCard;
}

function compareIds(a: string, b: string): number {
  const [aMs, aSeq] = a.split('-').map(Number) as [number, number];
  const [bMs, bSeq] = b.split('-').map(Number) as [number, number];
  return aMs - bMs || aSeq - bSeq;
}

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** A Postgres error's SQLSTATE, when it has one. */
function sqlState(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code) ? code : null;
}

/**
 * Postgres refused what the entry holds: NUL (22021), half an emoji (22P05, 22P02), other bad
 * data (class 22) or a value too large (class 54). Storing it again can't work.
 */
export function isPoisonError(error: unknown): boolean {
  const code = sqlState(error);
  return !!code && (code.startsWith('22') || code.startsWith('54'));
}

/** The database or the network is away for a moment: the entry waits and is tried again. */
export function isTransientError(error: unknown): boolean {
  const code = sqlState(error);
  if (code) return ['08', '40', '53', '55', '57'].some((prefix) => code.startsWith(prefix));
  const errno = (error as { code?: unknown } | null)?.code;
  if (typeof errno === 'string' && /^E[A-Z]+$/.test(errno)) return true;
  return /connection|terminated|timeout|not queryable/i.test(describe(error));
}

/** Ends a connection, without waiting for good on one a partition left hanging. */
async function closeClient(client: pg.Client): Promise<void> {
  const timer = new AbortController();
  const ended = client.end().then(
    () => true,
    () => true,
  );
  const timedOut = sleep(5_000, false, { signal: timer.signal }).catch(() => true);
  const done = await Promise.race([ended, timedOut]);
  timer.abort();
  if (!done) (client as unknown as { connection?: { stream?: { destroy(): void } } }).connection?.stream?.destroy();
}

/** Data that ends a run whose own last event could not be stored. */
function placeholderData(event: RunEventEntry): Record<string, unknown> {
  if (event.type === 'run.failed') {
    return { error: 'The run failed, and its last event could not be stored.', usage: cleanUsage(event.data.usage) };
  }
  return {
    status: event.data.status === 'stopped' ? 'stopped' : 'finished',
    summary: 'The run ended, and its last event could not be stored.',
    usage: cleanUsage(event.data.usage),
    changedFiles: [],
    conflicts: [],
  };
}

/**
 * Reads the runner's events from `otterflo:run-events` (consumer group `api`), numbers and
 * stores them, applies them (run status, approvals, the chat's assistant messages), tells every
 * API instance about them, and calls the run-ended listeners.
 *
 * Several API instances can run: only the one holding a Postgres advisory lock reads, and it
 * writes on the connection that holds the lock, so a run's events are stored in stream order
 * even across a takeover. Delivery is at least once; each entry's stream id is stored, so a
 * redelivered entry is a no-op. An entry is acknowledged once it is stored, or set aside in
 * `run_event_failures` when it can't be (one bad entry never holds up the others).
 *
 * The run-ended listeners run beside the loop, a few at a time, so a slow one holds up no
 * events. One that fails is called again later, until it succeeds (`ended_hook_next_at`).
 */
@Injectable()
export class RunEventsConsumer implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(RunEventsConsumer.name);
  private readonly consumer = `api-${hostname()}`;
  private redis: Redis | null = null;
  private client: pg.Client | null = null;
  private running = false;
  private loop: Promise<void> | null = null;
  private lastSweep = 0;
  /** Hooks waiting for a place, and the runs whose hooks are running, by run id. */
  private readonly hookQueue = new Map<string, RunEndedEvent>();
  private readonly hooksRunning = new Map<string, Promise<void>>();
  /** Decisions this instance sent again, and when: approval id → ms. */
  private readonly resent = new Map<string, number>();
  /** How its leader connection reaches Postgres: a token per connection with IAM database auth (database-connection.ts). */
  private connection: PgConnection | null = null;

  constructor(
    private readonly redisService: RedisService,
    private readonly hub: RunEventsHub,
    private readonly hooks: RunHooks,
    private readonly streams: RunStreamsService,
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectEnv() private readonly env: Env,
    private readonly shareRoots: ShareRootsService,
    private readonly sourceUses: SourceUsesService,
    private readonly pluginUses: PluginUsesService,
    private readonly runStorage: RunStorageService,
    // Other modules' sweeps, with this one's: the swarms module's (contracts/agent-swarms.md, "Stuck helpers").
    private readonly extraSweeps: RunSweeps,
    // Other modules hear some stored events: the swarms module's helpers (contracts/agent-swarms.md, "Events").
    private readonly listeners: RunEventListeners,
    // What the agents a run started used, which reading their results counts as using (contracts/chat-sharing.md, "Hidden parts").
    private readonly helperUses: HelperUsesService,
    // Other modules hear a step as it starts, with its input: the skills module's "Used the … skill" (contracts/skills.md).
    private readonly stepHooks: RunStepHooks,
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
    if (this.client) await closeClient(this.client);
    await this.loop;
    this.hookQueue.clear();
    // Hooks still running finish (or are called again by the next leader: they never got their mark).
    await Promise.race([Promise.allSettled([...this.hooksRunning.values()]), sleep(HOOK_SHUTDOWN_MS)]);
  }

  /** Sweeps at the next turn of the loop instead of waiting for the next 30 seconds (tests). */
  sweepSoon(): void {
    this.lastSweep = 0;
  }

  private async run(): Promise<void> {
    while (this.running) {
      this.connection ??= pgConnection(this.env.DATABASE_URL, iamAuthOf(this.env));
      const client = new pg.Client({
        ...this.connection,
        application_name: 'otterflo-api-run-events',
        connectionTimeoutMillis: 10_000,
        // A partition must not hold the lock for hours: statements give up, the socket is kept
        // alive, and the server drops a session it no longer hears from (and with it the lock).
        statement_timeout: STATEMENT_TIMEOUT_MS,
        query_timeout: QUERY_TIMEOUT_MS,
        idle_in_transaction_session_timeout: 60_000,
        keepAlive: true,
        keepAliveInitialDelayMillis: 10_000,
        options: '-c tcp_keepalives_idle=30 -c tcp_keepalives_interval=10 -c tcp_keepalives_count=3',
      });
      client.on('error', () => undefined);
      try {
        await client.connect();
        const { rows } = await client.query<{ locked: boolean }>('SELECT pg_try_advisory_lock($1) AS "locked"', [LEADER_LOCK]);
        if (!rows[0]?.locked) {
          await closeClient(client);
          await sleep(LEADER_RETRY_MS);
          continue;
        }
        this.client = client;
        this.logger.log('Reading run events (this API instance holds the lock)');
        await this.lead(client);
      } catch (error) {
        if (!this.running) break;
        this.logger.warn(`Run events: ${describe(error)}; retrying`);
        await sleep(2_000);
      } finally {
        this.client = null;
        await closeClient(client);
      }
    }
  }

  /** The loop of the instance that holds the lock. */
  private async lead(client: pg.Client): Promise<void> {
    await this.ensureGroup();
    this.lastSweep = 0;
    while (this.running) {
      if (Date.now() - this.lastSweep > SWEEP_EVERY_MS) {
        this.lastSweep = Date.now();
        await this.sweep(client);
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
    let stored: Stored = {};
    // Entries trimmed from the stream come back from XAUTOCLAIM without fields.
    if (Array.isArray(fields)) {
      const parsed = parseRunEventEntry(fields);
      if ('skip' in parsed) {
        this.logger.warn(`Skipping run event ${streamId}: ${parsed.skip}`);
      } else {
        try {
          stored = await this.store(client, streamId, parsed.event);
        } catch (error) {
          // The database is away: the entry stays pending, and the leader starts over.
          if (isTransientError(error)) throw error;
          // Anything else is tried a few times (a bug fixed by a restart), then set aside.
          if (!isPoisonError(error) && (await this.deliveries(streamId)) < MAX_DELIVERIES) throw error;
          stored = await this.setAside(client, streamId, fields, parsed.event, error);
        }
      }
    }
    await this.redis!.xack(RUN_EVENTS_STREAM, RUN_EVENTS_GROUP, streamId);
    if (stored.event) await this.hub.publish(liveEvent(stored.event)).catch((error: unknown) => this.logger.warn(`Run events: ${describe(error)}`));
    if (stored.event) this.listeners.stored(stored.event);
    if (stored.ended) this.queueHook(stored.ended);
    if (stored.replaced) await this.tellReplaced(stored.replaced);
  }

  /** Whoever watches the run an older card was asked in sees it close, and that run stops waiting for it. */
  private async tellReplaced({ runId, approvalId, by }: ReplacedCard): Promise<void> {
    await this.streams
      .appendEvent(runId, 'approval.resolved', { approvalId, status: 'canceled', decision: null, by: null, replacedBy: by })
      .catch((error: unknown) => this.logger.warn(`Could not record that approval ${approvalId} was replaced: ${describe(error)}`));
  }

  /** How many times the stream delivered an entry (its XPENDING delivery count). */
  private async deliveries(streamId: string): Promise<number> {
    const rows = (await this.redis!.xpending(RUN_EVENTS_STREAM, RUN_EVENTS_GROUP, streamId, streamId, 1)) as Array<[string, string, number, number]>;
    return Number(rows[0]?.[3] ?? 0);
  }

  /**
   * Keeps an entry that can't be stored in `run_event_failures`, so the stream moves on. A run's
   * last event is replaced by one that ends the run without what could not be stored. A tool input
   * it carries is redacted as a card's is, so no secret is kept there either.
   */
  private async setAside(client: pg.Client, streamId: string, fields: string[], event: RunEventEntry, error: unknown): Promise<Stored> {
    const raw = entryFields(fields);
    this.logger.error(`Run event ${streamId} (${event.type}, run ${event.runId}) could not be stored, so it was set aside: ${describe(error)}`);
    try {
      const redacted = redactedEventData(event.type, event.data);
      const kept = redacted ? JSON.stringify(redacted) : (raw.data ?? '');
      await client.query(
        `INSERT INTO "run_event_failures" ("stream_id", "run_id", "type", "data", "error") VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT ("stream_id") DO NOTHING`,
        [streamId, event.runId, event.type, clipText(kept, 64 * 1024), clipText(describe(error), 2000)],
      );
    } catch (failure) {
      if (isTransientError(failure)) throw failure;
      this.logger.error(`Run event ${streamId} could not be set aside either: ${describe(failure)}`);
    }
    if (!FINAL_EVENT_TYPES.includes(event.type)) return {};
    try {
      return await this.store(client, streamId, { ...event, data: placeholderData(event) });
    } catch (failure) {
      if (isTransientError(failure)) throw failure;
      this.logger.error(`Run ${event.runId} could not be ended after its last event was set aside: ${describe(failure)}`);
      return {};
    }
  }

  /** Stores one entry and applies it, in one transaction on the lock's connection. */
  private async store(client: pg.Client, streamId: string, event: RunEventEntry): Promise<Stored> {
    const { runId, type } = event;
    const data = safeJson(event.data);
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
      const eventData = safeJson(typeof applied.data === 'function' ? applied.data(updated) : applied.data);
      await client.query(`INSERT INTO "run_events" ("run_id", "seq", "type", "data", "stream_id") VALUES ($1, $2, $3, $4, $5)`, [
        run.id,
        updated.lastSeq,
        type,
        JSON.stringify(eventData),
        streamId,
      ]);
      await applied.after?.(updated.lastSeq);
      await client.query('COMMIT');
      // Counted by the operator's failed-runs alarm (contracts/product-api.md, "Log lines for alarms"); a stopped run isn't.
      if (type === 'run.failed' && updated.status === 'failed') this.logger.warn(runFailedLine(updated));
      const stored: StoredRunEvent = { runId: run.id, seq: updated.lastSeq, type, data: eventData };
      return { event: stored, ended: applied.ended ? this.endedEvent(updated, person) : undefined, replaced: applied.replaced };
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
        // The folders a chat run's workspace map showed count as used from its start, and all that the run it carries
        // on had used (contracts/chat-sharing.md, "The workspace map" and "Moved runs").
        const atStart =
          isChatRun(run) || isTaskRun(run)
            ? await client.query<{ roots: string[]; sources: string[]; plugins: string[] }>(
                `SELECT "roots", "sources", "plugins" FROM "run_roots" WHERE "run_id" = $1 AND "seq" = $2 AND "ref" = $3`,
                [run.id, MAP_ROOTS_SEQ, MAP_ROOTS_REF],
              )
            : null;
        const { roots, sources, plugins } = atStart?.rows[0] ?? { roots: [], sources: [], plugins: [] };
        const used = { ...(roots.length ? { roots } : {}), ...(sources.length ? { sourceUses: usesOfKeys(sources) } : {}), ...(plugins.length ? { pluginUses: plugins } : {}) };
        // The runner says when the run mounts the workspace view (contracts/agent-runs.md, "Events").
        const view = data.workspaceView === true ? { workspaceView: true } : {};
        // A woken lead's start names the turn it starts (contracts/agent-swarms.md, "Events").
        const turn = Number.isInteger(data.turn) && (data.turn as number) > 0 ? { turn: data.turn as number } : {};
        return { changes, data: (updated) => ({ run: toRunDto(updated, person.name), ...view, ...turn, ...used }) };
      }
      case 'message.delta': {
        const text = cleanDelta(data.text);
        return text ? { data: { text } } : null;
      }
      case 'thought.delta': {
        // The agent's thinking: shown in the run view, never saved as a message or a summary.
        const text = cleanDelta(data.text);
        return text ? { data: { text } } : null;
      }
      case 'plan.updated': {
        // The agent's whole plan, each time it changes.
        const entries = cleanPlanEntries(data.entries);
        return entries ? { data: { entries } } : null;
      }
      case 'model.routed': {
        // A run on Auto: the model its calls go to now (contracts/model-routing.md, "In the run view"). Display only.
        if (!run.routing) return null;
        const routed = cleanRouted(data);
        return routed ? { data: { ...routed } } : null;
      }
      case 'message.completed': {
        const text = cleanMessageText(data.text);
        if (!text?.trim()) return null;
        let messageId: string | null = null;
        // A run with posts saves no message: its text is its session (contracts/agent-runs.md).
        if (run.kind === 'chat' && run.chatId && !run.posts) {
          // `source_roots`: the share roots the run used before this message, for its chat's hidden parts;
          // `source_uses`: the data sources it looked at, as which audience, at its steps and in its calls;
          // `plugin_uses`: the app accounts its calls picked and its write cards named (contracts/chat-sharing.md, "Plugins").
          const saved = await client.query<{ id: string }>(
            `INSERT INTO "chat_messages" ("chat_id", "role", "content", "attachments", "author_name", "author_agent", "author_user_id", "run_id", "source_roots", "source_uses", "plugin_uses", "source_chats")
             VALUES ($1, 'assistant', $2, '[]', $3, $4, $5, $6,
               (SELECT COALESCE(array_agg(DISTINCT u."root"), '{}') FROM "run_roots" rr, unnest(rr."roots") AS u("root") WHERE rr."run_id" = $6),
               (SELECT COALESCE(array_agg(DISTINCT k."key"), '{}') FROM (
                  SELECT unnest(rr."sources") AS "key" FROM "run_roots" rr WHERE rr."run_id" = $6
                  UNION SELECT c."source_id"::text || ':' || c."audience_key" || ':' || c."levels_id" FROM "run_source_calls" c WHERE c."run_id" = $6
                ) k),
               ${PLUGIN_USES_SQL.replaceAll('$RUN', '$6')},
               -- The chats a recall returned messages from, before this message (contracts/memory.md, "Hidden parts").
               (SELECT COALESCE(array_agg(DISTINCT c."chat"), '{}') FROM "run_roots" rr, unnest(rr."chats") AS c("chat") WHERE rr."run_id" = $6))
             RETURNING "id"`,
            [run.chatId, text, person.name, JSON.stringify({ id: run.agent.id, name: run.agent.name }), run.startedBy, run.id],
          );
          messageId = saved.rows[0]!.id;
          await client.query(`UPDATE "chats" SET "updated_at" = now() WHERE "id" = $1`, [run.chatId]);
        }
        return { data: { messageId, text } };
      }
      case 'post.created': {
        // An agent's post, from the MCP server: saved after every event the runner sent before the call.
        if (!isChatRun(run) || !run.posts) return null;
        const post = cleanPost(data);
        if (!post) return null;
        const saved = await this.savePost(client, run, person, post.text, 'post', post.attachments);
        return {
          data: { messageId: saved.id, text: post.text, attachments: post.attachments, source: 'post', roots: saved.roots },
        };
      }
      case 'action.done': {
        // A change a run made without a card, from the MCP server ("Done · Undo"): its line, kept as sent.
        const done = cleanActionDone(data);
        return done ? { data: { ...done } } : null;
      }
      // A person's message sent while the run works (contracts/agent-runs.md, "Messages while a run
      // works"): the API writes `message.queued` and `message.removed` as they are kept.
      case 'message.queued':
      case 'message.removed':
        return { data };
      case 'message.delivered': {
        // The runner's: the agent got it. The message is the run's, in its chat; it enters the
        // conversation now (its `created_at`; `sent_with.at` keeps when it was sent), after the
        // agent's words so far. One its sender removed as it went out counts as delivered: the
        // agent saw it.
        const delivered = cleanMessageDelivered(data);
        if (!delivered || !isChatRun(run)) return null;
        const found = await client.query<{ content: string; author_user_id: string | null; author_name: string; delivery: string | null; source_roots: string[] | null }>(
          `UPDATE "chat_messages" SET "delivery_state" = 'delivered', "created_at" = now(), "sent_with" = "sent_with" || jsonb_build_object('at', "created_at")
           WHERE "id" = $1 AND "chat_id" = $2 AND "run_id" = $3 AND "delivery_state" IN ('queued', 'removed')
           RETURNING "content", "author_user_id", "author_name", "delivery", "source_roots"`,
          [delivered.messageId, run.chatId, run.id],
        );
        // Not the run's, or delivered already (a repeat): nothing to store.
        const message = found.rows[0];
        if (!message) return null;
        return {
          data: {
            ...delivered,
            delivery: message.delivery === 'follow_up' ? 'follow_up' : message.delivery === 'steer' ? 'steer' : delivered.delivery,
            text: message.content,
            author: { userId: message.author_user_id, name: message.author_name },
            ...(message.source_roots ? { roots: message.source_roots } : {}),
          },
        };
      }
      case 'step.started': {
        const cleaned = cleanStepStarted(data);
        if (!cleaned) return null;
        const step = { ...cleaned, ...(await this.stepHooks.started(run, cleaned, data.input)) };
        // Reading a helper's result counts as using what it used, in a task lead too (a helper that leads), so its own lead reads it in turn.
        if (isTaskRun(run) && isHelperResultTool(step.tool)) {
          const used = await this.useFor(run, step.tool, data.input);
          return { data: { ...step, ...storedUse(used) }, after: (seq) => this.recordRoots(client, run.id, seq, 'step', HELPER_USE_REF, used) };
        }
        if (!isChatRun(run)) {
          // A task run's plugin call on someone's own account shows only to that person (contracts/plugins.md, "Task runs").
          const own = isTaskRun(run) && isPluginCallTool(step.tool) ? await this.taskStepUse(client, run, step.tool, data.input) : null;
          if (!own) return { data: { ...step } };
          return { data: { ...step, ...storedUse(own) }, after: (seq) => this.recordRoots(client, run.id, seq, 'step', step.stepId, own) };
        }
        // Where the step works, from the runner's `input` (never stored): its chat's hidden parts.
        const used = await this.useFor(run, step.tool, data.input);
        // A source tool's step keeps the key of its call (`answerKey`), to take the call's answer when it finishes.
        const key = isSourceTool(step.tool) ? answerKey(step.tool.name, data.input) : null;
        // A helper's result hides what follows as a call's own record does, so its row is named for that.
        const ref = isHelperResultTool(step.tool) ? HELPER_USE_REF : step.stepId;
        return {
          data: { ...step, ...storedUse(used), ...(key ? { answerKey: key } : {}) },
          after: (seq) => this.recordRoots(client, run.id, seq, 'step', ref, used),
        };
      }
      case 'view.roots': {
        // The folders a run's workspace view touched (contracts/workspace-view.md, "Reporting
        // reads"): recorded for chat and task runs as a step named `workspace-view`, kept with the
        // event for the order of hidden parts, and never sent to clients.
        const roots = cleanViewRoots(data.roots);
        if (!roots) return null;
        return {
          data: { roots },
          after: (seq) => this.recordRoots(client, run.id, seq, 'step', VIEW_ROOTS_REF, { roots, sources: null }),
        };
      }
      case 'plugin.used': {
        // The app account a chat run's call picked, from the MCP server (contracts/chat-sharing.md,
        // "Plugins"): recorded as a step named `plugin`, kept with the event for the order of hidden
        // parts, and never sent to clients. A task run's, only for someone's own account
        // (contracts/plugins.md, "Task runs"): its person alone sees what follows.
        const accounts = isTaskRun(run) ? await this.pluginUses.ownAmong(run.workspaceId, cleanAccounts(data.accounts) ?? []) : cleanAccounts(data.accounts);
        if (!accounts?.length || !(isChatRun(run) || isTaskRun(run))) return null;
        return {
          data: { accounts },
          after: (seq) => this.recordRoots(client, run.id, seq, 'step', PLUGIN_USE_REF, { roots: [], sources: null, plugins: { accounts, unplaced: false } }),
        };
      }
      case 'recall.used': {
        // What a run's `recall` returned, from the MCP server (contracts/memory.md, "Hidden parts"),
        // or what a message told it of (RunsService.tellOf) or is about (contracts/agent-runs.md,
        // "What a message is about"): the share roots of its memories and history, recorded as a
        // step named `recall`, the looks at data sources (`sources`) behind what it was told, and
        // the chats its messages came from, which the run's later messages record. Never sent to
        // clients.
        const roots = cleanViewRoots(data.roots) ?? [];
        const chats = cleanChats(data.chats);
        const looks = cleanUsedSources(data.sources);
        if (!roots.length && !chats.length && !looks.length) return null;
        const used: StepUse = { roots, sources: looks.length ? { uses: looks, all: false } : null };
        return {
          data: { ...storedUse(used), chats },
          after: (seq) => this.recordRoots(client, run.id, seq, 'step', RECALL_USE_REF, used, chats),
        };
      }
      case 'step.finished': {
        const step = cleanStepFinished(data);
        if (!step) return null;
        // A chat run's source tool step that worked takes what its call returned, for the chat.
        const answer = isChatRun(run) && step.status === 'ok' ? await this.takeAnswer(client, run.id, step.stepId) : null;
        return { data: { ...step, ...(answer ?? {}) } };
      }
      case 'approval.requested': {
        const approval = cleanApproval(data.approval);
        if (!approval) return null;
        // A decision card (contracts/agent-swarms.md, "Asking the person: decision cards") holds nothing:
        // the run goes on, or parks at its turn's end, and the card waits for the person past its run.
        const decision = isDecisionCard(approval);
        // A run someone already stopped gets the approval, but nobody is asked.
        const status = isActiveStatus(run.status) || (decision && !run.finishedAt) ? 'pending' : 'canceled';
        // A changed write takes the place of the card it was on (contracts/plugins.md, "Changing a card that waits"): that one is
        // held from here, and closed below. When it was answered first, no card is made, and the call that waits for this one finds out.
        const query = async (sql: string, params: unknown[]) => (await client.query(sql, params)).rows as Array<Record<string, unknown>>;
        const replaces = status === 'pending' && approval.source === 'mcp' ? replacesOf(approval.plugin) : null;
        const older = replaces && isUuid(replaces) ? await cardToReplace(query, replaces, { workspaceId: run.workspaceId, userId: run.startedBy, run }, { hold: true }) : null;
        if (replaces && !older?.waits) return null;
        const inserted = await client.query(
          `INSERT INTO "approvals" ("id", "run_id", "workspace_id", "requested_for", "tool", "title", "details", "input", "status", "source", "expires_at", "plugin", "card")
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) ON CONFLICT ("id") DO NOTHING RETURNING *`,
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
            approval.plugin === null ? null : JSON.stringify(approval.plugin),
            approval.card === null ? null : JSON.stringify(approval.card),
          ],
        );
        const row = inserted.rows[0] as Record<string, unknown> | undefined;
        if (!row) return null;
        if (older) await closeReplaced(query, older.id, approval.id);
        const replaced = older?.runId && older.runGoes ? { runId: older.runId, approvalId: older.id, by: approval.id } : undefined;
        const changes: Record<string, ColumnValue> = status === 'pending' && !decision && isActiveStatus(run.status) ? { status: 'waiting_approval' } : {};
        const dto = toApprovalDto(rowToApproval(row), run, person.name);
        if (!isChatRun(run)) {
          // A task run's write card for someone's own account shows only to that person (contracts/plugins.md, "Task runs").
          const account = isTaskRun(run) ? cardAccount(approval.plugin) : null;
          const own = account ? await this.pluginUses.ownAmong(run.workspaceId, [account]) : [];
          if (!own.length) return { changes, data: { approval: dto }, replaced };
          const used: StepUse = { roots: [], sources: null, plugins: { accounts: own, unplaced: false } };
          return { changes, data: { approval: dto, ...storedUse(used) }, after: (seq) => this.recordRoots(client, run.id, seq, 'approval', approval.id, used), replaced };
        }
        // A card the MCP server holds is for an Otterflo tool; one the runner asks for is for a
        // sandbox tool. The built-in agent's runner cards are sandbox tools' by their rule key
        // (`shell`, `edit`…; contracts/builtin-agent.md, "Approvals"), any other of its cards an
        // Otterflo tool's, as all its cards were before it had a sandbox.
        const builtInTool = run.agent.harness === OTTERFLO_SERVER && !SANDBOX_TOOL_KEYS.has(approval.tool);
        const server = approval.source === 'mcp' || builtInTool ? OTTERFLO_SERVER : 'sandbox';
        const asked = await this.useFor(run, { name: approval.tool, server }, approval.input);
        // A write card's own account is its call's, as the MCP server picked it (contracts/chat-sharing.md, "Plugins").
        const account = cardAccount(approval.plugin);
        const used: StepUse = account ? { roots: asked.roots, sources: asked.sources, plugins: { accounts: [account], unplaced: false } } : asked;
        return { changes, data: { approval: dto, ...storedUse(used) }, after: (seq) => this.recordRoots(client, run.id, seq, 'approval', approval.id, used), replaced };
      }
      case 'approval.resolved': {
        const approvalId = isUuid(data.approvalId) ? data.approvalId : null;
        // Nobody answered a tool call the MCP server held: the card goes, if it is still open.
        const expired = data.status === 'expired';
        // A write to an app account nobody answered in time: its card stays, waiting, and the run goes on (contracts/plugins.md, "Waiting actions").
        const waiting = data.status === 'waiting';
        // A decision card closed by its run, or replaced by a newer one (contracts/agent-swarms.md, "Asking the person"); or a write card a newer one took the place of.
        const canceled = data.status === 'canceled';
        if ((expired || canceled) && approvalId) {
          await client.query(
            `UPDATE "approvals" SET "status" = $3, "decided_at" = now() WHERE "id" = $1 AND "run_id" = $2 AND "status" = 'pending'`,
            [approvalId, run.id, canceled ? 'canceled' : 'expired'],
          );
        }
        // Decision cards hold nothing: they never keep a run waiting.
        const open = await client.query(
          `SELECT 1 FROM "approvals" WHERE "run_id" = $1 AND "status" = 'pending' AND NOT COALESCE(("plugin"->>'waiting')::boolean, false)
             AND NOT ${DECISION_CARD_SQL} LIMIT 1`,
          [run.id],
        );
        const changes: Record<string, ColumnValue> = run.status === 'waiting_approval' && !open.rowCount ? { status: 'running' } : {};
        const decision = data.decision === 'allow_once' || data.decision === 'always_allow' || data.decision === 'deny' ? data.decision : null;
        const status = expired ? 'expired' : canceled ? 'canceled' : waiting ? 'waiting' : decision === 'deny' ? 'denied' : 'allowed';
        const ended = expired || canceled || waiting;
        // What the person said with the decision (a denial's reason), as the card has it.
        let message: string | null = null;
        if (!ended && approvalId) {
          const said = await client.query<{ message: string | null }>(`SELECT "message" FROM "approvals" WHERE "id" = $1 AND "run_id" = $2`, [
            approvalId,
            run.id,
          ]);
          message = said.rows[0]?.message ?? cleanReason(data.message);
        }
        // A plan card's answer (contracts/agent-runs.md, "Plan first"): approved, changed or canceled.
        const planAnswer = !ended && (data.planAnswer === 'approved' || data.planAnswer === 'changed' || data.planAnswer === 'canceled') ? { planAnswer: data.planAnswer } : {};
        // The newer card (contracts/plugins.md, "Changing a card that waits").
        const replacedBy = canceled && isUuid(data.replacedBy) ? { replacedBy: data.replacedBy } : {};
        return {
          changes,
          data: { approvalId, status, decision: ended ? null : decision, by: ended ? null : cleanPerson(data.by), message, ...planAnswer, ...replacedBy },
        };
      }
      case 'run.plan_approved': {
        // The API's own (contracts/agent-runs.md, "Plan first"): the plan service set `plan_status` already, so the
        // MCP server's next call sees it at once; the event says so in the run's order, with the mode it works in now.
        const mode = (RUN_MODES as readonly string[]).includes(String(data.mode)) ? (data.mode as RunMode) : null;
        if (!mode) return null;
        // And Ask, when the run still asks before each change (contracts/agent-runs.md, "Ask").
        return { data: { mode, ...(data.permissionMode === 'ask' ? { permissionMode: 'ask' } : {}), by: cleanPerson(data.by) } };
      }
      // Placing's own events (contracts/run-locations.md, "Fields and events"): the API writes them as they are kept.
      case 'run.rerouted':
      case 'run.waiting':
        return { data };
      // The API's own notice, written as it is kept (contracts/github.md, "When a run gets no repos").
      case 'run.notice':
        return { data };
      // The API's own: a turn's changes in one repo were saved (contracts/git-changes.md, "Events").
      case 'git.changes':
        return { data };
      // Runs that start runs (contracts/agent-swarms.md, "Events"): the API writes them as they are
      // kept. The swarms module changes the runs' status itself (a park, a wake), under its own locks.
      case 'helper.started':
      case 'helper.updated':
      case 'helper.ended':
      case 'run.waiting_helpers':
      case 'run.follow_up':
        return { data };
      case 'run.woken': {
        // Waking with its helpers' results counts as using what they used (contracts/chat-sharing.md,
        // "Hidden parts"): recorded at this event's seq as a step named `helpers`, and kept with the
        // event, never sent on, so what the lead says next hides from readers who couldn't open it.
        const used = await this.helperUse(client, run);
        if (!used) return { data };
        return { data: { ...data, ...storedUse(used) }, after: (seq) => this.recordRoots(client, run.id, seq, 'step', HELPER_USE_REF, used) };
      }
      case 'run.stopped': {
        // A person's stop takes the run's questions with it: its decision cards go too.
        await this.cancelApprovals(client, run.id, { decisions: true });
        const by = cleanPerson(data.by);
        // A lead waiting for its helpers is still going: it stops too.
        const changes: Record<string, ColumnValue> = isGoingStatus(run.status) ? { status: 'stopped', stopped_by: by } : {};
        if (data.reason === 'moved') return { changes, data: { by, reason: 'moved', movedTo: data.movedTo } };
        // A helper its lead's stop or end stopped (contracts/agent-swarms.md, "Stopping").
        if (data.reason === 'lead_stopped' || data.reason === 'lead_ended') return { changes, data: { by, reason: data.reason } };
        // Its workspace was suspended (contracts/product-api.md, "Suspended workspaces").
        if (data.reason === 'workspace_suspended') return { changes, data: { by, reason: 'workspace_suspended' } };
        // Another run carries it on (Finish in Otterflo cloud): the messages sent to it wait for that run.
        return { changes, data: data.handoff === true ? { by, handoff: true } : { by } };
      }
      case 'run.finished': {
        await this.cancelApprovals(client, run.id);
        await this.dropAnswers(client, run);
        // A run someone stopped stays stopped, even when the agent finished as the stop came.
        const status: RunStatus = run.status === 'stopped' || data.status === 'stopped' ? 'stopped' : 'finished';
        const summary = cleanSummary(data.summary);
        const usage = planPaid(run, cleanUsage(data.usage));
        const changedFiles = cleanChangedFiles(data.changedFiles);
        const conflicts = cleanChangedFiles(data.conflicts);
        // A moved run's place says what it pushed and what it couldn't (contracts/github.md, "Moving keeps the code").
        const pushed = status === 'stopped' ? cleanPushed(data.pushed) : null;
        const unpushed = status === 'stopped' ? cleanUnpushed(data.unpushed) : null;
        return {
          changes: { status, summary, usage, changed_files: changedFiles, conflicts, finished_at: NOW },
          data: { status, summary, usage, changedFiles, conflicts, ...(pushed ? { pushed } : {}), ...(unpushed ? { unpushed } : {}) },
          ended: true,
          // A chat run with posts that finished without posting: its final answer is its post.
          after: status === 'finished' && isChatRun(run) && run.posts ? () => this.postFinalAnswer(client, run, person) : undefined,
        };
      }
      case 'run.failed': {
        await this.cancelApprovals(client, run.id);
        await this.dropAnswers(client, run);
        const error = cleanError(data.error);
        // A run someone stopped stays stopped; the error is kept.
        const changes: Record<string, ColumnValue> = { ...(run.status === 'stopped' ? {} : { status: 'failed' }), error, finished_at: NOW };
        const stored: Record<string, unknown> = { error };
        if (data.usage) changes.usage = stored.usage = planPaid(run, cleanUsage(data.usage));
        // A cloud machine's run that hit its Claude plan's limit: which window, and when it resets.
        const planLimit = onMachine(run) ? cleanPlanLimit(data.planLimit) : null;
        if (planLimit) stored.planLimit = planLimit;
        if (data.changedFiles) changes.changed_files = stored.changedFiles = cleanChangedFiles(data.changedFiles);
        if (data.conflicts) changes.conflicts = stored.conflicts = cleanChangedFiles(data.conflicts);
        const summary = data.summary ? cleanSummary(data.summary) : null;
        if (summary) changes.summary = stored.summary = summary;
        return { changes, data: stored, ended: true };
      }
      // The runner parked a lead whose helpers still work (contracts/agent-swarms.md, "Waiting and
      // waking"): what it used and saved so far, all its turns together. The run goes on; its Run
      // shows them while it waits, and a stop while it waits ends with them.
      case 'run.parked': {
        const usage = planPaid(run, cleanUsage(data.usage));
        const changedFiles = cleanChangedFiles(data.changedFiles);
        const conflicts = cleanChangedFiles(data.conflicts);
        const turn = Number.isInteger(data.turn) && (data.turn as number) > 0 ? (data.turn as number) : null;
        return { changes: { usage, changed_files: changedFiles, conflicts }, data: { turn, usage, changedFiles, conflicts } };
      }
    }
  }

  /**
   * The share roots a chat run's step or approval card uses, and for a source tool the data
   * sources it looked at. When they can't be worked out for a reason another try won't fix, it
   * counts as every folder the run's person can open, and every source they can query.
   */
  private async useFor(run: Run, tool: { name: string; server: string }, input: unknown): Promise<StepUse> {
    try {
      return await this.shareRoots.useOfStep(run, tool, input);
    } catch (error) {
      if (isTransientError(error)) throw error;
      this.logger.warn(`Run ${run.id}: could not tell where ${tool.name} works, so it counts as every folder: ${describe(error)}`);
      if (isPluginCallTool(tool)) return { roots: [], sources: null, plugins: await this.pluginUses.forStep(run, tool, undefined), unplaced: true };
      const roots = await this.shareRoots.runRootsOf(run);
      if (!isSourceTool(tool)) return { roots, sources: null, unplaced: true };
      return { roots, sources: { uses: await this.sourceUses.recordedPersonUses(run.workspaceId, run.startedBy), all: true }, unplaced: true };
    }
  }

  /**
   * The accounts a task run's plugin call step drew from that hide it: someone's own accounts in
   * the run's set (contracts/plugins.md, "Task runs"), or null. When they can't be worked out for
   * a reason another try won't fix, every own account in the set, unplaced (fail closed).
   */
  private async taskStepUse(client: pg.Client, run: Run, tool: { name: string; server: string }, input: unknown): Promise<StepUse | null> {
    // Read only: this transaction holds the run's row, so nothing here may write what refers to it.
    // The set is kept when the runner reads the context; until then, what it would be now.
    const kept = await client.query<{ plugin_accounts: string[] | null }>(`SELECT "plugin_accounts" FROM "run_storage_scopes" WHERE "run_id" = $1`, [run.id]);
    const set = kept.rows[0]?.plugin_accounts ?? (await this.runStorage.pluginAccountsNow(run)) ?? [];
    try {
      const found = await this.pluginUses.forTaskStep(run, set, tool, input);
      return found ? { roots: [], sources: null, plugins: found, ...(found.unplaced ? { unplaced: true as const } : {}) } : null;
    } catch (error) {
      if (isTransientError(error)) throw error;
      this.logger.warn(`Run ${run.id}: could not tell which account ${tool.name} used, so it counts as every one of its person's: ${describe(error)}`);
      const own = await this.pluginUses.ownAmong(run.workspaceId, set);
      return own.length ? { roots: [], sources: null, plugins: { accounts: own, unplaced: true }, unplaced: true } : null;
    }
  }

  /**
   * What a lead's helpers that ended used, read on the event's own connection: their tasks' team
   * folders, what their runs recorded, the data sources their calls looked at and the accounts
   * they called. Null when the run started none, or they used nothing.
   */
  private async helperUse(client: pg.Client, run: Run): Promise<StepUse | null> {
    const uses = await this.helperUses.ofLead(run.id, null, (sql, params) => client.query(sql, params).then((result) => result.rows as Array<Record<string, unknown>>));
    if (!uses || (!uses.roots.length && !uses.sources.length && !uses.accounts.length)) return null;
    return { roots: uses.roots, sources: { uses: uses.sources, all: false }, plugins: { accounts: uses.accounts, unplaced: false } };
  }

  /** Records the share roots, data sources and app accounts a chat run's step or approval card used (none: nothing recorded). */
  private async recordRoots(client: pg.Client, runId: string, seq: number, kind: RunRootKind, ref: string, used: StepUse, chats: readonly string[] = []): Promise<void> {
    const sources = (used.sources?.uses ?? []).map(useKey);
    const plugins = used.plugins?.accounts ?? [];
    if (!used.roots.length && !sources.length && !plugins.length && !chats.length) return;
    await client.query(
      `INSERT INTO "run_roots" ("run_id", "seq", "kind", "ref", "roots", "sources", "plugins", "chats") VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING`,
      [runId, seq, kind, ref, used.roots, sources, plugins, chats],
    );
  }

  /**
   * Saves an agent's post (or final answer) in its run's chat, as the agent for the person, with
   * the run's model. Its roots: every share root the run used before it, and its attachments'.
   */
  private async savePost(
    client: pg.Client,
    run: Run,
    person: PersonRef,
    text: string,
    source: 'post' | 'final_answer',
    attachments: Array<{ nodeId: string; rootId: string }>,
  ): Promise<{ id: string; roots: string[] }> {
    const saved = await client.query<{ id: string; source_roots: string[] }>(
      `INSERT INTO "chat_messages" ("chat_id", "role", "content", "attachments", "author_name", "author_agent", "author_user_id", "run_id", "source", "model", "source_roots", "source_uses", "plugin_uses", "source_chats")
       VALUES ($1, 'assistant', $2, $3, $4, $5, $6, $7, $8, $9,
         (SELECT COALESCE(array_agg(DISTINCT x."root"), '{}') FROM (
            SELECT u."root" FROM "run_roots" rr, unnest(rr."roots") AS u("root") WHERE rr."run_id" = $7
            UNION ALL SELECT unnest($10::uuid[])) AS x("root")),
         -- The data sources it looked at before, as which audience, as an agent's message records them.
         (SELECT COALESCE(array_agg(DISTINCT k."key"), '{}') FROM (
            SELECT unnest(rr."sources") AS "key" FROM "run_roots" rr WHERE rr."run_id" = $7
            UNION SELECT c."source_id"::text || ':' || c."audience_key" || ':' || c."levels_id" FROM "run_source_calls" c WHERE c."run_id" = $7
          ) k),
         -- The app accounts its run's calls picked before it, as an agent's message records them.
         ${PLUGIN_USES_SQL.replaceAll('$RUN', '$7')},
         -- The chats a recall returned messages from, before this post (contracts/memory.md, "Hidden parts").
         (SELECT COALESCE(array_agg(DISTINCT c."chat"), '{}') FROM "run_roots" rr, unnest(rr."chats") AS c("chat") WHERE rr."run_id" = $7))
       RETURNING "id", "source_roots"`,
      [
        run.chatId,
        text,
        JSON.stringify(attachments),
        person.name,
        JSON.stringify({ id: run.agent.id, name: run.agent.name }),
        run.startedBy,
        run.id,
        source,
        JSON.stringify({ provider: run.model.provider, id: run.model.id }),
        attachments.map((attachment) => attachment.rootId),
      ],
    );
    await client.query(`UPDATE "chats" SET "updated_at" = now() WHERE "id" = $1`, [run.chatId]);
    const row = saved.rows[0]!;
    return { id: row.id, roots: row.source_roots ?? [] };
  }

  /**
   * A chat run with posts that finished without posting: the text it wrote after its last step
   * becomes its post (`final_answer`). A run that posted at least once gets none.
   */
  private async postFinalAnswer(client: pg.Client, run: Run, person: PersonRef): Promise<void> {
    const posted = await client.query(`SELECT 1 FROM "chat_messages" WHERE "run_id" = $1 AND "source" = 'post' LIMIT 1`, [run.id]);
    if (run.postCount > 0 || posted.rowCount) return;
    const { rows } = await client.query<SessionEvent>(
      `SELECT "seq", "type", "data" FROM "run_events"
       WHERE "run_id" = $1 AND "type" IN ('message.delta', 'message.completed')
         AND "seq" > (SELECT COALESCE(max("seq"), 0) FROM "run_events" WHERE "run_id" = $1 AND "type" IN ('step.started', 'step.finished'))
       ORDER BY "seq" LIMIT 5000`,
      [run.id],
    );
    const text = finalAnswerText(rows);
    if (text) await this.savePost(client, run, person, text, 'final_answer', []);
  }

  /**
   * What a source tool's call returned, for the step that made it (contracts/agent-runs.md,
   * "Events"): the oldest answer of the run the MCP server kept with the step's key, from a source
   * the step was recorded on (any, when its source couldn't be told), taken so no other step gets
   * it. `answerUse` is the audience and levels the call ran with, checked again for each reader.
   */
  private async takeAnswer(client: pg.Client, runId: string, stepId: string): Promise<Record<string, unknown> | null> {
    const started = await client.query<{ data: Record<string, unknown> }>(
      `SELECT "data" FROM "run_events" WHERE "run_id" = $1 AND "type" = 'step.started' AND "data"->>'stepId' = $2 AND "data" ? 'answerKey'
       ORDER BY "seq" DESC LIMIT 1`,
      [runId, stepId],
    );
    const data = started.rows[0]?.data;
    const tool = data?.tool && typeof data.tool === 'object' ? (data.tool as { name?: unknown; server?: unknown }) : null;
    if (!data || typeof data.answerKey !== 'string' || !tool || typeof tool.name !== 'string' || typeof tool.server !== 'string') return null;
    if (!isSourceTool({ name: tool.name, server: tool.server })) return null;
    const all = data.sourceUsesAll === true;
    const sources = Array.isArray(data.sourceUses)
      ? data.sourceUses.map((use) => (use as { sourceId?: unknown } | null)?.sourceId).filter((id): id is string => isUuid(id))
      : [];
    if (!all && !sources.length) return null;
    const taken = await client.query<{ source_id: string; audience_key: string; levels_id: string; answer: Record<string, unknown> }>(
      `DELETE FROM "run_source_answers" WHERE "id" = (
         SELECT "id" FROM "run_source_answers"
         WHERE "run_id" = $1 AND "tool" = $2 AND "call_key" = $3 AND ($4::boolean OR "source_id" = ANY($5::uuid[]))
         ORDER BY "created_at", "id" LIMIT 1)
       RETURNING "source_id", "audience_key", "levels_id", "answer"`,
      [runId, tool.name, data.answerKey, all, sources],
    );
    const row = taken.rows[0];
    if (!row) return null;
    return {
      answer: row.answer,
      answerUse: { sourceId: row.source_id, audienceId: row.audience_key === 'default' ? null : row.audience_key, levelsId: row.levels_id },
    };
  }

  /** A chat run's answers no step took go when it ends: only what a step returned is kept. */
  private async dropAnswers(client: pg.Client, run: Run): Promise<void> {
    if (isChatRun(run)) await client.query(`DELETE FROM "run_source_answers" WHERE "run_id" = $1`, [run.id]);
  }

  private async cancelApprovals(client: pg.Client, runId: string, options: { decisions?: boolean } = {}): Promise<void> {
    // A write to an app account waits past its run's end (contracts/plugins.md, "Waiting actions"), and
    // so does a decision card, whose answer goes on as the person's message (contracts/agent-swarms.md,
    // "Asking the person"), unless the run was stopped.
    await client.query(
      `UPDATE "approvals" SET "status" = 'canceled' WHERE "run_id" = $1 AND "status" = 'pending' AND "plugin" IS NULL
         ${options.decisions ? '' : `AND NOT ${DECISION_CARD_SQL}`}`,
      [runId],
    );
  }

  /** Numbers the event (`last_seq`) and applies `changes`; returns the run as updated. */
  private async updateRun(client: pg.Client, runId: string, changes: Record<string, ColumnValue>): Promise<Run> {
    const params: unknown[] = [runId];
    const sets = ['"last_seq" = "last_seq" + 1', '"updated_at" = now()'];
    for (const [column, value] of Object.entries(changes)) {
      if (value === NOW) {
        sets.push(`"${column}" = now()`);
      } else {
        params.push(value !== null && typeof value === 'object' ? JSON.stringify(safeJson(value)) : typeof value === 'string' ? safeText(value) : value);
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

  // --- run-ended hooks ---------------------------------------------------------------------------

  /** Runs a run's hooks soon, beside the event loop. A run already waiting or running is left alone. */
  private queueHook(event: RunEndedEvent): void {
    if (this.hookQueue.has(event.runId) || this.hooksRunning.has(event.runId)) return;
    this.hookQueue.set(event.runId, event);
    this.drainHooks();
  }

  private drainHooks(): void {
    while (this.hooksRunning.size < HOOK_CONCURRENCY && this.hookQueue.size) {
      const [runId, event] = this.hookQueue.entries().next().value as [string, RunEndedEvent];
      this.hookQueue.delete(runId);
      const work = this.runHook(event).finally(() => {
        this.hooksRunning.delete(runId);
        this.drainHooks();
      });
      this.hooksRunning.set(runId, work);
    }
  }

  /** Calls the run's listeners; marks the run when they all succeed, or schedules another try. */
  private async runHook(event: RunEndedEvent): Promise<void> {
    try {
      await this.hooks.ended(event);
      await this.dataSource.query(`UPDATE "runs" SET "ended_hook_at" = now(), "ended_hook_next_at" = NULL WHERE "id" = $1`, [event.runId]);
    } catch (error) {
      this.logger.warn(`The run-ended hooks of run ${event.runId} failed; they will be tried again: ${describe(error)}`);
      // 30 seconds, then twice as long each time, up to an hour.
      await this.dataSource
        .query(
          `UPDATE "runs" SET "ended_hook_attempts" = "ended_hook_attempts" + 1,
             "ended_hook_next_at" = now() + LEAST(3600, 30 * power(2, LEAST("ended_hook_attempts", 7))) * interval '1 second'
           WHERE "id" = $1 AND "ended_hook_at" IS NULL`,
          [event.runId],
        )
        .catch((failure: unknown) => this.logger.warn(`Could not schedule the hooks of run ${event.runId} again: ${describe(failure)}`));
    }
  }

  // --- sweeps --------------------------------------------------------------------------------------

  private async sweep(client: pg.Client): Promise<void> {
    await this.sweepQueued(client);
    await this.sweepStopped(client);
    await this.sweepHooks(client);
    await this.sweepMcpCards(client);
    await this.sweepResumes(client);
    await this.extraSweeps.run();
  }

  /**
   * Expires MCP cards still pending well past `expires_at`: the API instance that held their tool
   * call stopped before it could. The run moves on, and the Inbox clears.
   */
  private async sweepMcpCards(client: pg.Client): Promise<void> {
    const { rows } = await client.query<{ id: string; run_id: string }>(
      `SELECT a."id", a."run_id" FROM "approvals" a JOIN "runs" r ON r."id" = a."run_id"
       WHERE a."status" = 'pending' AND a."source" = 'mcp' AND a."expires_at" < now() - make_interval(secs => $1)
         AND r."finished_at" IS NULL
       ORDER BY a."expires_at" LIMIT 100`,
      [MCP_CARD_GRACE_SECONDS],
    );
    for (const row of rows) {
      await this.streams.appendEvent(row.run_id, 'approval.resolved', { approvalId: row.id, status: 'expired', decision: null, by: null });
    }
  }

  /**
   * Sends a decision on a runner's card again when the run did nothing since it (its last event
   * is still that `approval.resolved`): the resume may never have reached the runner. A resume
   * that arrives twice does nothing the second time (the runner claims each one once).
   */
  private async sweepResumes(client: pg.Client): Promise<void> {
    const { rows } = await client.query<{
      id: string;
      run_id: string;
      decision: string;
      message: string | null;
      decided_by: string | null;
      name: string | null;
      email: string | null;
    }>(
      `SELECT a."id", a."run_id", a."decision", a."message", a."decided_by", u."name", u."email"
       FROM "approvals" a
       JOIN "runs" r ON r."id" = a."run_id"
       JOIN "run_events" e ON e."run_id" = r."id" AND e."seq" = r."last_seq"
       LEFT JOIN "users" u ON u."id" = a."decided_by"
       WHERE a."source" = 'worker' AND a."status" IN ('allowed', 'denied')
         AND a."decided_at" < now() - make_interval(secs => $1) AND a."decided_at" > now() - interval '1 day'
         AND r."finished_at" IS NULL AND r."status" IN ('running', 'waiting_approval')
         AND e."type" = 'approval.resolved' AND e."data"->>'approvalId' = a."id"::text
       LIMIT 100`,
      [RESUME_GRACE_SECONDS],
    );
    const now = Date.now();
    for (const [id, at] of this.resent) if (now - at > RESUME_AGAIN_MS) this.resent.delete(id);
    for (const row of rows) {
      if (this.resent.has(row.id)) continue;
      this.resent.set(row.id, now);
      this.logger.warn(`Run ${row.run_id} did nothing since approval ${row.id} was answered: sending the answer again`);
      await this.streams.resume(row.run_id, {
        approvalId: row.id,
        decision: row.decision,
        message: row.message,
        by: { userId: row.decided_by ?? '', name: String(row.name ?? '').trim() || String(row.email ?? '') },
      });
    }
  }

  /**
   * Fails runs no runner picked up in time, so they don't wait forever. Runs sent to a remote runner
   * are the runners' sweep's, which names the runner (src/runners/services/runner-sweeps.service.ts).
   * A lead woken from waiting for its helpers counts from its wake.
   */
  private async sweepQueued(client: pg.Client): Promise<void> {
    const { rows } = await client.query<{ id: string }>(
      `SELECT "id" FROM "runs" WHERE "status" = 'queued' AND "finished_at" IS NULL AND "runner_id" IS NULL
       AND COALESCE("woken_at", "created_at") < now() - make_interval(mins => $1) LIMIT 100`,
      [QUEUE_TIMEOUT_MINUTES],
    );
    for (const { id } of rows) {
      await this.streams.appendEvent(id, 'run.failed', {
        error: `No runner picked up this run within ${QUEUE_TIMEOUT_MINUTES} minutes. Check that the runner is running, then try again.`,
      });
    }
  }

  /** Ends stopped runs the runner never ended (a lost stop), once nothing happened to them for a while. */
  private async sweepStopped(client: pg.Client): Promise<void> {
    const { rows } = await client.query<{ id: string; stopped_by: PersonRef | null; usage: unknown; changed_files: unknown; conflicts: unknown }>(
      `SELECT "id", "stopped_by", "usage", "changed_files", "conflicts" FROM "runs" WHERE "status" = 'stopped' AND "finished_at" IS NULL
       AND "updated_at" < now() - make_interval(mins => $1) LIMIT 100`,
      [STOP_GRACE_MINUTES],
    );
    for (const row of rows) {
      const name = cleanPerson(row.stopped_by)?.name;
      await this.streams.appendEvent(row.id, 'run.finished', {
        status: 'stopped',
        summary: `${name ? `Stopped by ${name}.` : 'Stopped.'} The runner didn't confirm the stop, so the run ended here.`,
        usage: row.usage,
        changedFiles: row.changed_files,
        conflicts: row.conflicts,
      });
    }
  }

  /** Runs whose hooks are due: never called (the instance stopped first), or due for another try. */
  private async sweepHooks(client: pg.Client): Promise<void> {
    const { rows } = await client.query(
      `SELECT r.*, u."name" AS "person_name", u."email" AS "person_email" FROM "runs" r JOIN "users" u ON u."id" = r."started_by"
       WHERE r."finished_at" IS NOT NULL AND r."ended_hook_at" IS NULL AND (r."ended_hook_next_at" IS NULL OR r."ended_hook_next_at" <= now())
       ORDER BY COALESCE(r."ended_hook_next_at", r."finished_at") LIMIT 100`,
    );
    for (const row of rows as Array<Record<string, unknown>>) {
      const run = rowToRun(row);
      const name = String(row.person_name ?? '').trim() || String(row.person_email ?? '');
      this.queueHook(this.endedEvent(run, { userId: run.startedBy, name }));
    }
  }
}

/**
 * The app accounts a chat run had used so far (`$RUN`: its id's parameter), for an agent's message:
 * the ones its calls picked (`plugin.used`, steps named `plugin`) and its write cards named. A plugin
 * step's own guess (every account, when its input didn't say) hides only that step.
 */
const PLUGIN_USES_SQL = `(SELECT COALESCE(array_agg(DISTINCT p."account"), '{}') FROM "run_roots" rr, unnest(rr."plugins") AS p("account")
   WHERE rr."run_id" = $RUN AND ${ACCOUNT_USE_ROWS})`;

/** The chats of a `recall.used` event: at most MAX_USED_AT_ONCE chat ids. */
function cleanChats(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id): id is string => isUuid(id)).map((id) => id.toLowerCase()))].slice(0, MAX_USED_AT_ONCE);
}

/** The accounts of a `plugin.used` event: 1 to MAX_USED_AT_ONCE account ids. */
function cleanAccounts(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const accounts = [...new Set(value.filter((id): id is string => isUuid(id)).map((id) => id.toLowerCase()))];
  return accounts.length ? accounts.slice(0, MAX_USED_AT_ONCE) : null;
}

/** A write card's account id (`plugin.account.id`), or null on other cards. */
function cardAccount(plugin: Record<string, unknown> | null): string | null {
  const account = plugin?.account;
  const id = account && typeof account === 'object' ? (account as { id?: unknown }).id : null;
  return isUuid(id) ? id.toLowerCase() : null;
}

/**
 * An event as it goes to the other API instances. An answer (a source tool's rows or columns)
 * stays out of Redis: the event goes without it, marked `reload`, and each stream reads it from
 * the table instead.
 */
function liveEvent(event: StoredRunEvent): StoredRunEvent {
  if (!('answer' in event.data)) return event;
  const { answer: _answer, answerUse: _use, ...data } = event.data;
  return { ...event, data, reload: true };
}

/**
 * What a chat run's step or card stores of where it worked, for hidden parts: `roots`, and for a
 * source tool `sourceUses` (with `sourceUsesAll` when its source couldn't be told), with
 * `unplaced` when where it worked couldn't be told. The API's own: never sent to clients.
 */
function storedUse(used: StepUse): Record<string, unknown> {
  const unplaced = used.unplaced ? { unplaced: true } : {};
  // A plugin call's accounts, or a write card's own (contracts/chat-sharing.md, "Plugins"); a helper's result has both.
  const plugins = used.plugins ? { pluginUses: used.plugins.accounts } : {};
  if (!used.sources) return { roots: used.roots, ...plugins, ...unplaced };
  // The levels themselves are in `source_level_sets`; the event keeps their id.
  const sourceUses = used.sources.uses.map(({ sourceId, audienceId, levelsId }) => ({ sourceId, audienceId, levelsId }));
  return { roots: used.roots, sourceUses, ...(used.sources.all ? { sourceUsesAll: true } : {}), ...plugins, ...unplaced };
}

/** A cloud machine's run is paid by the person's own Claude plan: its tokens count, its cost is 0. */
function planPaid(run: Pick<Run, 'sandbox'>, usage: RunUsage): RunUsage {
  return onMachine(run) ? { ...usage, costCents: 0 } : usage;
}
