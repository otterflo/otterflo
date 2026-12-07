import { Injectable, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { type ChatLead, ChatLeads } from '../../chats/services/chat-leads.js';
import { MyFilesService } from '../../my-files/services/my-files.service.js';
import type { Run } from '../../runs/entities/run.entity.js';
import type { StorageSession } from '../../storage/services/storage-public.client.js';
import { StoragePublicClient } from '../../storage/services/storage-public.client.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { planPathOf } from '../lib/plan-file.js';
import { GOING_HELPER_STATES } from '../lib/swarm-types.js';

/**
 * A lead that stays (contracts/agent-swarms.md, "A lead that stays"): a chat whose agent keeps a plan
 * file, starts agents for pieces of it and decides what's next across many turns. Its plan file is
 * in its person's My files, which its runs read and write even when they reach no other My files;
 * the chat list gives such a chat `lead: { plan, going, total, needsYou }`.
 */
@Injectable()
export class StandingLeadsService implements OnModuleInit {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly chatLeads: ChatLeads,
    private readonly myFiles: MyFilesService,
    private readonly storageAccess: StorageAccessService,
    private readonly storage: StoragePublicClient,
  ) {}

  onModuleInit(): void {
    this.chatLeads.set((actor, workspaceId, chatIds) => this.leadsOf(actor, workspaceId, chatIds));
  }

  /** A chat run's plan file: `/My files/plans/<chat title> (<chat id>).md`, its own chat's only. Null for any other run. */
  async planOf(run: Pick<Run, 'kind' | 'chatId'>): Promise<string | null> {
    if (run.kind !== 'chat' || !run.chatId) return null;
    const rows: Array<{ title: string | null }> = await this.dataSource.query(`SELECT "title" FROM "chats" WHERE "id" = $1 AND "deleted_at" IS NULL`, [run.chatId]);
    return rows[0] ? planPathOf(rows[0].title, run.chatId) : null;
  }

  /**
   * Whether a run writes its chat's plan file without asking (contracts/agent-swarms.md, "A lead
   * that stays"): only that chat's lead (a run of it that started agents), and only while the chat
   * isn't shared. In a shared chat others can steer the lead with their messages, so a write into
   * its person's own My files follows write_file's rule, as any write does.
   */
  async writesPlanFreely(run: Pick<Run, 'id' | 'kind' | 'chatId'>): Promise<boolean> {
    if (run.kind !== 'chat' || !run.chatId) return false;
    const rows: Array<{ leads: boolean; shared: boolean }> = await this.dataSource.query(
      `SELECT EXISTS (SELECT 1 FROM "swarms" s JOIN "swarm_helpers" h ON h."swarm_id" = s."id" WHERE s."lead_run_id" = $1) AS "leads",
         EXISTS (SELECT 1 FROM "chat_members" m WHERE m."chat_id" = $2) AS "shared"`,
      [run.id, run.chatId],
    );
    return !!rows[0]?.leads && !rows[0].shared;
  }

  /**
   * The person's My files, read and write, as the run's person and agent: the MCP server reaches the
   * plan file through it, and that one file only. Made the first time.
   */
  async planFiles(actor: Actor, workspaceId: string): Promise<StorageSession> {
    const rootId = await this.myFiles.ensure(workspaceId, { userId: actor.userId, name: displayName(actor) });
    const { token } = await this.storageAccess.issueRoots(actor, workspaceId, { [rootId]: ['list', 'read', 'write'] });
    return this.storage.withToken(token);
  }

  /** The lead wrote its plan: the chat list names it from now on. */
  async planWritten(run: Pick<Run, 'chatId' | 'startedBy' | 'workspaceId'>, path: string): Promise<void> {
    if (!run.chatId) return;
    await this.dataSource.query(
      `INSERT INTO "chat_plans" ("chat_id", "user_id", "workspace_id", "path", "written_at") VALUES ($1, $2, $3, $4, now())
       ON CONFLICT ("chat_id", "user_id") DO UPDATE SET "path" = EXCLUDED."path", "written_at" = now()`,
      [run.chatId, run.startedBy, run.workspaceId, path],
    );
  }

  /**
   * The chat list's `lead` for some chats, as one caller reads them: a chat whose runs started
   * agents, or whose lead kept a plan for the caller. `needsYou` counts the caller's open cards, its
   * runs' and its agents'.
   */
  async leadsOf(actor: Pick<Actor, 'userId'>, workspaceId: string, chatIds: string[]): Promise<Map<string, ChatLead>> {
    if (!chatIds.length) return new Map();
    const going = GOING_HELPER_STATES.map((state) => `'${state}'`).join(', ');
    const [agents, plans, cards]: [
      Array<{ chat_id: string; total: number; going: number }>,
      Array<{ chat_id: string; path: string }>,
      Array<{ chat_id: string; count: number }>,
    ] = await Promise.all([
      this.dataSource.query(
        `SELECT l."chat_id", count(h."id")::int AS "total", (count(h."id") FILTER (WHERE h."state" IN (${going})))::int AS "going"
         FROM "swarm_helpers" h JOIN "swarms" s ON s."id" = h."swarm_id" JOIN "runs" l ON l."id" = s."lead_run_id"
         WHERE l."chat_id" = ANY($1::uuid[]) AND l."workspace_id" = $2
         GROUP BY l."chat_id"`,
        [chatIds, workspaceId],
      ),
      this.dataSource.query(`SELECT "chat_id", "path" FROM "chat_plans" WHERE "chat_id" = ANY($1::uuid[]) AND "user_id" = $2`, [chatIds, actor.userId]),
      this.dataSource.query(
        `SELECT COALESCE(r."chat_id", l."chat_id") AS "chat_id", count(*)::int AS "count"
         FROM "approvals" a JOIN "runs" r ON r."id" = a."run_id"
         LEFT JOIN "swarms" s ON s."id" = r."swarm_id" LEFT JOIN "runs" l ON l."id" = s."lead_run_id"
         WHERE a."workspace_id" = $2 AND a."requested_for" = $3 AND a."status" = 'pending'
           AND (r."chat_id" = ANY($1::uuid[]) OR l."chat_id" = ANY($1::uuid[]))
         GROUP BY 1`,
        [chatIds, workspaceId, actor.userId],
      ),
    ]);
    const byChat = new Map<string, ChatLead>();
    const lead = (chatId: string) => {
      let found = byChat.get(chatId);
      if (!found) byChat.set(chatId, (found = { plan: null, going: 0, total: 0, needsYou: 0 }));
      return found;
    };
    for (const row of agents) if (row.total > 0) Object.assign(lead(row.chat_id), { total: row.total, going: row.going });
    for (const row of plans) lead(row.chat_id).plan = row.path;
    for (const row of cards) {
      const found = byChat.get(row.chat_id);
      if (found) found.needsYou = row.count;
    }
    return byChat;
  }
}
