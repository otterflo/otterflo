import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { requireSignedIn, switchedOn } from '../../auth/lib/looser.js';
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

  /** The workspace's settings, with the defaults filled in; with `hold`, nobody else changes them until `tx` ends. No access check: for the API's own use. */
  async of(workspaceId: string, tx: EntityManager = this.dataSource.manager, hold = false): Promise<RunLocationSettings> {
    const rows: SettingsRow[] = await tx.query(
      `SELECT "allow", "keys_fallback", "otterflo_starts", "default_order" FROM "workspace_run_locations" WHERE "workspace_id" = $1${hold ? ' FOR UPDATE' : ''}`,
      [workspaceId],
    );
    const row = rows[0];
    return settingsOf(row ? { allow: row.allow, keysFallback: row.keys_fallback, otterfloStarts: row.otterflo_starts, defaultOrder: row.default_order } : null);
  }

  async get(actor: Actor, workspaceId: string): Promise<RunLocationSettings> {
    await this.access.membership(actor, workspaceId);
    return this.of(workspaceId);
  }

  /**
   * Changes what `body` names and leaves the rest. An API key closes a kind of place, never opens
   * one. The runs Otterflo starts are everyone's, so a key sends them only to a team server that is
   * open to members.
   */
  async patch(actor: Actor, workspaceId: string, body: PatchRunLocationSettingsDto): Promise<RunLocationSettings> {
    await this.access.requireAdmin(actor, workspaceId, 'change where runs may go');
    const { otterfloStarts, closed } = body.otterfloStarts ? await this.checkStarts(workspaceId, body.otterfloStarts) : { otterfloStarts: null, closed: false };
    const defaultOrder = body.defaultOrder ? await this.checkDefaultOrder(workspaceId, body.defaultOrder) : null;
    return this.dataSource.transaction(async (tx) => {
      await tx.query(`INSERT INTO "workspace_run_locations" ("workspace_id") VALUES ($1) ON CONFLICT DO NOTHING`, [workspaceId]);
      const current = await this.of(workspaceId, tx, true);
      const allow = { ...current.allow, ...pickBooleans(body.allow) };
      const toClosed = closed && otterfloStarts?.where !== current.otterfloStarts.where;
      if (toClosed || PLACES.some((place) => switchedOn(current.allow[place], allow[place]))) requireSignedIn(actor);
      await tx.query(
        `UPDATE "workspace_run_locations" SET "allow" = $2, "keys_fallback" = COALESCE($3, "keys_fallback"), "otterflo_starts" = COALESCE($4, "otterflo_starts"),
           "default_order" = COALESCE($5, "default_order"), "updated_by" = $6, "updated_at" = now()
         WHERE "workspace_id" = $1`,
        [workspaceId, JSON.stringify(allow), body.keysFallback ?? null, otterfloStarts && JSON.stringify(otterfloStarts), defaultOrder && JSON.stringify(defaultOrder), actor.userId],
      );
      return this.of(workspaceId, tx);
    });
  }

  /** `cloud`, or a team server of the workspace; `then` only for a team server. `closed`: members can't send runs to it themselves. */
  private async checkStarts(workspaceId: string, starts: { where: string; then?: 'cloud' | null }): Promise<{ otterfloStarts: OtterfloStarts; closed: boolean }> {
    const parsed = parseWhere(starts.where);
    if (parsed?.kind === 'cloud') return { otterfloStarts: { where: 'cloud', then: null }, closed: false };
    const server = parsed?.kind === 'runner' && parsed.id ? await this.teamServer(workspaceId, parsed.id) : null;
    if (!parsed || !server) throw invalid("Runs Otterflo starts go to Otterflo cloud or one of the workspace's team servers (runner:<id>).");
    return { otterfloStarts: { where: whereOfPlace(parsed), then: starts.then === 'cloud' ? 'cloud' : null }, closed: !server.members };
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

const PLACES = ['mac', 'server', 'machine'] as const;

function pickBooleans(value: Partial<Record<(typeof PLACES)[number], unknown>> | undefined): Partial<RunLocationSettings['allow']> {
  const out: Partial<RunLocationSettings['allow']> = {};
  for (const key of PLACES) if (typeof value?.[key] === 'boolean') out[key] = value[key];
  return out;
}
