import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, QueryRunner } from 'typeorm';
import { RedisService } from '../../redis/services/redis.service.js';
import { CloudError, isService, SERVICES } from '../lib/cloud-wire.js';
import type { LinkLimit } from '../entities/cloud-link.entity.js';
import { CloudService } from './cloud.service.js';
import { readPlanRef } from '../../billing/lib/billing-wire.js';

/** An event from the cloud's queue (contracts/cloud-services.md, "Events from the cloud"). */
export interface CloudEvent {
  id: string;
  seq: number;
  type: string;
  workspaceId: string | null;
  at: string;
  data: Record<string, unknown>;
}

/** Handles one event; safe to run twice for the same event (delivery is at least once). */
export type CloudEventHandler = (event: CloudEvent) => Promise<void>;

/** The floor's sync, and a resync after the server was away: re-read what events would have told. */
export type CloudFloorHook = (why: 'hourly' | 'resync' | 'opened') => Promise<void>;

export interface PollResult {
  status: 'not_leader' | 'not_linked' | 'read';
  handled: number;
  next: number | null;
  resync: boolean;
}

/** How long an event id is remembered (the cloud keeps events 7 days). */
const SEEN_SECONDS = 7 * 86_400;
/** An event whose handler keeps failing is passed over after this many tries. */
const MAX_TRIES = 5;
const WAIT_SECONDS = 25;
const FLOOR_MS = 60 * 60_000;
/** The advisory lock one API instance holds while it reads (two-int form: "ofcl", 1). */
const LOCK = [0x6f66636c, 1] as const;

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref?.();
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    });
  });

/**
 * The events reader (contracts/cloud-services.md, "Events from the cloud"): one API instance at a
 * time (the one holding a Postgres advisory lock) long-polls `GET /v1/instance/events`, hands each
 * event to the handlers registered for its type, once (its id is kept in Redis for 7 days), and
 * stores `next` as the cursor after they are handled, which acknowledges them. With no events at
 * all it still syncs every hour ("The floor"), and at once when the cloud answers `resync`.
 */
