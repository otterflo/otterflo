import { randomUUID } from 'node:crypto';
import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { CloudError } from '../../cloud/lib/cloud-wire.js';
import { CloudEventsService } from '../../cloud/services/cloud-events.service.js';
import { CloudService } from '../../cloud/services/cloud.service.js';
import { specOf } from '../lib/plugin-triggers.js';

/** Changes close together make one `PUT`. */
const DEBOUNCE_MS = 1_000;
/** How often an instance looks for a new link (a server linked since, or linked again elsewhere). */
const LINK_CHECK_MS = 60_000;

/**
 * Which `provider.event` types this server listens for (contracts/cloud-services.md, "Events from
 * the cloud"): the cloud queues only those, and watches a server's mailboxes only while it listens
 * for `email.received`. The set is what the active routines' plugin triggers hear; it is sent with
 * `PUT /v1/instance/provider-events` whenever routines with a plugin trigger are created, changed,
 * paused, resumed or deleted (one call for changes close together), at the events reader's resync
 * and hourly floor, at start, and when the server is linked to another instance.
 */
@Injectable()
export class RoutineListeningService implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(RoutineListeningService.name);
  private timer: NodeJS.Timeout | null = null;
  private linkTimer: NodeJS.Timeout | null = null;
  /** Sends go one after another. */
  private chain: Promise<unknown> = Promise.resolve();
  /** What this instance last sent, and to which cloud instance: an unchanged set isn't sent again. */
  private sent: { instance: string; types: string } | null = null;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly cloud: CloudService,
    private readonly events: CloudEventsService,
  ) {}

  onModuleInit(): void {
    // The reader's resync (the server was away) and the hourly floor send it whatever was sent before.
    this.events.onFloor(async (why) => {
      if (why !== 'opened') await this.sync(true);
    });
  }

  onApplicationBootstrap(): void {
    // The e2e suites call changed() and sync() themselves.
    if (process.env.NODE_ENV === 'test' || this.cloud.mode === 'off') return;
    this.changed();
    this.linkTimer = setInterval(() => void this.followLink().catch(() => undefined), LINK_CHECK_MS);
    this.linkTimer.unref?.();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.linkTimer) clearInterval(this.linkTimer);
  }

  /** Routines' plugin triggers changed: send the set in a moment, once for changes close together. */
  changed(): void {
    if (this.cloud.mode === 'off' || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.sync(false).catch((error: unknown) => this.logger.warn(`Listening for provider events: ${error instanceof Error ? error.message : String(error)}`));
    }, DEBOUNCE_MS);
    this.timer.unref?.();
  }

  /** The `provider.event` types the active routines' plugin triggers hear, sorted. */
  async types(): Promise<string[]> {
    const rows: Array<{ event: string }> = await this.db.query(
      `SELECT DISTINCT t->>'event' AS "event" FROM "routines" r, jsonb_array_elements(r."triggers") t
       WHERE r."state" = 'active' AND t->>'kind' = 'plugin'`,
    );
    return [...new Set(rows.flatMap((row) => (specOf(row.event) ? [specOf(row.event)!.cloudType] : [])))].sort();
  }

  /**
   * Sends the set to the cloud (`force`: even when it is what this instance sent last), one send
   * after another. Answers what was sent, or null when nothing could be (not linked, out of reach).
   */
  sync(force = true): Promise<string[] | null> {
    const next = this.chain.then(() => this.send(force));
    this.chain = next.catch(() => undefined);
    return next;
  }

  private async send(force: boolean): Promise<string[] | null> {
    if (this.cloud.mode === 'off' || !(await this.cloud.credentials())) return null;
    const row = await this.cloud.link();
    const instance = this.cloud.mode === 'hosted' ? 'hosted' : (row?.instance_id ?? null);
    if (!instance || row?.status === 'revoked') return null;
    const types = await this.types();
    const key = types.join(',');
    if (!force && this.sent && this.sent.instance === instance && this.sent.types === key) return types;
    try {
      await this.cloud.client.request({ method: 'PUT', path: '/v1/instance/provider-events', body: { types }, idempotencyKey: `of-provider-events-${randomUUID()}` });
      this.sent = { instance, types: key };
      return types;
    } catch (error) {
      // Out of reach or refused: the next change, the floor or the link check tries again.
      this.sent = null;
      if (!(error instanceof CloudError)) throw error;
      this.logger.warn(`PUT /v1/instance/provider-events: ${error.message}`);
      return null;
    }
  }

  /** A server linked since (or to another instance): it listens for nothing there until told. */
  private async followLink(): Promise<void> {
    const row = await this.cloud.link();
    const instance = this.cloud.mode === 'hosted' ? 'hosted' : (row?.instance_id ?? null);
    if (instance && instance !== this.sent?.instance) await this.sync(true);
  }
}
