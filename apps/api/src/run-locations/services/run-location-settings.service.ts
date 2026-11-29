import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { invalid } from '../../common/lib/errors.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { PatchRunLocationSettingsDto } from '../dto/run-locations.dto.js';
import { checkOrderShape, type OrderPlace, type OtterfloStarts, parseWhere, type RunLocationSettings, settingsOf, whereOfPlace } from '../lib/places.js';
import { runnerKindSql } from '../lib/runner-rows.js';

interface SettingsRow {
  allow: RunLocationSettings['allow'] | null;
  keys_fallback: string | null;
  otterflo_starts: Partial<OtterfloStarts> | null;
  default_order: OrderPlace[] | null;
}

/**
 * The workspace's bounds on where runs go (contracts/run-locations.md, "What an admin can
 * restrict"): any member reads them, owners and admins change them. No row means the defaults.
 */
@Injectable()
export class RunLocationSettingsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
  ) {}

  /** The workspace's settings, with the defaults filled in. No access check: for the API's own use. */
  async of(workspaceId: string): Promise<RunLocationSettings> {
    const rows: SettingsRow[] = await this.dataSource.query(
      `SELECT "allow", "keys_fallback", "otterflo_starts", "default_order" FROM "workspace_run_locations" WHERE "workspace_id" = $1`,
      [workspaceId],
    );
    const row = rows[0];
    return settingsOf(row ? { allow: row.allow, keysFallback: row.keys_fallback, otterfloStarts: row.otterflo_starts, defaultOrder: row.default_order } : null);
  }

  async get(actor: Actor, workspaceId: string): Promise<RunLocationSettings> {
    await this.access.membership(actor, workspaceId);
    return this.of(workspaceId);
  }

  async patch(actor: Actor, workspaceId: string, body: PatchRunLocationSettingsDto): Promise<RunLocationSettings> {
    await this.access.requireAdmin(actor, workspaceId, 'change where runs may go');
    const current = await this.of(workspaceId);
    const next: RunLocationSettings = {
      allow: { ...current.allow, ...pickBooleans(body.allow) },
      keysFallback: body.keysFallback ?? current.keysFallback,
      otterfloStarts: body.otterfloStarts === undefined ? current.otterfloStarts : await this.checkStarts(workspaceId, body.otterfloStarts),
      defaultOrder: body.defaultOrder === undefined ? current.defaultOrder : await this.checkDefaultOrder(workspaceId, body.defaultOrder),
    };
    await this.dataSource.query(
      `INSERT INTO "workspace_run_locations" ("workspace_id", "allow", "keys_fallback", "otterflo_starts", "default_order", "updated_by", "updated_at")
       VALUES ($1, $2, $3, $4, $5, $6, now())
       ON CONFLICT ("workspace_id") DO UPDATE SET "allow" = EXCLUDED."allow", "keys_fallback" = EXCLUDED."keys_fallback",
         "otterflo_starts" = EXCLUDED."otterflo_starts", "default_order" = EXCLUDED."default_order", "updated_by" = EXCLUDED."updated_by", "updated_at" = now()`,
      [workspaceId, JSON.stringify(next.allow), next.keysFallback, JSON.stringify(next.otterfloStarts), JSON.stringify(next.defaultOrder), actor.userId],
    );
    return next;
  }

  /** `cloud`, or a team server of the workspace; `then` only for a team server. */
  private async checkStarts(workspaceId: string, starts: { where: string; then?: 'cloud' | null }): Promise<OtterfloStarts> {
    const parsed = parseWhere(starts.where);
    if (parsed?.kind === 'cloud') return { where: 'cloud', then: null };
    if (parsed?.kind !== 'runner' || !parsed.id || !(await this.teamServer(workspaceId, parsed.id))) {
      throw invalid("Runs Otterflo starts go to Otterflo cloud or one of the workspace's team servers (runner:<id>).");
    }
    return { where: whereOfPlace(parsed), then: starts.then === 'cloud' ? 'cloud' : null };
  }

  /** Otterflo cloud and team servers open to members: places every member may use. */
  private async checkDefaultOrder(workspaceId: string, order: OrderPlace[]): Promise<OrderPlace[]> {
    const shape = checkOrderShape(order);
    if ('problem' in shape) throw invalid(shape.problem);
    for (const place of shape.places) {
      if (place.kind === 'cloud') continue;
      const open = place.kind === 'runner' && place.id ? await this.teamServer(workspaceId, place.id) : null;
      if (!open?.members) throw invalid('The default order may hold Otterflo cloud and team servers open to members (runner:<id>).');
    }
    return shape.places.map((place) => ({ where: whereOfPlace(place) }));
  }

  private async teamServer(workspaceId: string, runnerId: string): Promise<{ members: boolean } | null> {
    const rows: Array<{ members: boolean }> = await this.dataSource.query(
      `SELECT n."members" FROM "runners" n WHERE n."id" = $1 AND n."workspace_id" = $2 AND n."revoked_at" IS NULL AND ${runnerKindSql('n')} = 'workspace'`,
      [runnerId, workspaceId],
    );
    return rows[0] ?? null;
  }
}

function pickBooleans(value: Partial<Record<'mac' | 'server' | 'machine', unknown>> | undefined): Partial<RunLocationSettings['allow']> {
  const out: Partial<RunLocationSettings['allow']> = {};
  for (const key of ['mac', 'server', 'machine'] as const) if (typeof value?.[key] === 'boolean') out[key] = value[key];
  return out;
}
