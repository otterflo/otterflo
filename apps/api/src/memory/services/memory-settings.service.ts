import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { AgentFilesNotifier } from '../../agent-files/services/agent-files-notifier.service.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';

export type MemoryMode = 'auto' | 'ask';

/** `GET /v1/workspaces/:id/memory/settings` (contracts/memory.md, "Settings › Memory"). */
export interface MemorySettingsView {
  enabled: boolean;
  learn: boolean;
  workspaceMode: MemoryMode;
  teams: Array<{ teamId: string; name: string; mode: MemoryMode }>;
  me: { learnAboutMe: boolean };
  /** Whether a model can learn: without one, "Learning needs a model". */
  model: boolean;
}

/** What a PATCH may change. */
export interface MemorySettingsPatch {
  enabled?: boolean;
  learn?: boolean;
  workspaceMode?: MemoryMode;
  teams?: Array<{ teamId: string; mode: MemoryMode }>;
  me?: { learnAboutMe?: boolean };
}

/**
 * Memory's switches (contracts/memory.md, "What stops saving"): the server's MEMORY_ENABLED, the
 * workspace's Memory and Learn from chats and tasks, the mode of the workspace and of each
 * teamspace (its projects follow it), and each person's Learn about me. A missing row is the
 * default: on, Save it.
 */
@Injectable()
export class MemorySettingsService {
  private readonly serverOn: boolean;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly agentFiles: AgentFilesNotifier,
    @InjectEnv() env: Env,
  ) {
    this.serverOn = env.MEMORY_ENABLED;
  }

  /** MEMORY_ENABLED: memory on this server at all. */
  get serverEnabled(): boolean {
    return this.serverOn;
  }

  async workspace(workspaceId: string): Promise<{ enabled: boolean; learn: boolean; mode: MemoryMode }> {
    if (!this.serverOn) return { enabled: false, learn: false, mode: 'auto' };
    const rows: Array<{ enabled: boolean; learn: boolean; mode: MemoryMode }> = await this.db.query(`SELECT "enabled", "learn", "mode" FROM "memory_settings" WHERE "workspace_id" = $1`, [workspaceId]);
    return rows[0] ?? { enabled: true, learn: true, mode: 'auto' };
  }

  /** Memory on for the workspace (and the server): loading, the tools, screens and saves. */
  async enabled(workspaceId: string): Promise<boolean> {
    return (await this.workspace(workspaceId)).enabled;
  }

  /** The mode of a shared scope: the workspace's, or the teamspace's (a project follows its teamspace). */
  async modeFor(workspaceId: string, scope: { scope: 'workspace' | 'team' | 'project'; teamId: string | null }): Promise<MemoryMode> {
    if (scope.scope === 'workspace') return (await this.workspace(workspaceId)).mode;
    if (!scope.teamId) return 'auto';
    const rows: Array<{ mode: MemoryMode }> = await this.db.query(`SELECT "mode" FROM "team_memory_settings" WHERE "team_id" = $1`, [scope.teamId]);
    return rows[0]?.mode ?? 'auto';
  }

  /** A person's Learn about me: off, nothing personal is saved for them but by their own hand. */
  async learnAboutMe(workspaceId: string, userId: string): Promise<boolean> {
    const rows: Array<{ learn_about_me: boolean }> = await this.db.query(`SELECT "learn_about_me" FROM "member_memory_settings" WHERE "workspace_id" = $1 AND "user_id" = $2`, [workspaceId, userId]);
    return rows[0]?.learn_about_me ?? true;
  }

  /** Whether any scope of the workspace asks first (suggestions are listed only then). */
  async anyAsk(workspaceId: string): Promise<boolean> {
    const rows: unknown[] = await this.db.query(
      `SELECT 1 WHERE EXISTS (SELECT 1 FROM "memory_settings" WHERE "workspace_id" = $1 AND "mode" = 'ask')
          OR EXISTS (SELECT 1 FROM "team_memory_settings" WHERE "workspace_id" = $1 AND "mode" = 'ask')`,
      [workspaceId],
    );
    return rows.length > 0;
  }

  async view(workspaceId: string, userId: string, model: boolean): Promise<MemorySettingsView> {
    const [workspace, teams, learnAboutMe] = await Promise.all([
      this.workspace(workspaceId),
      this.db.query(
        `SELECT t."id", t."name", COALESCE(s."mode", 'auto') AS "mode" FROM "teams" t LEFT JOIN "team_memory_settings" s ON s."team_id" = t."id"
         WHERE t."workspace_id" = $1 ORDER BY t."is_general" DESC, lower(t."name"), t."id"`,
        [workspaceId],
      ) as Promise<Array<{ id: string; name: string; mode: MemoryMode }>>,
      this.learnAboutMe(workspaceId, userId),
    ]);
    return {
      enabled: workspace.enabled,
      learn: workspace.learn,
      workspaceMode: workspace.mode,
      teams: teams.map((team) => ({ teamId: team.id, name: team.name, mode: team.mode })),
      me: { learnAboutMe },
      model,
    };
  }

  /** Applies a PATCH; the caller has checked who may change what. */
  async apply(workspaceId: string, userId: string, patch: MemorySettingsPatch): Promise<void> {
    if (patch.enabled !== undefined || patch.learn !== undefined || patch.workspaceMode !== undefined) {
      // Only what was sent changes, on the settings as they are at that moment: a value read before could undo somebody else's save.
      const turned = await this.db.transaction(async (tx) => {
        await tx.query(`INSERT INTO "memory_settings" ("workspace_id") VALUES ($1) ON CONFLICT DO NOTHING`, [workspaceId]);
        const [held]: Array<{ enabled: boolean }> = await tx.query(`SELECT "enabled" FROM "memory_settings" WHERE "workspace_id" = $1 FOR UPDATE`, [workspaceId]);
        await tx.query(
          `UPDATE "memory_settings" SET "enabled" = COALESCE($2, "enabled"), "learn" = COALESCE($3, "learn"), "mode" = COALESCE($4, "mode"), "updated_at" = now() WHERE "workspace_id" = $1`,
          [workspaceId, patch.enabled ?? null, patch.learn ?? null, patch.workspaceMode ?? null],
        );
        return (patch.enabled ?? held!.enabled) !== held!.enabled;
      });
      // Memory on or off changes what every AGENTS.md carries.
      if (turned) await this.agentFiles.touch(workspaceId, 'everyone', 'memory').catch(() => undefined);
    }
    for (const team of patch.teams ?? []) {
      await this.db.query(
        `INSERT INTO "team_memory_settings" ("team_id", "workspace_id", "mode", "updated_at")
         SELECT "id", "workspace_id", $3, now() FROM "teams" WHERE "id" = $1 AND "workspace_id" = $2
         ON CONFLICT ("team_id") DO UPDATE SET "mode" = EXCLUDED."mode", "updated_at" = now()`,
        [team.teamId, workspaceId, team.mode],
      );
    }
    if (patch.me?.learnAboutMe !== undefined) {
      await this.db.query(
        `INSERT INTO "member_memory_settings" ("workspace_id", "user_id", "learn_about_me", "updated_at") VALUES ($1, $2, $3, now())
         ON CONFLICT ("workspace_id", "user_id") DO UPDATE SET "learn_about_me" = EXCLUDED."learn_about_me", "updated_at" = now()`,
        [workspaceId, userId, patch.me.learnAboutMe],
      );
    }
  }
}
