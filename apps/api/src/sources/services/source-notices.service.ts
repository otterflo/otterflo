import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { invalid } from '../../common/lib/errors.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { InboxNewColumnsDto, ListNewColumnsQueryDto, MarkNewColumnsDoneDto, MarkNewColumnsDoneResultDto } from '../dto/sources.dto.js';
import { NOTICE_COLUMNS, type NoticeColumn } from '../lib/notice-types.js';
import { type ColumnAt, counted } from '../lib/recommended.js';
import type { Audience, ColumnRule, NewColumnPolicy } from '../lib/source-types.js';
import { nameRule } from '../lib/name-rules.js';

interface NoticeRow {
  id: string;
  source_id: string;
  source_name: string;
  team_id: string;
  policy: NewColumnPolicy;
  counts: InboxNewColumnsDto['counts'];
  columns: NoticeColumn[];
  created_at: Date;
  done_at: Date | null;
}

/** Postgres' answer to an UPDATE or INSERT … RETURNING through TypeORM: the rows, or [rows, count]. */
const returned = <T>(result: unknown[]): T[] => (Array.isArray(result[0]) ? (result[0] as T[]) : (result as T[]));

/**
 * The `new_columns` Inbox items (contracts/data-sources.md, "New columns"): each introspection
 * that finds new columns adds one, for the workspace's owners and admins, worked out when the
 * Inbox is read; each marks their own done.
 */
@Injectable()
export class SourceNoticesService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
  ) {}

  /**
   * Records an item for new columns, inside the transaction that gave them their rules (`rule`),
   * or none under `hidden`.
   */
  async record(
    manager: EntityManager,
    source: { id: string; workspaceId: string; audiences: readonly Audience[] },
    policy: NewColumnPolicy,
    columns: ReadonlyArray<ColumnAt & { rule?: ColumnRule }>,
  ): Promise<string> {
    const counts = { columns: columns.length, visible: 0, masked: 0, hidden: 0 };
    const kept: NoticeColumn[] = [];
    for (const at of columns) {
      const level = at.rule ? counted(at.rule, source.audiences) : 'hidden';
      counts[level] += 1;
      if (kept.length >= NOTICE_COLUMNS) continue;
      const name = nameRule(at.column.name, at.table);
      kept.push({
        schema: at.schema,
        table: at.table,
        column: at.column.name,
        type: at.column.type,
        level,
        kind: name.kind,
        reason: name.reason,
        mask: at.rule?.mask ?? name.mask,
      });
    }
    const rows = returned<{ id: string }>(
      await manager.query(
        `INSERT INTO "source_column_notices" ("workspace_id", "source_id", "policy", "counts", "columns") VALUES ($1, $2, $3, $4, $5) RETURNING "id"`,
        [source.workspaceId, source.id, policy, JSON.stringify(counts), JSON.stringify(kept)],
      ),
    );
    return rows[0]!.id;
  }

  /** The caller's items, newest first. Members have none. */
  async list(actor: Actor, workspaceId: string, query: ListNewColumnsQueryDto = {}): Promise<InboxNewColumnsDto[]> {
    const membership = await this.access.membership(actor, workspaceId);
    if (membership.role === 'member') return [];
    const status = query.status ?? 'all';
    const since = query.since ? new Date(query.since) : null;
    const rows: NoticeRow[] = await this.dataSource.query(
      `SELECT n."id", n."source_id", s."name" AS "source_name", s."team_id", n."policy", n."counts", n."columns", n."created_at", d."done_at"
       FROM "source_column_notices" n
       JOIN "sources" s ON s."id" = n."source_id"
       LEFT JOIN "source_column_notice_done" d ON d."notice_id" = n."id" AND d."user_id" = $2
       WHERE n."workspace_id" = $1
         AND ($3 = 'all' OR ($3 = 'open' AND d."done_at" IS NULL) OR ($3 = 'handled' AND d."done_at" IS NOT NULL))
         AND ($4::timestamptz IS NULL OR COALESCE(d."done_at", n."created_at") >= $4::timestamptz)
       ORDER BY COALESCE(d."done_at", n."created_at") DESC, n."id" DESC
       LIMIT $5`,
      [workspaceId, actor.userId, status, since, Math.min(Math.max(query.limit ?? 100, 1), 200)],
    );
    return rows.map((row) => ({
      id: row.id,
      kind: 'new_columns',
      database: { id: row.source_id, name: row.source_name, teamId: row.team_id },
      policy: row.policy,
      counts: row.counts,
      columns: row.columns,
      truncated: row.counts.columns > row.columns.length,
      createdAt: row.created_at,
      doneAt: row.done_at,
    }));
  }

  /** Marks the caller's items done: those named, or with `all` every one still open. */
  async markDone(actor: Actor, workspaceId: string, input: MarkNewColumnsDoneDto): Promise<MarkNewColumnsDoneResultDto> {
    const membership = await this.access.membership(actor, workspaceId);
    if (!input.all && !input.noticeIds?.length) throw invalid('Send the noticeIds of the items to mark done, or all: true.');
    if (membership.role === 'member') return { noticeIds: [] };
    const ids = input.all ? (await this.list(actor, workspaceId, { status: 'open', limit: 200 })).map((notice) => notice.id) : [...new Set(input.noticeIds)];
    if (!ids.length) return { noticeIds: [] };
    const rows = returned<{ notice_id: string }>(
      await this.dataSource.query(
        `INSERT INTO "source_column_notice_done" ("notice_id", "user_id")
         SELECT n."id", $3 FROM "source_column_notices" n WHERE n."id" = ANY($1::uuid[]) AND n."workspace_id" = $2
         ON CONFLICT DO NOTHING RETURNING "notice_id"`,
        [ids, workspaceId, actor.userId],
      ),
    );
    return { noticeIds: rows.map((row) => row.notice_id) };
  }

  /** An item's columns, for the column search (`notice=`); null when it isn't this source's. */
  async columnsOf(sourceId: string, noticeId: string): Promise<NoticeColumn[] | null> {
    const rows: Array<{ columns: NoticeColumn[] }> = await this.dataSource.query(
      `SELECT "columns" FROM "source_column_notices" WHERE "id" = $1 AND "source_id" = $2`,
      [noticeId, sourceId],
    );
    return rows[0]?.columns ?? null;
  }
}
