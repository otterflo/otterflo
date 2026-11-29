import { randomUUID } from 'node:crypto';
import { type BeforeApplicationShutdown, Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { CloudError } from '../../cloud/lib/cloud-wire.js';
import { CloudService } from '../../cloud/services/cloud.service.js';
import { RedisService } from '../../redis/services/redis.service.js';
import {
  CLOUD_SANDBOX_BATCH,
  CLOUD_SANDBOX_RECORDS_PATH,
  type CloudSandboxAnswer,
  type CloudSandboxRecord,
  readCloudAnswer,
  REPORT_EVERY_MS,
  type StoredSandboxRecord,
  toCloudRecord,
} from '../lib/cloud-sandbox-records.js';
import { FakeCloudSandboxes } from '../lib/fake-cloud-sandboxes.js';
import { sandboxTimeOn } from '../lib/sandbox-time.js';

const REPORT_LOCK_KEY = 'otterflo:sandbox-time:report';
/** At most this many batches a minute: a backlog drains over the next minutes. */
const MAX_BATCHES = 20;

/** What one round sent: taken by the cloud (of which it had stored `duplicates` before), and refused by it (left out, logged). */
export interface ReportResult {
  sent: number;
  duplicates: number;
  refused: number;
}

/**
 * Reports Otterflo's sandbox time to billing (contracts/run-locations.md, "Usage records"): every
 * minute, on one API instance at a time, the oldest records not sent yet go to Otterflo Cloud's
 * `POST /v1/instance/usage/sandboxes` on the link's credentials (hosted's service token), at most
 * 500 a request, and are marked sent once it answers. The cloud stores each once per (meter,
 * `ref`), so a batch sent again after a lost answer is counted once. A batch the cloud refuses is
 * sent a record at a time, and a record it still refuses is left out and logged; an unreachable
 * cloud or a refused key leaves everything for the next round. With `SANDBOX_TIME=off`, or no
 * cloud, nothing is sent.
 */
@Injectable()
export class SandboxTimeReporter implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(SandboxTimeReporter.name);
  private timer: NodeJS.Timeout | null = null;
  /** The fake's side, when `OTTERFLO_CLOUD=fake`: tests read what it stored and send its `usage.limit`. */
  readonly fake: FakeCloudSandboxes | null;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly cloud: CloudService,
    private readonly redis: RedisService,
  ) {
    if (cloud.fake) {
      this.fake = new FakeCloudSandboxes(cloud.fake);
      this.fake.attach();
    } else {
      this.fake = null;
    }
  }

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      void this.round().catch((error: unknown) => this.logger.warn(`Reporting sandbox time: ${String(error)}`));
    }, REPORT_EVERY_MS);
    this.timer.unref();
  }

  beforeApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async round(): Promise<void> {
    if (!sandboxTimeOn() || this.cloud.mode === 'off') return;
    const locked = await this.redis.client.set(REPORT_LOCK_KEY, '1', 'PX', REPORT_EVERY_MS - 5_000, 'NX');
    if (locked) await this.flush();
  }

  /** Sends what waits, oldest first, until none does or the cloud can't take more now. */
  async flush(): Promise<ReportResult> {
    const result: ReportResult = { sent: 0, duplicates: 0, refused: 0 };
    if (!sandboxTimeOn() || this.cloud.mode === 'off') return result;
    for (let batch = 0; batch < MAX_BATCHES; batch++) {
      const rows: StoredSandboxRecord[] = await this.dataSource.query(
        `SELECT "id", "workspace_id", "meter", "quantity", "dimensions", "at", "ref" FROM "sandbox_usage_records"
         WHERE "sent_at" IS NULL ORDER BY "at", "id" LIMIT $1`,
        [CLOUD_SANDBOX_BATCH],
      );
      if (!rows.length) break;
      const outcome = await this.send(rows);
      if (!outcome) break;
      result.sent += outcome.sent;
      result.duplicates += outcome.duplicates;
      result.refused += outcome.refused;
      if (rows.length < CLOUD_SANDBOX_BATCH) break;
    }
    return result;
  }

  /** One batch; null when the cloud couldn't take it now (try again next round). */
  private async send(rows: StoredSandboxRecord[]): Promise<ReportResult | null> {
    try {
      const answer = await this.post(rows.map(toCloudRecord));
      await this.markSent(rows.map((row) => row.id));
      return { sent: rows.length, duplicates: answer.duplicates, refused: 0 };
    } catch (error) {
      if (!(error instanceof CloudError && error.status === 400)) {
        this.logger.warn(`Otterflo Cloud didn't take ${rows.length} sandbox time records now: ${describe(error)}`);
        return null;
      }
    }
    // Something in the batch isn't what the wire takes: a record at a time, so the rest go.
    const result: ReportResult = { sent: 0, duplicates: 0, refused: 0 };
    for (const row of rows) {
      try {
        result.duplicates += (await this.post([toCloudRecord(row)])).duplicates;
        result.sent++;
      } catch (error) {
        if (!(error instanceof CloudError && error.status === 400)) {
          this.logger.warn(`Otterflo Cloud didn't take a sandbox time record now: ${describe(error)}`);
          return result.sent ? result : null;
        }
        this.logger.warn(`Otterflo Cloud refused sandbox time record ${row.ref} (${row.meter}): ${error.message} It is left out.`);
        result.refused++;
      }
      await this.markSent([row.id]);
    }
    return result;
  }

  private async post(records: CloudSandboxRecord[]): Promise<CloudSandboxAnswer> {
    const answer = await this.cloud.client.request({ method: 'POST', path: CLOUD_SANDBOX_RECORDS_PATH, body: { records }, idempotencyKey: randomUUID() });
    const read = readCloudAnswer(answer.body);
    if (!read) throw new CloudError(502, 'bad_answer', "Otterflo Cloud's answer to the sandbox time records isn't what the contract says.");
    return read;
  }

  private async markSent(ids: string[]): Promise<void> {
    await this.dataSource.query(`UPDATE "sandbox_usage_records" SET "sent_at" = now() WHERE "id" = ANY($1::uuid[]) AND "sent_at" IS NULL`, [ids]);
  }
}

const describe = (error: unknown): string => (error instanceof CloudError ? `${error.status} ${error.code}: ${error.message}` : String(error));
