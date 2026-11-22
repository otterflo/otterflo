import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { isUuid } from '../../common/lib/ids.js';
import type { Actor } from '../../auth/lib/actor.js';

/** A member's `lastActiveAt` is written at most this often. */
export const ACTIVITY_INTERVAL_MS = 5 * 60_000;

/** Past this many people, the throttle drops the entries that expired. */
const MAX_ENTRIES = 10_000;

/** Remembers when each member's activity was last written here, so busy clients write once per interval. */
export class ActivityThrottle {
  private readonly last = new Map<string, number>();

  constructor(
    private readonly intervalMs = ACTIVITY_INTERVAL_MS,
    private readonly now: () => number = Date.now,
  ) {}

  /** True when `key` is due a write, which it then counts as done. */
  take(key: string): boolean {
    const now = this.now();
    const last = this.last.get(key);
    if (last !== undefined && now - last < this.intervalMs) return false;
    if (last === undefined && this.last.size >= MAX_ENTRIES) this.prune(now);
    this.last.set(key, now);
    return true;
  }

  forget(key: string): void {
    this.last.delete(key);
  }

  get size(): number {
    return this.last.size;
  }

  private prune(now: number): void {
    for (const [key, at] of this.last) {
      if (now - at >= this.intervalMs) this.last.delete(key);
    }
    // Everyone is recent: start over. The conditional UPDATE still holds the line.
    if (this.last.size >= MAX_ENTRIES) this.last.clear();
  }
}

const WORKSPACE_PATH = /^\/v1\/workspaces\/([^/?#]+)/i;

/**
 * The workspace a request counts for: an API key's own workspace; for a session, the `:id` of
 * /v1/workspaces/:id/…, else the session's active workspace. Run tokens never count.
 */
export function activityWorkspaceId(path: string, actor: Actor): string | null {
  if (actor.run) return null;
  if (actor.apiKey) return actor.apiKey.workspaceId;
  const fromPath = WORKSPACE_PATH.exec(path)?.[1];
  if (fromPath) return isUuid(fromPath) ? fromPath.toLowerCase() : null;
  return actor.activeWorkspaceId;
}

/**
 * `workspace_members.last_active_at`: when a person last made a request in a workspace, with an
 * app session or an API key (REST or MCP). Written at most once per 5 minutes per member: an
 * in-memory throttle per API instance, and an UPDATE that skips rows written less than 5
 * minutes ago by any instance.
 */
@Injectable()
export class MemberActivityService {
  private readonly logger = new Logger(MemberActivityService.name);
  private readonly throttle = new ActivityThrottle();

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** Notes that the person used the workspace. Does nothing when they aren't a member. Never throws. */
  async touch(workspaceId: string, userId: string): Promise<void> {
    if (!isUuid(workspaceId) || !isUuid(userId)) return;
    const key = `${workspaceId.toLowerCase()}:${userId.toLowerCase()}`;
    if (!this.throttle.take(key)) return;
    try {
      await this.dataSource.query(
        `UPDATE "workspace_members" SET "last_active_at" = now()
         WHERE "workspace_id" = $1 AND "user_id" = $2
           AND ("last_active_at" IS NULL OR "last_active_at" < now() - make_interval(secs => $3))`,
        [workspaceId, userId, ACTIVITY_INTERVAL_MS / 1000],
      );
    } catch (error) {
      this.throttle.forget(key);
      this.logger.warn(`Could not note activity in workspace ${workspaceId}: ${String(error)}`);
    }
  }

  /** The next request writes again, for someone who left and may come back. */
  forget(workspaceId: string, userId: string): void {
    this.throttle.forget(`${workspaceId.toLowerCase()}:${userId.toLowerCase()}`);
  }
}
