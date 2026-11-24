import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { invalid } from '../../common/lib/errors.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { InboxAutomationNoticeDto, ListAutomationNoticesQueryDto, MarkAutomationNoticesDoneDto } from '../dto/automations.dto.js';
import type { PausedReason } from '../lib/automation-types.js';

interface NoticeRow {
  id: string;
  reason: PausedReason;
  message: string;
  created_at: Date;
  done_at: Date | null;
  automation_id: string;
  automation_name: string;
  owner_id: string;
  owner_name: string | null;
  owner_email: string | null;
}

/**
 * The Inbox's `automation_paused` items (contracts/automations.md, "Pausing"). An item is for one
 * person, or (no recipient) for the workspace's owners and admins, worked out when the Inbox is
 * read. Each person marks their own done.
 */
@Injectable()
export class AutomationNoticesService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
  ) {}

  /** Adds an item for each recipient: a user id, or null for the owners and admins. */
  async add(
    input: { workspaceId: string; automationId: string; reason: PausedReason; message: string; recipients: Array<string | null> },
    manager: EntityManager = this.dataSource.manager,
  ): Promise<void> {
    for (const recipient of new Set(input.recipients)) {
      await manager.query(
        `INSERT INTO "automation_notices" ("workspace_id", "automation_id", "recipient_id", "reason", "message") VALUES ($1, $2, $3, $4, $5)`,
        [input.workspaceId, input.automationId, recipient, input.reason, input.message],
      );
    }
  }

  async list(actor: Actor, workspaceId: string, query: ListAutomationNoticesQueryDto = {}): Promise<InboxAutomationNoticeDto[]> {
    const { role, workspace } = await this.access.membership(actor, workspaceId);
    const status = query.status ?? 'all';
    const since = query.since ? new Date(query.since) : null;
    const rows: NoticeRow[] = await this.dataSource.query(
      `SELECT n."id", n."reason", n."message", n."created_at", d."done_at",
              a."id" AS "automation_id", a."name" AS "automation_name", a."owner_id", u."name" AS "owner_name", u."email" AS "owner_email"
       FROM "automation_notices" n
       JOIN "automations" a ON a."id" = n."automation_id"
       LEFT JOIN "users" u ON u."id" = a."owner_id"
       LEFT JOIN "automation_notice_done" d ON d."notice_id" = n."id" AND d."user_id" = $2
       WHERE n."workspace_id" = $1 AND (n."recipient_id" = $2 OR (n."recipient_id" IS NULL AND $3))
         AND ($4 = 'all' OR ($4 = 'open' AND d."done_at" IS NULL) OR ($4 = 'handled' AND d."done_at" IS NOT NULL))
         AND ($5::timestamptz IS NULL OR COALESCE(d."done_at", n."created_at") >= $5::timestamptz)
       ORDER BY COALESCE(d."done_at", n."created_at") DESC, n."id" DESC
       LIMIT $6`,
      [workspace.id, actor.userId, role !== 'member', status, since, Math.min(Math.max(query.limit ?? 100, 1), 200)],
    );
    return rows.map((row) => ({
      id: row.id,
      kind: 'automation_paused',
      reason: row.reason,
      message: row.message,
      automation: {
        id: row.automation_id,
        name: row.automation_name,
        owner: { userId: row.owner_id, name: row.owner_name || row.owner_email ? displayName({ name: row.owner_name ?? '', email: row.owner_email ?? '' }) : 'Former member' },
      },
      createdAt: row.created_at,
      doneAt: row.done_at,
    }));
  }

  async markDone(actor: Actor, workspaceId: string, input: MarkAutomationNoticesDoneDto): Promise<{ noticeIds: string[] }> {
    const { workspace, role } = await this.access.membership(actor, workspaceId);
    if (!input.all && !input.noticeIds?.length) throw invalid('Send the noticeIds of the items to mark done, or all: true.');
    const ids = input.all
      ? (await this.list(actor, workspace.id, { status: 'open', limit: 200 })).map((notice) => notice.id)
      : [...new Set(input.noticeIds)];
    if (!ids.length) return { noticeIds: [] };
    // Only the caller's own items: theirs, or the owners' and admins' while they are one.
    const rows: Array<{ notice_id: string }> = await this.dataSource.query(
      `INSERT INTO "automation_notice_done" ("notice_id", "user_id")
       SELECT n."id", $3 FROM "automation_notices" n
       WHERE n."id" = ANY($1::uuid[]) AND n."workspace_id" = $2 AND (n."recipient_id" = $3 OR (n."recipient_id" IS NULL AND $4))
       ON CONFLICT DO NOTHING RETURNING "notice_id"`,
      [ids, workspace.id, actor.userId, role !== 'member'],
    );
    return { noticeIds: rows.map((row) => row.notice_id) };
  }
}
