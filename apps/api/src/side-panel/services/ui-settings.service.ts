import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden } from '../../common/lib/errors.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { UiSettingsDto } from '../dto/ui-settings.dto.js';
import { applyPatch, groupMerges, hiddenApps, isEmptyPatch, menuChange, parseUiSettingsPatch, withDefaults } from '../lib/ui-settings.js';

export const SIGNED_IN_ONLY = 'Only a signed-in person has UI settings and favorites.';

interface SettingsRow {
  settings: unknown;
  hidden_apps: string[] | null;
  updated_at: Date | null;
}

/** The rows a raw query answers: TypeORM gives `[rows, count]` for some statements. */
const rowsOf = <T>(result: unknown): T[] => (Array.isArray(result) && Array.isArray(result[0]) ? (result[0] as T[]) : (result as T[]));

const toDto = (row: SettingsRow | undefined): UiSettingsDto => ({
  ...withDefaults(row?.settings),
  menu: { hidden: hiddenApps(row?.hidden_apps) },
  updatedAt: row?.updated_at ? new Date(row.updated_at).toISOString() : null,
});

/**
 * A person's UI settings in a workspace (contracts/side-panel.md, "UI settings"). Signed-in people
 * only. A PATCH is one statement on the row as it is then, so two devices changing different
 * fields both stick; the same field, the later one wins.
 */
@Injectable()
export class UiSettingsService {
  constructor(
    private readonly access: WorkspaceAccessService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  /** The workspace's id, for a signed-in member: `403` for an API key or a run token, `404` for anyone else. */
  async scope(actor: Actor, workspaceId: string): Promise<string> {
    if (actor.apiKey) throw forbidden(SIGNED_IN_ONLY);
    const { workspace } = await this.access.membership(actor, workspaceId);
    return workspace.id;
  }

  async get(actor: Actor, workspaceId: string): Promise<UiSettingsDto> {
    const id = await this.scope(actor, workspaceId);
    return toDto(await this.read(id, actor.userId));
  }

  async update(actor: Actor, workspaceId: string, body: unknown): Promise<UiSettingsDto> {
    const id = await this.scope(actor, workspaceId);
    const patch = parseUiSettingsPatch(body);
    if (isEmptyPatch(patch)) return toDto(await this.read(id, actor.userId));
    const merges = groupMerges(patch);
    const menu = menuChange(patch);
    // The first row is the patch over nothing; later ones lay each group's change over what the row holds then.
    const first = applyPatch({}, patch);
    const rows = rowsOf<SettingsRow>(
      await this.dataSource.query(
        `INSERT INTO "ui_settings" ("workspace_id", "user_id", "settings", "hidden_apps", "updated_at")
         VALUES ($1, $2, $3::jsonb, $9::text[], now())
         ON CONFLICT ("workspace_id", "user_id") DO UPDATE SET
           "settings" = jsonb_strip_nulls(jsonb_build_object(
             'sidePanel', (CASE WHEN $4::boolean THEN '{}'::jsonb ELSE COALESCE("ui_settings"."settings" -> 'sidePanel', '{}'::jsonb) END) || $5::jsonb,
             'layout', (CASE WHEN $6::boolean THEN '{}'::jsonb ELSE COALESCE("ui_settings"."settings" -> 'layout', '{}'::jsonb) END) || $7::jsonb
           )),
           "hidden_apps" = CASE WHEN $8::boolean THEN $9::text[] ELSE "ui_settings"."hidden_apps" END,
           "updated_at" = now()
         RETURNING "settings", "hidden_apps", "updated_at"`,
        [
          id,
          actor.userId,
          JSON.stringify(first),
          merges.sidePanel.reset,
          JSON.stringify(merges.sidePanel.merge),
          merges.layout.reset,
          JSON.stringify(merges.layout.merge),
          menu.named,
          menu.hidden,
        ],
      ),
    );
    return toDto(rows[0]);
  }

  private async read(workspaceId: string, userId: string): Promise<SettingsRow | undefined> {
    const rows: SettingsRow[] = await this.dataSource.query(
      `SELECT "settings", "hidden_apps", "updated_at" FROM "ui_settings" WHERE "workspace_id" = $1 AND "user_id" = $2`,
      [workspaceId, userId],
    );
    return rows[0];
  }
}
