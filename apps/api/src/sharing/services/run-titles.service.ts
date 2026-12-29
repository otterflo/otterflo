import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { readableChats } from '../../chats/lib/readable-chats.js';
import { TasksService } from '../../tasks/services/tasks.service.js';

/** The chat or the task a run belongs to (a fix has neither). */
export interface RunPlace {
  chatId: string | null;
  taskId: string | null;
}

/**
 * What the runs in a person's list belong to, by name (contracts/product-api.md, "Inbox"). A run
 * stays its person's when its chat is no longer shared with them, or its task is a team's they
 * left; the title isn't theirs to see then. So it is read with the list, and never kept in the
 * run's events.
 */
@Injectable()
export class RunTitlesService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly tasks: TasksService,
  ) {}

  /**
   * The titles of these runs' chats and tasks as they are now, in one look for them all. The answer
   * gives null for a chat without a title yet, a task whose file is gone, and whatever `actor`
   * can't open.
   */
  async of(actor: Actor, workspaceId: string, places: ReadonlyArray<RunPlace | null | undefined>): Promise<(place: RunPlace | null | undefined) => string | null> {
    const chatIds = [...new Set(places.flatMap((place) => (place?.chatId ? [place.chatId] : [])))];
    const taskIds = [...new Set(places.flatMap((place) => (place?.taskId && !place.chatId ? [place.taskId] : [])))];
    const [chats, tasks] = await Promise.all([this.chatTitles(workspaceId, actor.userId, chatIds), taskIds.length ? this.tasks.titlesSeen(actor, workspaceId, taskIds) : new Map<string, string>()]);
    return (place) => (place?.chatId ? chats.get(place.chatId) : place?.taskId ? tasks.get(place.taskId) : null) ?? null;
  }

  private async chatTitles(workspaceId: string, userId: string, chatIds: string[]): Promise<Map<string, string | null>> {
    const readable = await readableChats((sql, params) => this.dataSource.query(sql, params), workspaceId, userId, chatIds);
    if (!readable.size) return new Map();
    const rows: Array<{ id: string; title: string | null }> = await this.dataSource.query(`SELECT "id", "title" FROM "chats" WHERE "id" = ANY($1::uuid[])`, [[...readable]]);
    return new Map(rows.map((row) => [row.id, row.title]));
  }
}
