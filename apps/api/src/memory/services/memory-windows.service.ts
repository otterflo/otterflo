import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { type MemoryActivity, memoryActivity } from '../lib/memory-activity.js';
import { MemorySettingsService } from './memory-settings.service.js';

/** A window's key: `chat:<id>` or `task:<id>`. */
export const windowKey = (window: { chatId?: string | null; taskId?: string | null }) => (window.chatId ? `chat:${window.chatId}` : `task:${window.taskId}`);

/**
 * Extraction's windows (contracts/memory.md, "Extraction", "When"): a chat's or a task's, opened
 * by activity there and moved on by more, firing MEMORY_QUIET_MINUTES after the last of it and at
 * most MEMORY_MAX_WAIT_MINUTES after it opened. Opened by a person's message, a comment, and a
 * chat or task run ending; never while the workspace's memory or its learning is off.
 */
@Injectable()
export class MemoryWindowsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MemoryWindowsService.name);
  private readonly quietMs: number;
  private readonly maxWaitMs: number;
  private stops: Array<() => void> = [];

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly settings: MemorySettingsService,
    private readonly runs: RunsService,
    @InjectEnv() env: Env,
  ) {
    this.quietMs = env.MEMORY_QUIET_MINUTES * 60_000;
    this.maxWaitMs = env.MEMORY_MAX_WAIT_MINUTES * 60_000;
  }

  onModuleInit(): void {
    if (!this.settings.serverEnabled) return;
    this.stops.push(memoryActivity.listen((activity) => this.heard(activity)));
    // At least once, so opening is idempotent: it only moves the window on.
    this.stops.push(
      this.runs.onRunEnded(async (event) => {
        if (event.kind === 'chat' && event.chatId) await this.open(event.workspaceId, { chatId: event.chatId });
        else if (event.kind === 'task' && event.taskId) await this.open(event.workspaceId, { taskId: event.taskId });
      }),
    );
  }

  onModuleDestroy(): void {
    for (const stop of this.stops) stop();
    this.stops = [];
  }

  private async heard(activity: MemoryActivity): Promise<void> {
    try {
      if (activity.kind === 'message') await this.open(activity.workspaceId, { chatId: activity.chatId }, activity.at);
      else await this.open(activity.workspaceId, { taskId: activity.taskId }, activity.at);
    } catch (error) {
      this.logger.warn(`A memory window wasn't opened: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * Opens a window, or moves one on: it fires after the quiet time, but never later than the max
   * wait after it opened. Activity during a claimed window resets its attempts, so the window
   * stays for the activity after it is read.
   */
  async open(workspaceId: string, window: { chatId?: string; taskId?: string }, at: Date = new Date()): Promise<boolean> {
    if (!isUuid(workspaceId) || (window.chatId && !isUuid(window.chatId)) || (!window.chatId && !window.taskId)) return false;
    const settings = await this.settings.workspace(workspaceId);
    if (!settings.enabled || !settings.learn) return false;
    await this.db.query(
      `INSERT INTO "memory_pending" ("workspace_id", "key", "chat_id", "task_id", "opened_at", "fire_at", "attempts", "retry_tomorrow")
       VALUES ($1, $2, $3, $4, $5, $5::timestamptz + make_interval(secs => $6), 0, false)
       ON CONFLICT ("workspace_id", "key") DO UPDATE SET
         "fire_at" = LEAST("memory_pending"."opened_at" + make_interval(secs => $7), EXCLUDED."fire_at"),
         "attempts" = 0, "retry_tomorrow" = false`,
      [workspaceId, windowKey(window), window.chatId ?? null, window.chatId ? null : window.taskId, at, this.quietMs / 1000, this.maxWaitMs / 1000],
    );
    return true;
  }
}
