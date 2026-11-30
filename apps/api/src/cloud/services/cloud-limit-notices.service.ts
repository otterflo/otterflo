import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { invalid } from '../../common/lib/errors.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { InboxCloudLimitDto, ListCloudLimitsQueryDto, MarkCloudLimitsDoneDto, MarkCloudLimitsDoneResultDto } from '../dto/cloud.dto.js';
import { SERVICES } from '../lib/cloud-wire.js';
import { CloudEventsService, type CloudEvent } from './cloud-events.service.js';
import { CloudLinkService } from './cloud-link.service.js';
import { CloudService } from './cloud.service.js';

interface NoticeRow {
  id: string;
  service: string;
  meter: string;
  resets_at: Date;
  created_at: Date;
  done_at: Date | null;
}

/** Postgres' answer to an INSERT … RETURNING through TypeORM: the rows, or [rows, count]. */
const returned = <T>(result: unknown[]): T[] => (Array.isArray(result[0]) ? (result[0] as T[]) : (result as T[]));

/**
 * The Inbox's `cloud_limit` items (contracts/cloud-services.md, "The Inbox at a plan limit"): a
 * plan limit Otterflo Cloud said this server reached (`usage.limit` `reached`). The limit is the
 * server's, so the item shows in every workspace to its owners and admins and to server admins,
 * while the link still says it holds; each person marks it done once, for every workspace.
 * Self-hosted servers only: hosted has no server admins, and its plans are each workspace's.
 */
@Injectable()
export class CloudLimitNoticesService implements OnModuleInit {
  private readonly logger = new Logger(CloudLimitNoticesService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly cloud: CloudService,
    private readonly link: CloudLinkService,
    private readonly events: CloudEventsService,
    private readonly access: WorkspaceAccessService,
  ) {}

  onModuleInit(): void {
    this.events.on('usage.limit', (event) => this.record(event));
  }

  /** `usage.limit` `reached`: one item per service, meter and period (a repeat changes nothing). */
  async record(event: CloudEvent): Promise<void> {
    if (this.cloud.mode !== 'self_hosted') return;
    const data = event.data as { service?: unknown; meter?: unknown; state?: unknown; resetsAt?: unknown; paidFromCredit?: unknown };
    // Credit paying on past the allowance stops nothing: no item (contracts/plans-and-billing.md, "What the product is told").
    if (data.state !== 'reached' || data.paidFromCredit === true || typeof data.service !== 'string' || !(SERVICES as readonly string[]).includes(data.service)) return;
    if (typeof data.meter !== 'string' || !/^[a-z_]{1,60}$/.test(data.meter) || typeof data.resetsAt !== 'string' || Number.isNaN(Date.parse(data.resetsAt))) return;
    await this.db.query(`INSERT INTO "cloud_limit_notices" ("service", "meter", "resets_at") VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [data.service, data.meter, new Date(data.resetsAt)]);
    this.logger.log(`Otterflo Cloud: this server reached its plan's ${data.service} ${data.meter} limit until ${data.resetsAt}`);
  }

  /** Whether the caller gets the items in this workspace: its owners and admins, and server admins. */
  private async recipient(actor: Actor, workspaceId: string): Promise<{ serverAdmin: boolean } | null> {
    const membership = await this.access.membership(actor, workspaceId);
    if (this.cloud.mode !== 'self_hosted' || actor.apiKey || actor.run) return null;
    const serverAdmin = await this.cloud.isServerAdmin(actor);
    return serverAdmin || membership.role !== 'member' ? { serverAdmin } : null;
  }

  /** The caller's items, newest first: open while the link still says the limit holds. */
  async list(actor: Actor, workspaceId: string, query: ListCloudLimitsQueryDto = {}): Promise<InboxCloudLimitDto[]> {
    const who = await this.recipient(actor, workspaceId);
    if (!who) return [];
    const row = await this.cloud.link(true);
    const reached = (row?.limits ?? []).filter((limit) => limit.state === 'reached' && new Date(limit.resetsAt).getTime() > Date.now());
    const holds = (notice: NoticeRow) => reached.some((limit) => limit.service === notice.service && limit.meter === notice.meter && new Date(limit.resetsAt).getTime() === new Date(notice.resets_at).getTime());
    const status = query.status ?? 'all';
    const since = query.since ? new Date(query.since) : null;
    const rows: NoticeRow[] = await this.db.query(
      `SELECT n."id", n."service", n."meter", n."resets_at", n."created_at", d."done_at"
       FROM "cloud_limit_notices" n
       LEFT JOIN "cloud_limit_notice_done" d ON d."notice_id" = n."id" AND d."user_id" = $1
       WHERE ($2 = 'all' OR ($2 = 'open' AND d."done_at" IS NULL) OR ($2 = 'handled' AND d."done_at" IS NOT NULL))
         AND ($3::timestamptz IS NULL OR COALESCE(d."done_at", n."created_at") >= $3::timestamptz)
       ORDER BY COALESCE(d."done_at", n."created_at") DESC, n."id" DESC
       LIMIT 200`,
      [actor.userId, status, since],
    );
    const view = await this.link.view(actor);
    const manageUrl = who.serverAdmin ? (view.links?.billing ?? null) : null;
    return rows
      .filter((notice) => notice.done_at !== null || holds(notice))
      .slice(0, Math.min(Math.max(query.limit ?? 100, 1), 200))
      .map((notice) => ({
        id: notice.id,
        kind: 'cloud_limit',
        service: notice.service as InboxCloudLimitDto['service'],
        meter: notice.meter,
        resetsAt: new Date(notice.resets_at).toISOString(),
        createdAt: new Date(notice.created_at).toISOString(),
        canManage: who.serverAdmin,
        manageUrl,
        linkedBy: view.linkedBy ? { name: view.linkedBy.name } : null,
        doneAt: notice.done_at ? new Date(notice.done_at).toISOString() : null,
      }));
  }

  /** Marks the caller's items done: those named, or with `all` every one still open. */
  async markDone(actor: Actor, workspaceId: string, input: MarkCloudLimitsDoneDto): Promise<MarkCloudLimitsDoneResultDto> {
    const who = await this.recipient(actor, workspaceId);
    if (!input.all && !input.noticeIds?.length) throw invalid('Send the noticeIds of the items to mark done, or all: true.');
    if (!who) return { noticeIds: [] };
    const ids = input.all ? (await this.list(actor, workspaceId, { status: 'open', limit: 200 })).map((notice) => notice.id) : [...new Set(input.noticeIds)];
    if (!ids.length) return { noticeIds: [] };
    const rows = returned<{ notice_id: string }>(
      await this.db.query(
        `INSERT INTO "cloud_limit_notice_done" ("notice_id", "user_id")
         SELECT n."id", $2 FROM "cloud_limit_notices" n WHERE n."id" = ANY($1::uuid[])
         ON CONFLICT DO NOTHING RETURNING "notice_id"`,
        [ids, actor.userId],
      ),
    );
    return { noticeIds: rows.map((row) => row.notice_id) };
  }
}