@Injectable()
export class CloudEventsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(CloudEventsService.name);
  private readonly handlers = new Map<string, CloudEventHandler[]>();
  private readonly floorHooks: CloudFloorHook[] = [];
  private runner: QueryRunner | null = null;
  private stopping: AbortController | null = null;
  private loop: Promise<void> | null = null;
  private floorTimer: NodeJS.Timeout | null = null;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly cloud: CloudService,
    private readonly redis: RedisService,
  ) {
    this.on('instance.updated', (event) => this.instanceUpdated(event));
    this.on('usage.limit', (event) => this.usageLimit(event));
  }

  /** Registers a handler for a type of event: plugins (`account.*`, `session.ended`), GitHub (`github.delivery`). */
  on(type: string, handler: CloudEventHandler): void {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), handler]);
  }

  /** Registers a part of the floor's sync: plugin accounts, GitHub installations. */
  onFloor(hook: CloudFloorHook): void {
    this.floorHooks.push(hook);
  }

  onApplicationBootstrap(): void {
    // The e2e suites drive the reader themselves (pollOnce, start).
    if (process.env.NODE_ENV === 'test' || this.cloud.mode === 'off') return;
    this.start();
    this.floorTimer = setInterval(() => void this.floor('hourly').catch((error: unknown) => this.logger.warn(`Otterflo Cloud floor sync failed: ${String(error)}`)), FLOOR_MS);
    this.floorTimer.unref();
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.floorTimer) clearInterval(this.floorTimer);
    await this.stop();
  }

  /** Starts the long-poll loop (once). */
  start(): void {
    if (this.loop) return;
    this.stopping = new AbortController();
    const signal = this.stopping.signal;
    this.loop = (async () => {
      let backoff = 1_000;
      while (!signal.aborted) {
        try {
          const result = await this.pollOnce({ wait: WAIT_SECONDS, signal });
          if (result.status !== 'read') await sleep(result.status === 'not_leader' ? 15_000 : 10_000, signal);
          backoff = 1_000;
        } catch (error) {
          if (signal.aborted) break;
          if (!(error instanceof CloudError && error.status === 0)) this.logger.warn(`Reading Otterflo Cloud's events: ${error instanceof Error ? error.message : String(error)}`);
          await sleep(backoff, signal);
          backoff = Math.min(backoff * 2, 60_000);
        }
      }
    })();
  }

  /** Stops the loop and lets go of the lock. */
  async stop(): Promise<void> {
    this.stopping?.abort();
    await this.loop?.catch(() => undefined);
    this.loop = null;
    await this.release();
  }

  /** Whether this instance reads: it holds the advisory lock on a connection of its own. */
  async lead(): Promise<boolean> {
    if (this.runner) {
      try {
        await this.runner.query('SELECT 1');
        return true;
      } catch {
        await this.release();
      }
    }
    const runner = this.db.createQueryRunner();
    try {
      await runner.connect();
      const rows: Array<{ ok: boolean }> = await runner.query('SELECT pg_try_advisory_lock($1::int, $2::int) AS "ok"', [...LOCK]);
      if (rows[0]?.ok) {
        this.runner = runner;
        return true;
      }
    } catch (error) {
      this.logger.warn(`The events reader's lock: ${String(error)}`);
    }
    await runner.release().catch(() => undefined);
    return false;
  }

  private async release(): Promise<void> {
    const runner = this.runner;
    this.runner = null;
    if (!runner) return;
    await runner.query('SELECT pg_advisory_unlock($1::int, $2::int)', [...LOCK]).catch(() => undefined);
    await runner.release().catch(() => undefined);
  }

  /**
   * One read: when this instance holds the lock and the server has a link, the events after the
   * cursor (waiting up to `wait` seconds for some), each handled once, then the cursor moved past
   * what was handled. An event whose handler fails stops the batch there, to be read again.
   */
  async pollOnce(options: { wait?: number; signal?: AbortSignal } = {}): Promise<PollResult> {
    if (this.cloud.mode === 'off') return { status: 'not_linked', handled: 0, next: null, resync: false };
    if (!(await this.lead())) return { status: 'not_leader', handled: 0, next: null, resync: false };
    let row = await this.cloud.link(true);
    // Hosted, or a key from the environment, whose start-up check didn't reach the cloud: try it again.
    if (!row && (this.cloud.mode === 'hosted' || this.cloud.keyFromEnvironment)) {
      await this.cloud.refreshOnStart();
      row = await this.cloud.link(true);
    }
    if (!row || row.status === 'revoked' || !(await this.cloud.credentials())) return { status: 'not_linked', handled: 0, next: null, resync: false };
    const after = Number(row.events_cursor) || 0;
    const wait = Math.min(Math.max(options.wait ?? 0, 0), WAIT_SECONDS);
    const { body, requestId } = await this.cloud.client.request<{ events: CloudEvent[]; next: number; resync?: boolean }>({
      method: 'GET',
      path: '/v1/instance/events',
      query: { after, wait, limit: 100 },
      timeoutMs: 30_000 + wait * 1000,
      signal: options.signal,
    });
    const events = Array.isArray(body.events) ? body.events : [];
    if (events.length || body.resync) this.logger.debug(`Otterflo Cloud events after ${after}: ${events.length}${body.resync ? ', resync' : ''} (request ${requestId ?? 'none'})`);
    if (body.resync) {
      await this.floor('resync');
      await this.saveCursor(row.instance_id, Number(body.next) || 0);
      return { status: 'read', handled: 0, next: Number(body.next) || 0, resync: true };
    }
    let cursor = after;
    let handled = 0;
    for (const event of events) {
      const ok = await this.handleOnce(event);
      if (!ok) break;
      cursor = event.seq;
      handled += 1;
    }
    if (handled === events.length && typeof body.next === 'number' && body.next > cursor) cursor = body.next;
    if (cursor !== after) await this.saveCursor(row.instance_id, cursor);
    return { status: 'read', handled, next: cursor, resync: false };
  }

  private async saveCursor(instanceId: string, cursor: number): Promise<void> {
    await this.db.query(`UPDATE "cloud_links" SET "events_cursor" = $1, "checked_at" = now() WHERE "id" = 1 AND "instance_id" = $2`, [cursor, instanceId]);
    this.cloud.invalidate();
  }

  /** Handles an event unless it was handled before; false when its handler failed (read it again later). */
  private async handleOnce(event: CloudEvent): Promise<boolean> {
    const seen = `otterflo:cloud:event:${String(event.id).slice(0, 200)}`;
    const first = await this.redis.client.set(seen, '1', 'EX', SEEN_SECONDS, 'NX');
    if (first !== 'OK') return true;
    try {
      for (const handler of this.handlers.get(event.type) ?? []) await handler(event);
      return true;
    } catch (error) {
      await this.redis.client.del(seen).catch(() => undefined);
      const tries = await this.redis.client
        .multi()
        .incr(`${seen}:tries`)
        .expire(`${seen}:tries`, SEEN_SECONDS)
        .exec()
        .then((replies) => Number(replies?.[0]?.[1] ?? 0))
        .catch(() => MAX_TRIES);
      this.logger.warn(`Otterflo Cloud event ${event.id} (${event.type}) failed, try ${tries}: ${error instanceof Error ? error.message : String(error)}`);
      if (tries >= MAX_TRIES) {
        this.logger.error(`Otterflo Cloud event ${event.id} (${event.type}) is passed over after ${MAX_TRIES} tries.`);
        return true;
      }
      return false;
    }
  }

  /**
   * The floor (contracts/cloud-services.md, "The floor"): the instance, every workspace's
   * registration, and each part's own sync (accounts, installations). `opened` runs at most once a
   * minute, when someone opens Plugins or Otterflo Cloud.
   */
  async floor(why: 'hourly' | 'resync' | 'opened'): Promise<void> {
    if (this.cloud.mode === 'off' || !(await this.cloud.credentials())) return;
    if (why === 'opened') {
      const first = await this.redis.client.set('otterflo:cloud:floor-opened', '1', 'EX', 60, 'NX').catch(() => null);
      if (first !== 'OK') return;
    } else if (why === 'hourly') {
      const first = await this.redis.client.set('otterflo:cloud:floor-hourly', '1', 'EX', 50 * 60, 'NX').catch(() => null);
      if (first !== 'OK') return;
    }
    try {
      await this.cloud.updateFromInstance(await this.cloud.readInstance());
      if (why !== 'opened') await this.cloud.registerAll();
    } catch (error) {
      if (!(error instanceof CloudError)) throw error;
      return;
    }
    for (const hook of this.floorHooks) await hook(why).catch((error: unknown) => this.logger.warn(`Otterflo Cloud floor sync (${why}): ${String(error)}`));
  }

  // --- the cloud's own events -------------------------------------------------------------------

  /** `instance.updated`: the account approved other services, or the plan changed. */
  private async instanceUpdated(event: CloudEvent): Promise<void> {
    const row = await this.cloud.link(true);
    if (!row) return;
    const listed = Array.isArray(event.data.services) ? (event.data.services as unknown[]).filter(isService) : null;
    // `{ id, name, features }` (contracts/plans-and-billing.md, "What the product is told"), or an older cloud's `{ name }`.
    const plan = readPlanRef(event.data.plan);
    if (listed) {
      const services = { ...row.services };
      for (const service of SERVICES) services[service] = { on: services[service]?.on ?? true, approved: listed.includes(service) };
      await this.db.query(`UPDATE "cloud_links" SET "services" = $1, "updated_at" = now() WHERE "id" = 1`, [JSON.stringify(services)]);
    }
    if (plan) {
      await this.db.query(`UPDATE "cloud_links" SET "plan_name" = $1, "plan_id" = $2, "plan_features" = $3, "updated_at" = now() WHERE "id" = 1`, [plan.name, plan.id, JSON.stringify(plan.features)]);
    }
    this.cloud.invalidate();
  }

  /**
   * `usage.limit`: a plan limit near (80%) or reached, for the banners. One that names a workspace is that hosted
   * workspace's own plan, not the server's: the cloud refuses that workspace's calls itself, and no banner changes.
   */
  private async usageLimit(event: CloudEvent): Promise<void> {
    if (event.workspaceId) return;
    const row = await this.cloud.link(true);
    if (!row) return;
    const data = event.data as { service?: unknown; meter?: unknown; state?: unknown; resetsAt?: unknown; paidFromCredit?: unknown; scope?: unknown; mode?: unknown };
    // A person's own limit (the alpha's spend guard) is never the server's: the door reads it per person.
    if (data.scope === 'person') return;
    if (!isService(data.service) || typeof data.meter !== 'string' || (data.state !== 'warning' && data.state !== 'reached') || typeof data.resetsAt !== 'string') return;
    const limits: LinkLimit[] = row.limits.filter((limit) => !(limit.service === data.service && limit.meter === data.meter) && new Date(limit.resetsAt).getTime() > Date.now());
    // Past the allowance with credit paying on (`paidFromCredit`), the service still works: a warning, not a block.
    // `creditOut` comes as `reached` and blocks (contracts/plans-and-billing.md, "What the product is told").
    const state = data.state === 'reached' && data.paidFromCredit === true ? 'warning' : data.state;
    limits.push({ service: data.service, meter: data.meter, state, resetsAt: data.resetsAt, ...(typeof data.mode === 'string' ? { mode: data.mode } : {}) });
    await this.db.query(`UPDATE "cloud_links" SET "limits" = $1, "updated_at" = now() WHERE "id" = 1`, [JSON.stringify(limits)]);
    this.cloud.invalidate();
  }
}
