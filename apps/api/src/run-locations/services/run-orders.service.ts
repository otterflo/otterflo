import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { forbidden, invalid } from '../../common/lib/errors.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { PlaceDto, PutRunOrderDto, RunOrderDto } from '../dto/run-locations.dto.js';
import {
  checkOrderShape,
  CLOUD_PLACE,
  defaultRunOrder,
  kindAllowed,
  kindOffMessage,
  MOVE_AFTER_SECONDS,
  type OrderPlace,
  type RunLocationSettings,
  type RunOrderValue,
  sameWhere,
  WHEN_AWAY,
  WHEN_IT_COSTS,
  type WhenAway,
  type WhenItCosts,
  whereOfPlace,
  withPlaceAdded,
} from '../lib/places.js';
import { runnerKindSql } from '../lib/runner-rows.js';
import { type PlaceAsker, PlacesService } from './places.service.js';
import { RunLocationSettingsService } from './run-location-settings.service.js';

/** What the person hears when a key asks for their order. */
export const ORDER_IS_THE_PERSONS = 'Your run order is yours: change it in Otterflo, signed in, not with an API key or from an agent.';

interface OrderRow {
  places: OrderPlace[];
  when_it_costs: string;
  when_away: string;
  move_after_seconds: number;
  known: string[] | null;
  helpers_on_my_plan: boolean | null;
}

/**
 * A person's run order (contracts/run-locations.md, "A person's run order"): one per person and
 * workspace, read and set by the person, signed in. Without one: the workspace's `defaultOrder`.
 */
