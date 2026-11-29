import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type CloudEvent, CloudEventsService } from '../../cloud/services/cloud-events.service.js';
import { isUuid } from '../../common/lib/ids.js';
import { Routine } from '../entities/routine.entity.js';
import { checkItem, hearsType, interactionItem, interactionOf, keptItem, madeIds, needsRead, notUsable, sentByItself, specOf } from '../lib/plugin-triggers.js';
import { DEBOUNCE_MS, type FiringPlugin, type FiringPluginEvent, LIMITS, type PendingPluginEvent, type PluginTrigger } from '../lib/routine-types.js';
import { RoutineFiringService } from './routine-firing.service.js';
import { RoutineFoldersService } from './routine-folders.service.js';
import { RoutinePluginsService, type TriggerAccount } from './routine-plugins.service.js';

/** How far back the loop guard looks for routine runs' writes on an account. */
const LOOP_GUARD_MINUTES = 15;
/** Windows closed per tick. */
const CLOSE_BATCH = 20;

interface WindowRow {
  routine_id: string;
  opened_at: Date;
  events: PendingPluginEvent[];
  total: number;
}

/**
 * Plugin triggers' events (contracts/routines.md, "Plugin"): `provider.event` from Otterflo
 * Cloud's events reader goes into the window of each active routine whose plugin trigger names its
 * account and hears its type (a paused routine drops it). When the window closes (the scheduler's
 * tick), each event is checked: the loop guard, the account still usable, and the conditions on its
 * content, read through the connect service as the routine's owner only when they need it. Events
 * that match make one firing; events that don't are never listed.
 */
@Injectable()
export class RoutinePluginEventsService implements OnModuleInit {
  private readonly logger = new Logger(RoutinePluginEventsService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly events: CloudEventsService,
    private readonly plugins: RoutinePluginsService,
    private readonly folders: RoutineFoldersService,
    private readonly firing: RoutineFiringService,
  ) {}

  onModuleInit(): void {
    this.events.on('provider.event', async (event) => {
      await this.received(event);
    });
  }

  /** A `provider.event`: into the window of each active routine that hears it. Returns their ids. */
  async received(event: CloudEvent, now: Date = new Date()): Promise<string[]> {
    const data = event.data as { accountId?: unknown; type?: unknown; resource?: unknown; occurredAt?: unknown; interaction?: unknown };
    const accountId = typeof data.accountId === 'string' && isUuid(data.accountId) ? data.accountId.toLowerCase() : null;
    const type = typeof data.type === 'string' ? data.type : null;
    const resource = data.resource && typeof data.resource === 'object' ? (data.resource as { kind?: unknown; id?: unknown }) : null;
    if (!accountId || !type || !event.workspaceId || !isUuid(event.workspaceId)) return [];
    if (typeof resource?.kind !== 'string' || (typeof resource.id !== 'string' && typeof resource.id !== 'number')) return [];
    const accounts: Array<{ status: string }> = await this.db.query(
      `SELECT "status" FROM "plugin_accounts" WHERE "id" = $1 AND "workspace_id" = $2 AND "via" = 'cloud'`,
      [accountId, event.workspaceId],
    );
    if (!accounts[0] || accounts[0].status === 'disconnected') return [];
    // Paused routines drop it: only active ones listen.
    const routines: Array<{ id: string; triggers: PluginTrigger[] }> = await this.db.query(
      `SELECT "id", "triggers" FROM "routines" WHERE "workspace_id" = $1 AND "state" = 'active' AND "triggers" @> $2::jsonb`,
      [event.workspaceId, JSON.stringify([{ kind: 'plugin', accountId }])],
    );
    const pending: PendingPluginEvent = {
      key: String(event.id).slice(0, 200),
      triggerId: '',
      accountId,
      type,
      resource: { kind: resource.kind.slice(0, 100), id: String(resource.id).slice(0, 500) },
      occurredAt: typeof data.occurredAt === 'string' ? data.occurredAt : event.at,
      receivedAt: now.toISOString(),
      // Only Discord's interactions carry anything more; everything else stays thin.
      ...(type === 'chat.interaction.created' && data.interaction ? { interaction: interactionOf(data.interaction) } : {}),
    };
    const added: string[] = [];
    for (const routine of routines) {
      const trigger = routine.triggers.find((one): one is PluginTrigger => one.kind === 'plugin' && one.accountId === accountId && hearsType(one, type));
      if (!trigger) continue;
      await this.addToWindow(routine.id, { ...pending, triggerId: trigger.id }, now);
      added.push(routine.id);
    }
    return added;
  }

