import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { CloudService } from '../../cloud/services/cloud.service.js';
import { editorOfChange, hostedEditorTag, newSeatTag, utcDay } from '../lib/seats.js';

/** How many (workspace, person, day) already written this process remembers, so a busy editor costs no query. */
const SEEN_MAX = 20_000;

/**
 * Who edited in each workspace each UTC day (contracts/plans-and-billing.md, "Counting editors"):
 * a person who started a run (its `started_by`: by hand, by chat, a routine they own, their API
 * key), saved a change to a file themselves, or kept an agent's change. Reading, commenting,
 * approving a card, answering a question, joining or being invited never count. Kept only on a
 * server that talks to Otterflo Cloud; SeatReporter sends them.
 */
@Injectable()
export class SeatsService {
  private readonly logger = new Logger(SeatsService.name);
  private readonly seen = new Set<string>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly cloud: CloudService,
  ) {}

  /** Records that a person edited in a workspace today (or on the day of `at`). Never fails the caller. */
  async record(workspaceId: string, userId: string | null | undefined, at = new Date(), manager?: EntityManager): Promise<void> {
    if (!userId) return;
    const day = utcDay(at);
    const key = `${workspaceId.toLowerCase()}:${userId.toLowerCase()}:${day}`;
    if (this.seen.has(key) || !(await this.reporting())) return;
    try {
      await (manager ?? this.dataSource.manager).query(
        `INSERT INTO "editor_days" ("workspace_id", "user_id", "day") SELECT $1, $2, $3::date
         WHERE EXISTS (SELECT 1 FROM "users" WHERE "id" = $2) ON CONFLICT DO NOTHING`,
        [workspaceId, userId, day],
      );
      if (this.seen.size >= SEEN_MAX) this.seen.clear();
      this.seen.add(key);
    } catch (error) {
      // In a caller's transaction, a failure here would roll it back: only outside one is it swallowed.
      if (manager) throw error;
      this.logger.warn(`An editor of workspace ${workspaceId} on ${day} wasn't recorded: ${String(error)}`);
    }
  }

  /** The storage service's change events: a file a person changed themselves makes them an editor that day. */
  async recordChanges(events: ReadonlyArray<Record<string, unknown>>): Promise<void> {
    if (!(await this.reporting())) return;
    for (const event of events) {
      const editor = editorOfChange(event);
      if (editor) await this.record(editor.workspaceId, editor.userId, new Date(`${editor.day}T12:00:00Z`));
    }
  }

  /** Whether editors are reported: hosted, or a self-hosted server linked to Otterflo Cloud. A server without a link keeps none. */
  async reporting(): Promise<boolean> {
    if (this.cloud.mode === 'hosted') return true;
    if (this.cloud.mode === 'off') return false;
    return (await this.cloud.credentials()) !== null;
  }

  /** A person's editor tag: `user:<id>` on hosted, their kept `server-person:` tag on a self-hosted server. */
  async tagOf(userId: string): Promise<string> {
    if (this.cloud.mode === 'hosted') return hostedEditorTag(userId);
    const rows: Array<{ tag: string }> = await this.dataSource.query(
      `WITH made AS (INSERT INTO "seat_tags" ("user_id", "tag") VALUES ($1, $2) ON CONFLICT ("user_id") DO NOTHING RETURNING "tag")
       SELECT "tag" FROM made UNION ALL SELECT "tag" FROM "seat_tags" WHERE "user_id" = $1`,
      [userId, newSeatTag()],
    );
    return rows[0]!.tag;
  }
}
