import { randomUUID } from 'node:crypto';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { CloudError } from '../../cloud/lib/cloud-wire.js';
import { CloudService } from '../../cloud/services/cloud.service.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { FakeCloudSeats } from '../lib/fake-cloud-seats.js';
import { dayOf, oldestDay, readSeatsAnswer, SEATS_BATCH, SEATS_PATH, SEATS_REPORT_EVERY_MS, type SeatRecord, seatRecord } from '../lib/seats.js';
import { SeatsService } from './seats.service.js';

const REPORT_LOCK_KEY = 'otterflo:seats:report';
const MAX_BATCHES = 20;
/** Sent rows are kept this long, then pruned. */
const KEEP_SENT_DAYS = 40;

export interface SeatReportResult {
  sent: number;
  duplicates: number;
  refused: number;
}

interface StoredDay {
  workspace_id: string;
  user_id: string;
  day: string | Date;
}

/**
 * Reports editors to Otterflo Cloud (contracts/plans-and-billing.md, "Counting editors"), as
 * SandboxTimeReporter reports sandbox time: every minute, on one API instance at a time, the days not
 * sent yet go to `POST /v1/instance/usage/seats` on the link's credentials (hosted's service token),
 * at most 500 a request, and are marked sent once it answers. The cloud stores each once per (meter,
 * `ref`), so a batch sent again counts once. A batch it refuses goes a record at a time; an
 * unreachable cloud, or a server not linked, leaves everything for the next round. Days older than
 * the cloud takes (35) are left out.
 */
@Injectable()
export class SeatReporter implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(SeatReporter.name);
  private timer: NodeJS.Timeout | null = null;
  /** The fake's side, when `OTTERFLO_CLOUD=fake`: tests read what it stored, and the fake billing counts editors from it. */
  readonly fake: FakeCloudSeats | null;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly cloud: CloudService,
    private readonly redis: RedisService,
    private readonly seats: SeatsService,
  ) {
    if (cloud.fake) {
      this.fake = new FakeCloudSeats(cloud.fake);
      this.fake.attach();
    } else {
      this.fake = null;
    }
  }

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      void this.round().catch((error: unknown) => this.logger.warn(`Reporting editors: ${String(error)}`));
    }, SEATS_REPORT_EVERY_MS);
    this.timer.unref();
  }

  beforeApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async round(): Promise<void> {
    if (!(await this.seats.reporting())) return;
    const locked = await this.redis.client.set(REPORT_LOCK_KEY, '1', 'PX', SEATS_REPORT_EVERY_MS - 5_000, 'NX');
    if (locked) await this.flush();
  }

  /** Sends what waits, oldest first, until none does or the cloud can't take more now. */
  async flush(): Promise<SeatReportResult> {
    const result: SeatReportResult = { sent: 0, duplicates: 0, refused: 0 };
    if (!(await this.seats.reporting())) return result;
    // Too old for the cloud, and long sent: neither is ever sent again.
    await this.dataSource.query(`DELETE FROM "editor_days" WHERE "sent_at" IS NULL AND "day" < $1::date`, [oldestDay()]);
    await this.dataSource.query(`DELETE FROM "editor_days" WHERE "sent_at" IS NOT NULL AND "day" < (now() AT TIME ZONE 'UTC')::date - $1::int`, [KEEP_SENT_DAYS]);
    for (let batch = 0; batch < MAX_BATCHES; batch++) {
      const rows: StoredDay[] = await this.dataSource.query(
        `SELECT "workspace_id", "user_id", "day" FROM "editor_days" WHERE "sent_at" IS NULL ORDER BY "day", "workspace_id", "user_id" LIMIT $1`,
        [SEATS_BATCH],
      );
      if (!rows.length) break;
      const outcome = await this.send(rows);
      if (!outcome) break;
      result.sent += outcome.sent;
      result.duplicates += outcome.duplicates;
      result.refused += outcome.refused;
      if (rows.length < SEATS_BATCH) break;
    }
    return result;
  }

  private async send(rows: StoredDay[]): Promise<SeatReportResult | null> {
    const records: SeatRecord[] = [];
    for (const row of rows) records.push(seatRecord(row.workspace_id, dayOf(row.day), await this.seats.tagOf(row.user_id)));
    try {
      // Each workspace is registered first (the cloud refuses a whole batch that names one it doesn't know).
      for (const workspaceId of new Set(rows.map((row) => row.workspace_id))) await this.cloud.ensureWorkspace(workspaceId);
      const answer = await this.post(records);
      await this.markSent(rows);
      return { sent: rows.length, duplicates: answer.duplicates, refused: 0 };
    } catch (error) {
      if (!(error instanceof CloudError && (error.status === 400 || error.status === 404))) {
        this.logger.warn(`Otterflo Cloud didn't take ${rows.length} editor records now: ${describe(error)}`);
        return null;
      }
    }
    const result: SeatReportResult = { sent: 0, duplicates: 0, refused: 0 };
    for (const [i, row] of rows.entries()) {
      try {
        result.duplicates += (await this.post([records[i]!])).duplicates;
        result.sent++;
      } catch (error) {
        if (!(error instanceof CloudError && (error.status === 400 || error.status === 404))) {
          this.logger.warn(`Otterflo Cloud didn't take an editor record now: ${describe(error)}`);
          return result.sent ? result : null;
        }
        this.logger.warn(`Otterflo Cloud refused editor record ${records[i]!.ref}: ${error.message} It is left out.`);
        result.refused++;
      }
      await this.markSent([row]);
    }
    return result;
  }

  private async post(records: SeatRecord[]): Promise<{ accepted: number; duplicates: number }> {
    const answer = await this.cloud.client.request({ method: 'POST', path: SEATS_PATH, body: { records }, idempotencyKey: randomUUID() });
    const read = readSeatsAnswer(answer.body);
    if (!read) throw new CloudError(502, 'bad_answer', "Otterflo Cloud's answer to the editor records isn't what the contract says.");
    return read;
  }

  private async markSent(rows: StoredDay[]): Promise<void> {
    for (const row of rows) {
      await this.dataSource.query(`UPDATE "editor_days" SET "sent_at" = now() WHERE "workspace_id" = $1 AND "user_id" = $2 AND "day" = $3::date AND "sent_at" IS NULL`, [
        row.workspace_id,
        row.user_id,
        dayOf(row.day),
      ]);
    }
  }
}

const describe = (error: unknown): string => (error instanceof CloudError ? `${error.status} ${error.code}: ${error.message}` : String(error));