@Injectable()
export class RunOrdersService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly places: PlacesService,
    private readonly settings: RunLocationSettingsService,
  ) {}

  /** A person asking for themselves: signed in (a browser or the desktop app), a member. */
  async askerFor(actor: Actor, workspaceId: string): Promise<PlaceAsker> {
    if (actor.apiKey || actor.run) throw forbidden(ORDER_IS_THE_PERSONS);
    const { workspace, role } = await this.access.membership(actor, workspaceId);
    return { workspaceId: workspace.id, workspaceName: workspace.name, userId: actor.userId, role, personal: true };
  }

  /**
   * The order as stored, or the default one, with the person's own places set up since added
   * ("Adding a place adds it to the order": their Macs, then servers, before Otterflo cloud). No
   * access check: for the API's own use.
   */
  async valueFor(workspaceId: string, userId: string, settings?: RunLocationSettings): Promise<RunOrderValue> {
    const [rows, own] = await Promise.all([
      this.dataSource.query(`SELECT "places", "when_it_costs", "when_away", "move_after_seconds", "known", "helpers_on_my_plan" FROM "run_orders" WHERE "workspace_id" = $1 AND "user_id" = $2`, [
        workspaceId,
        userId,
      ]) as Promise<OrderRow[]>,
      this.ownPlaces(workspaceId, userId),
    ]);
    const row = rows[0];
    if (!row) {
      const base = defaultRunOrder((settings ?? (await this.settings.of(workspaceId))).defaultOrder);
      return { ...base, order: own.reduce<OrderPlace[]>((order, where) => withPlaceAdded(order, where), base.order) };
    }
    const value: RunOrderValue = {
      order: Array.isArray(row.places) && row.places.length ? row.places : [CLOUD_PLACE],
      whenItCosts: (WHEN_IT_COSTS as readonly string[]).includes(row.when_it_costs) ? (row.when_it_costs as WhenItCosts) : 'wait',
      whenAway: (WHEN_AWAY as readonly string[]).includes(row.when_away) ? (row.when_away as WhenAway) : 'move',
      moveAfterSeconds: row.move_after_seconds,
      helpersOnMyPlan: row.helpers_on_my_plan === true,
    };
    const known = new Set(row.known ?? []);
    const fresh = own.filter((where) => !known.has(where));
    if (!fresh.length) return value;
    const next = { ...value, order: fresh.reduce<OrderPlace[]>((order, where) => withPlaceAdded(order, where), value.order) };
    await this.save(workspaceId, userId, next, [...known, ...fresh]);
    return next;
  }

  /** The person's own Macs and servers in the workspace, oldest first, as `where`s, then their cloud machine. */
  private async ownPlaces(workspaceId: string, userId: string): Promise<string[]> {
    const [rows, machines]: [Array<{ id: string; kind: string }>, unknown[]] = await Promise.all([
      this.dataSource.query(
        `SELECT n."id", ${runnerKindSql('n')} AS "kind" FROM "runners" n WHERE n."workspace_id" = $1 AND n."personal_user_id" = $2 AND n."revoked_at" IS NULL ORDER BY n."created_at"`,
        [workspaceId, userId],
      ),
      this.dataSource.query(`SELECT 1 FROM "machines" WHERE "workspace_id" = $1 AND "user_id" = $2 AND "state" <> 'gone' LIMIT 1`, [workspaceId, userId]),
    ]);
    const own = rows.filter((row) => row.kind === 'mac' || row.kind === 'server').map((row) => `${row.kind}:${row.id}`);
    return machines.length ? [...own, 'machine'] : own;
  }

  /** `GET …/run-order/mine`: each place filled in; places that stopped existing are left out, and turned-off kinds too. */
  async mine(actor: Actor, workspaceId: string): Promise<RunOrderDto> {
    const asker = await this.askerFor(actor, workspaceId);
    const settings = await this.settings.of(asker.workspaceId);
    const value = await this.valueFor(asker.workspaceId, asker.userId, settings);
    const { places } = await this.places.fill(asker, settings, value.order, null);
    const shown = places.filter((place) => place.state !== 'off');
    return { ...value, order: shown.length ? shown : (await this.places.fill(asker, settings, [CLOUD_PLACE], null)).places };
  }

  /** `PUT …/run-order/mine`: places the caller may use, no repeats, none of a kind the workspace turned off. */
  async put(actor: Actor, workspaceId: string, body: PutRunOrderDto): Promise<RunOrderDto> {
    const asker = await this.askerFor(actor, workspaceId);
    const settings = await this.settings.of(asker.workspaceId);
    const shape = checkOrderShape(body.order);
    if ('problem' in shape) throw invalid(shape.problem);
    const order = shape.places.map((place) => ({ where: whereOfPlace(place) }));
    for (const place of shape.places) {
      if (!kindAllowed(settings.allow, place.kind)) throw invalid(kindOffMessage(asker.workspaceName, place.kind));
    }
    const { places } = await this.places.fill(asker, settings, order, null);
    const missing = order.find((entry) => !places.some((place) => sameWhere(place.where, entry.where)));
    if (missing) {
      throw invalid(`You can add your own Macs and servers, your cloud machine, Otterflo cloud and the team servers ${asker.workspaceName} opened to members.`, {
        where: missing.where,
      });
    }
    const current = await this.valueFor(asker.workspaceId, asker.userId, settings);
    const next: RunOrderValue = {
      order,
      whenItCosts: body.whenItCosts ?? current.whenItCosts,
      whenAway: body.whenAway ?? current.whenAway,
      moveAfterSeconds: body.moveAfterSeconds ?? current.moveAfterSeconds ?? MOVE_AFTER_SECONDS.default,
      helpersOnMyPlan: body.helpersOnMyPlan ?? current.helpersOnMyPlan,
    };
    // Every own place there is now counts as seen: one the person left out stays out.
    await this.save(asker.workspaceId, asker.userId, next, await this.ownPlaces(asker.workspaceId, asker.userId));
    return { ...next, order: places as PlaceDto[] };
  }

  private async save(workspaceId: string, userId: string, value: RunOrderValue, known: string[]): Promise<void> {
    await this.dataSource.query(
      `INSERT INTO "run_orders" ("workspace_id", "user_id", "places", "when_it_costs", "when_away", "move_after_seconds", "known", "helpers_on_my_plan", "updated_at") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
       ON CONFLICT ("workspace_id", "user_id") DO UPDATE SET "places" = EXCLUDED."places", "when_it_costs" = EXCLUDED."when_it_costs",
         "when_away" = EXCLUDED."when_away", "move_after_seconds" = EXCLUDED."move_after_seconds", "helpers_on_my_plan" = EXCLUDED."helpers_on_my_plan",
         "known" = (SELECT COALESCE(jsonb_agg(DISTINCT value), '[]'::jsonb) FROM jsonb_array_elements_text("run_orders"."known" || EXCLUDED."known")), "updated_at" = now()`,
      [workspaceId, userId, JSON.stringify(value.order), value.whenItCosts, value.whenAway, value.moveAfterSeconds, JSON.stringify(known), value.helpersOnMyPlan],
    );
  }
}