  /** Opens the routine's window (closing in a minute), or adds the event to the one open, once by its id. */
  private async addToWindow(routineId: string, event: PendingPluginEvent, now: Date): Promise<void> {
    await this.db.query(
      `INSERT INTO "routine_plugin_pending" ("routine_id", "opened_at", "fire_at", "events", "total")
       VALUES ($1, $2, $3, jsonb_build_array($4::jsonb), 1)
       ON CONFLICT ("routine_id") DO UPDATE SET
         "events" = CASE
           WHEN "routine_plugin_pending"."events" @> jsonb_build_array(jsonb_build_object('key', $5::text)) THEN "routine_plugin_pending"."events"
           WHEN jsonb_array_length("routine_plugin_pending"."events") >= $6 THEN "routine_plugin_pending"."events"
           ELSE "routine_plugin_pending"."events" || jsonb_build_array($4::jsonb) END,
         "total" = "routine_plugin_pending"."total" +
           CASE WHEN "routine_plugin_pending"."events" @> jsonb_build_array(jsonb_build_object('key', $5::text)) THEN 0 ELSE 1 END`,
      [routineId, now, new Date(now.getTime() + DEBOUNCE_MS), JSON.stringify(event), event.key, LIMITS.changesListed],
    );
  }

  /**
   * Closes the windows that are due (the scheduler's tick): each event is checked, and those that
   * match make one firing. Returns the firings recorded, for the scheduler to start.
   */
  async closeWindows(now: Date): Promise<string[]> {
    const closed: WindowRow[] = await this.db
      .query(
        `DELETE FROM "routine_plugin_pending" WHERE "routine_id" IN (
           SELECT "routine_id" FROM "routine_plugin_pending" WHERE "fire_at" <= $1 ORDER BY "fire_at" LIMIT $2 FOR UPDATE SKIP LOCKED)
         RETURNING "routine_id", "opened_at", "events", "total"`,
        [now, CLOSE_BATCH],
      )
      .then((result: unknown[]) => (Array.isArray(result[0]) ? (result[0] as WindowRow[]) : (result as WindowRow[])));
    const firings: string[] = [];
    for (const window of closed) {
      try {
        const id = await this.closeWindow(window);
        if (id) firings.push(id);
      } catch (error) {
        this.logger.warn(`Plugin events of routine ${window.routine_id} could not be checked: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return firings;
  }

  /** One window: the events that match, as one firing; a firing that failed to start when none could be checked; else nothing. */
  private async closeWindow(window: WindowRow): Promise<string | null> {
    const routine = await this.db.manager.findOneBy(Routine, { id: window.routine_id });
    // Gone, or paused meanwhile: its events are dropped.
    if (!routine || routine.state !== 'active') return null;
    const folder = await this.folders.folder(routine.workspaceId, routine.teamId, routine.projectId);
    if (!folder) return null;
    const accounts = await this.plugins.accountsByIds(routine.workspaceId, window.events.map((event) => event.accountId));
    const facts = await this.plugins.routineFacts(routine.workspaceId, routine.ownerId, folder, routine.action.kind);
    const matched: FiringPluginEvent[] = [];
    let problem: FiringPlugin['problem'] = null;
    let problemMessage: string | null = null;
    let problemEvent: FiringPluginEvent | null = null;
    const made = new Map<string, Promise<{ running: boolean; ids: Set<string> }>>();
    for (const pending of window.events) {
      const trigger = routine.triggers.find((one): one is PluginTrigger => one.kind === 'plugin' && one.id === pending.triggerId && one.accountId === pending.accountId && hearsType(one, pending.type));
      const account = accounts.get(pending.accountId);
      if (!trigger || !account || account.status === 'disconnected') continue;
      const base: FiringPluginEvent = {
        key: pending.key,
        triggerId: trigger.id,
        event: trigger.event,
        account: { id: account.id, handle: account.handle, provider: account.provider },
        resource: pending.resource,
        at: pending.occurredAt,
        item: null,
        matched: null,
      };
      if (!made.has(account.id)) made.set(account.id, this.madeByRoutines(routine.workspaceId, account));
      const guard = await made.get(account.id)!;
      if (guard.running || guard.ids.has(pending.resource.id)) continue;
      const why = notUsable(account.rule, facts);
      if (why) {
        problem ??= { code: 'not_usable', account: account.handle };
        problemMessage ??= why.message;
        problemEvent ??= base;
        continue;
      }
      // An interaction carries what conditions check: nothing to read.
      if (pending.interaction) {
        const check = checkItem(trigger, interactionItem(pending.interaction));
        if (check.ok) matched.push({ ...base, interaction: pending.interaction, ...(trigger.conditions.length ? { matched: check.matched } : {}) });
        continue;
      }
      if (!needsRead(trigger)) {
        matched.push(base);
        continue;
      }
      const read = await this.plugins.readItem(routine, account, { key: pending.key, event: trigger.event, resource: pending.resource });
      if (!read.ok) {
        problem ??= { code: read.problem, account: account.handle };
        problemMessage ??= read.message;
        problemEvent ??= base;
        continue;
      }
      // An email its own mailbox sent never starts it (the loop guard's second half).
      if (specOf(trigger.event)!.family === 'email' && sentByItself(read.item, account.handle)) continue;
      const check = checkItem(trigger, read.item);
      if (!check.ok) continue;
      matched.push({ ...base, item: keptItem(read.item), matched: check.matched });
    }
    const name = { id: routine.id, workspaceId: routine.workspaceId, name: routine.name };
    const receivedAt = window.opened_at instanceof Date ? window.opened_at : new Date(window.opened_at);
    if (matched.length) {
      // `total` counts the events that matched; past the 50 listed, the window's own count stands in.
      const total = window.total > window.events.length ? matched.length + (window.total - window.events.length) : matched.length;
      return this.firing.record({ routine: name, kind: 'plugin', triggerId: matched[0]!.triggerId, receivedAt, plugin: { events: matched, total, problem: null } });
    }
    if (problem && problemEvent) {
      return this.firing.record({
        routine: name,
        kind: 'plugin',
        triggerId: problemEvent.triggerId,
        receivedAt,
        plugin: { events: [problemEvent], total: 1, problem },
        failed: problemMessage ?? 'This event could not be checked.',
      });
    }
    return null;
  }

  /**
   * The loop guard: what routines' runs sent with this account. Their write calls on it in the last
   * 15 minutes are read back (free) for the ids of what they made; while one is still running,
   * every event on the account is held to be theirs (it fails closed).
   */
  private async madeByRoutines(workspaceId: string, account: TriggerAccount): Promise<{ running: boolean; ids: Set<string> }> {
    const calls: Array<{ outcome: string; request_ids: string[] }> = await this.db.query(
      `SELECT "outcome", "request_ids" FROM "plugin_calls"
       WHERE "account_id" = $1 AND "routine_id" IS NOT NULL AND "run_id" IS NOT NULL AND "writes"
         AND "created_at" > now() - make_interval(mins => $2) AND "outcome" IN ('running', 'ran', 'allowed')
       ORDER BY "created_at" DESC LIMIT 50`,
      [account.id, LOOP_GUARD_MINUTES],
    );
    const ids = new Set<string>();
    if (calls.some((call) => call.outcome === 'running')) return { running: true, ids };
    for (const call of calls) {
      for (const callId of call.request_ids ?? []) {
        try {
          const result = await this.plugins.connect.client.result(workspaceId, callId, {});
          if (result.status === 'done') for (const id of madeIds(result.output.data)) ids.add(id);
        } catch {
          // A result no longer kept (24 hours) or the cloud out of reach: nothing to compare.
        }
      }
    }
    return { running: false, ids };
  }
}
