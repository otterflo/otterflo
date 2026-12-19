import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { CloudError } from '../../cloud/lib/cloud-wire.js';
import { forbidden, invalid } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { defaultAbilityRule, groupOf, groupOrder } from '../../plugins/lib/abilities.js';
import { accountReaches, type AccountRow, PluginAccountsService, providerName } from '../../plugins/services/plugin-accounts.service.js';
import { BLOCK_MESSAGES, ConnectService } from '../../plugins/services/connect.service.js';
import { RedisService } from '../../redis/services/redis.service.js';
import type { PluginPreviewDto, PluginPreviewInputDto, PluginTriggerAccountsDto, PluginTriggerAccountsQueryDto } from '../dto/routines.dto.js';
import {
  checkItem,
  eventsFor,
  itemOf,
  itemsOf,
  normalizeConditions,
  ConditionError,
  notUsable,
  reachingEntry,
  readCallFor,
  type RuleAccount,
  type RuleRoutine,
  searchFor,
  specOf,
} from '../lib/plugin-triggers.js';
import type { Action, PluginEvent, PluginItem, PluginProblemCode, PluginTrigger, Trigger } from '../lib/routine-types.js';
import { type FolderRef, RoutineFoldersService } from './routine-folders.service.js';

/** How far back the preview looks, and how long its count is kept. */
const PREVIEW_DAYS = 7;
const PREVIEW_CACHE_SECONDS = 300;
const PREVIEW_ITEMS = 20;
const READ_WAIT_SECONDS = 25;

/** An account of a plugin trigger, with what the rule needs. */
export type TriggerAccount = AccountRow & { rule: RuleAccount };

/** Reading an item for a routine's conditions: what it holds, or why it couldn't be read. */
export type ItemRead =
  | { ok: true; item: PluginItem & { hasFile: boolean; isReply: boolean } }
  | { ok: false; problem: PluginProblemCode; message: string };

/**
 * Plugin triggers (contracts/routines.md, "Plugin"): which accounts a routine's runs could use
 * (checked when it is saved, and at each event), W152's picker, W153's preview, and reading an
 * item through the connect service as the routine's owner to check its conditions.
 */
@Injectable()
export class RoutinePluginsService {
  private readonly logger = new Logger(RoutinePluginsService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly moduleRef: ModuleRef,
    private readonly folders: RoutineFoldersService,
    private readonly redis: RedisService,
  ) {}

  /**
   * App accounts and the connect service, from PluginsModule. Taken from the module ref when first
   * needed: importing PluginsModule would close a loop of modules (it reaches routines through the
   * MCP server and GitHub).
   */
  get accounts(): PluginAccountsService {
    return this.moduleRef.get(PluginAccountsService, { strict: false });
  }

  get connect(): ConnectService {
    return this.moduleRef.get(ConnectService, { strict: false });
  }

  // --- facts ------------------------------------------------------------------------------------

  /** Accounts of a workspace by id, with their entries, as the rule reads them. */
  async accountsByIds(workspaceId: string, ids: readonly string[]): Promise<Map<string, TriggerAccount>> {
    const wanted = [...new Set(ids.filter(isUuid).map((id) => id.toLowerCase()))];
    if (!wanted.length) return new Map();
    const rows = await this.accounts.rows(workspaceId, `a."id" = ANY($2::uuid[])`, [wanted]);
    const entries = await this.accounts.entries(rows.map((row) => row.id));
    return new Map(rows.map((row) => [row.id, { ...row, rule: ruleAccount(row, entries.get(row.id) ?? []) }]));
  }

  /** The members of a team folder's team: everyone in the workspace for General. */
  async teamMembers(workspaceId: string, teamId: string): Promise<string[]> {
    const rows: Array<{ user_id: string }> = await this.db.query(
      `SELECT m."user_id" FROM "workspace_members" m JOIN "teams" t ON t."id" = $2 AND t."workspace_id" = m."workspace_id"
       WHERE m."workspace_id" = $1 AND (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = m."user_id"))`,
      [workspaceId, teamId],
    );
    return rows.map((row) => row.user_id);
  }

  async routineFacts(workspaceId: string, ownerId: string, folder: FolderRef, action: Action['kind']): Promise<RuleRoutine> {
    return {
      ownerId,
      action,
      folder: { teamId: folder.teamId, rootId: folder.rootId, path: folder.path, teamName: folder.teamName },
      teamMembers: action === 'task' ? await this.teamMembers(workspaceId, folder.teamId) : [],
    };
  }

  // --- saving -----------------------------------------------------------------------------------

  /**
   * Checks a routine's plugin triggers when it is saved, moved or its action changes: each account
   * is the workspace's, through the connect service, offers the event, and is one the routine's
   * runs could use. `400` saying which and why otherwise.
   */
  async checkTriggers(workspaceId: string, ownerId: string, folder: FolderRef, action: Action['kind'], triggers: readonly Trigger[]): Promise<void> {
    const plugins = triggers.filter((trigger): trigger is PluginTrigger => trigger.kind === 'plugin');
    if (!plugins.length) return;
    const accounts = await this.accountsByIds(workspaceId, plugins.map((trigger) => trigger.accountId));
    const routine = await this.routineFacts(workspaceId, ownerId, folder, action);
    for (const trigger of plugins) {
      const account = accounts.get(trigger.accountId);
      if (!account || account.status === 'disconnected') {
        throw invalid("That account isn't connected in this workspace. Pick one in Plugins' list.", { details: { reason: 'account_not_found', accountId: trigger.accountId } });
      }
      const spec = specOf(trigger.event);
      // A trigger kept from before its event was taken away (a provider's connector removed) never fires: kept as it is.
      if (!spec) continue;
      if (!spec.providers.includes(account.provider)) {
        const offered = eventsFor(account.provider).map((spec) => spec.event);
        throw invalid(
          offered.length
            ? `${providerName(account.provider)} has no ${trigger.event} event. It offers ${offered.join(', ')}.`
            : `${providerName(account.provider)} sends no events Otterflo can start a routine on yet.`,
          { details: { reason: 'event_not_offered', accountId: account.id } },
        );
      }
      const why = notUsable(account.rule, routine);
      if (why) throw invalid(why.message, { details: { reason: 'account_not_usable', accountId: account.id } });
    }
  }

  // --- W152's picker ----------------------------------------------------------------------------

  /** The accounts the caller sees that have events, each with whether a routine of theirs in this folder could start on it. */
  async pickerAccounts(actor: Actor, workspaceId: string, query: PluginTriggerAccountsQueryDto): Promise<PluginTriggerAccountsDto> {
    const reach = await this.folders.reach(workspaceId, actor.userId);
    if (!reach.role) throw invalid('Workspace not found.');
    const folder = await this.folders.folder(workspaceId, query.teamId, query.projectId ?? null);
    if (!folder) throw invalid(query.projectId ? 'That project is not in that team folder of this workspace.' : 'That team folder is not in this workspace.');
    if (!this.folders.canRead(reach, folder.teamId)) throw forbidden(`You can't open ${folder.path}, so you can't make routines in it.`);
    const action = query.action ?? 'chat';
    const views = await this.accounts.list(actor, workspaceId);
    const usable = views.filter((view) => eventsFor(view.provider).length > 0 && (view.owner.kind === 'workspace' || view.owner.userId === actor.userId));
    const facts = await this.accountsByIds(workspaceId, usable.map((view) => view.id));
    const routine = await this.routineFacts(workspaceId, actor.userId, folder, action);
    const workspaceName = await this.workspaceName(workspaceId);
    const accounts = usable.flatMap((view) => {
      const account = facts.get(view.id);
      if (!account) return [];
      const why = notUsable(account.rule, routine);
      const entry = account.owner_kind === 'workspace' ? reachingEntry(account.rule, routine) : null;
      const owner = account.owner_kind === 'workspace' ? `${workspaceName}’s` : 'yours';
      const line = [providerName(account.provider), account.handle, owner, ...(entry && !entry.isGeneral ? [`${folder.teamName} can use it`] : [])].join(' · ');
      return [
        {
          id: account.id,
          provider: account.provider,
          providerName: providerName(account.provider),
          group: groupOf(account.provider),
          // Its own name, and the account at the provider.
          name: view.name,
          handle: account.handle,
          owner: account.owner_kind === 'workspace' ? ('workspace' as const) : ('you' as const),
          status: account.status,
          usable: !why,
          why: why?.short ?? null,
          line,
          events: eventsFor(account.provider).map((spec) => ({ event: spec.event, label: spec.label, hint: spec.hint })),
        },
      ];
    });
    accounts.sort(
      (a, b) =>
        groupOrder(a.group) - groupOrder(b.group) ||
        Number(b.usable) - Number(a.usable) ||
        (a.owner === b.owner ? 0 : a.owner === 'workspace' ? -1 : 1) ||
        a.name.localeCompare(b.name),
    );
    return { folder: { name: folder.name, path: folder.path }, cloud: !(await this.connect.block()), accounts };
  }

  private async workspaceName(workspaceId: string): Promise<string> {
    const rows: Array<{ name: string }> = await this.db.query(`SELECT "name" FROM "workspaces" WHERE "id" = $1`, [workspaceId]);
    return rows[0]?.name ?? 'The workspace';
  }

  // --- reading items ----------------------------------------------------------------------------

  /** Why an account can't be read for a routine's conditions now (its `read` rule, its status), or null. */
  readBlock(account: AccountRow): { problem: PluginProblemCode; message: string } | null {
    if (account.status === 'needs_reconnect') return { problem: 'reconnect', message: `Reconnect ${account.handle}: the provider asks for it to be connected again.` };
    const rule = account.rules?.read ?? defaultAbilityRule('read');
    if (rule === 'off') return { problem: 'read_off', message: `Reading ${account.handle} is turned off, so Otterflo can't check this routine's conditions.` };
    if (rule === 'ask') return { problem: 'read_off', message: `Reading ${account.handle} asks a person first, so Otterflo can't check this routine's conditions on its own.` };
    return null;
  }

  /**
   * Reads the item an event names through the connect service, as the routine's owner: one of the
   * account's actions ("Read an email to check a routine's conditions"), by the routine.
   */
  async readItem(
    routine: { id: string; name: string; workspaceId: string; ownerId: string },
    account: AccountRow,
    event: { key: string; event: PluginEvent; resource: { kind: string; id: string } },
  ): Promise<ItemRead> {
    const blocked = this.readBlock(account);
    if (blocked) return { ok: false, ...blocked };
    const block = await this.connect.block();
    if (block) return { ok: false, problem: 'unreachable', message: BLOCK_MESSAGES[block] };
    const noun = (specOf(event.event)?.noun ?? 'item').toLowerCase();
    const read = readCallFor(account.provider, event.resource.kind, event.resource.id);
    if (!read) return { ok: false, problem: 'unreadable', message: `Otterflo Cloud can't read ${/^[aeiou]/.test(noun) ? 'an' : 'a'} ${noun} from ${account.handle} on its own, so this routine's conditions couldn't be checked.` };
    const api = read.api;
    const callId = await this.recordRead(routine, account, api, `Read ${/^[aeiou]/.test(noun) ? 'an' : 'a'} ${noun} to check a routine's conditions`);
    try {
      const result = await this.connect.client.call(
        routine.workspaceId,
        { api, accountId: account.id, input: read.input },
        { idempotencyKey: `of-rt-${createHash('sha256').update(`${routine.id}:${event.key}`).digest('hex').slice(0, 32)}`, waitSeconds: READ_WAIT_SECONDS },
      );
      if (result.status === 'running') {
        await this.finishRead(callId, 'failed', [result.callId], 'timeout');
        return { ok: false, problem: 'unreachable', message: `Otterflo Cloud didn't read the ${noun} in time, so this routine's conditions couldn't be checked.` };
      }
      await this.finishRead(callId, 'ran', [result.callId], null);
      const item = result.output.found ? itemOf(result.output.data) : null;
      if (!item) return { ok: false, problem: 'unreadable', message: `The ${noun} is gone from ${account.handle}, so this routine's conditions couldn't be checked.` };
      return { ok: true, item };
    } catch (error) {
      const code = error instanceof CloudError ? error.code : 'failed';
      await this.finishRead(callId, 'failed', [], code);
      return { ok: false, ...this.readProblem(error, account, noun) };
    }
  }

  private readProblem(error: unknown, account: AccountRow, noun: string): { problem: PluginProblemCode; message: string } {
    if (error instanceof CloudError) {
      if (error.code === 'account_needs_reconnect') {
        void this.accounts.setStatus(account.id, 'needs_reconnect', 'The provider asks for the account to be connected again.').catch(() => undefined);
        return { problem: 'reconnect', message: `Reconnect ${account.handle}: the provider asks for it to be connected again.` };
      }
      if (error.code === 'not_found' || error.status === 404) return { problem: 'unreadable', message: `Otterflo Cloud couldn't read this ${noun} from ${account.handle}, so this routine's conditions couldn't be checked.` };
      if (error.code === 'plan_limit') return { problem: 'unreachable', message: BLOCK_MESSAGES.plan_limit };
    }
    if (!(error instanceof CloudError)) this.logger.warn(`Reading an item of account ${account.id}: ${error instanceof Error ? error.message : String(error)}`);
    return { problem: 'unreachable', message: BLOCK_MESSAGES.cloud_unreachable };
  }

  private async recordRead(routine: { id: string; name: string; workspaceId: string; ownerId: string }, account: AccountRow, api: string, summary: string): Promise<string> {
    const rows: Array<{ id: string }> = await this.db.query(
      `INSERT INTO "plugin_calls" ("workspace_id", "account_id", "account_handle", "provider", "routine_id", "user_id", "agent", "api", "ability", "writes", "items", "summary", "outcome")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'read', false, 1, $9, 'running') RETURNING "id"`,
      [routine.workspaceId, account.id, account.handle, account.provider, routine.id, routine.ownerId, JSON.stringify({ id: 'routine', name: routine.name }), api, summary],
    );
    return rows[0]!.id;
  }

  private async finishRead(callId: string, outcome: 'ran' | 'failed', requestIds: string[], errorCode: string | null): Promise<void> {
    await this.db.query(`UPDATE "plugin_calls" SET "outcome" = $2, "request_ids" = $3, "error_code" = $4, "finished_at" = now() WHERE "id" = $1`, [callId, outcome, requestIds, errorCode]);
    if (outcome === 'ran') await this.db.query(`UPDATE "plugin_accounts" SET "last_used_at" = now() WHERE "id" = (SELECT "account_id" FROM "plugin_calls" WHERE "id" = $1)`, [callId]);
  }

  // --- W153's preview ---------------------------------------------------------------------------

  /**
   * How many of the account's last 7 days of mail the trigger would have matched, read through the
   * connect service as the caller (who must be able to use the account in a chat of their own).
   * Kept 5 minutes per account, event and conditions.
   */
  async preview(actor: Actor, workspaceId: string, input: PluginPreviewInputDto): Promise<PluginPreviewDto> {
    const reach = await this.folders.reach(workspaceId, actor.userId);
    if (!reach.role) throw invalid('Workspace not found.');
    const event = input.event as PluginEvent;
    let conditions;
    try {
      conditions = normalizeConditions(input.conditions ?? [], event, 'trigger');
    } catch (error) {
      if (error instanceof ConditionError) throw invalid(error.message);
      throw error;
    }
    const account = (await this.accountsByIds(workspaceId, [input.accountId])).get(input.accountId.toLowerCase());
    if (!account || account.status === 'disconnected') throw invalid("That account isn't connected in this workspace.");
    const person = await this.accounts.personReach(workspaceId, actor.userId, reach.role);
    if (!accountReaches(account, (await this.accounts.entries([account.id])).get(account.id) ?? [], person)) {
      throw forbidden(`You can't use ${account.handle}, so you can't preview what it would start.`);
    }
    if (!specOf(event)!.providers.includes(account.provider)) throw invalid(`${providerName(account.provider)} has no ${event} event.`);
    const search = specOf(event)!.family === 'email' && account.via === 'cloud' ? searchFor(account.provider, PREVIEW_DAYS, new Date()) : null;
    if (!search) return { supported: false };
    const blocked = this.readBlock(account);
    if (blocked) throw forbidden(blocked.message);
    const key = `otterflo:routines:preview:${createHash('sha256').update(JSON.stringify([workspaceId, account.id, event, conditions, new Date().toISOString().slice(0, 10)])).digest('hex')}`;
    const cached = await this.redis.client.get(key).catch(() => null);
    if (cached) return JSON.parse(cached) as PluginPreviewDto;
    const client = await this.connect.require();
    let data: unknown;
    try {
      const result = await client.call(workspaceId, { api: search.api, accountId: account.id, input: search.input }, { idempotencyKey: `of-rt-preview-${key.slice(-32)}`, waitSeconds: READ_WAIT_SECONDS });
      if (result.status === 'running') return { supported: true, days: PREVIEW_DAYS, matches: 0, checked: 0, items: [] };
      data = result.output.found ? result.output.data : [];
    } catch (error) {
      const problem = this.readProblem(error, account, 'email');
      throw problem.problem === 'reconnect' ? invalid(problem.message) : forbidden(problem.message);
    }
    const items = itemsOf(data);
    const matching = items.filter((item) => checkItem({ event, conditions }, item).ok);
    const answer: PluginPreviewDto = {
      supported: true,
      days: PREVIEW_DAYS,
      matches: matching.length,
      checked: items.length,
      items: matching.slice(0, PREVIEW_ITEMS).map((item) => ({ at: item.at, from: item.from, subject: item.subject })),
    };
    await this.redis.client.set(key, JSON.stringify(answer), 'EX', PREVIEW_CACHE_SECONDS).catch(() => undefined);
    return answer;
  }
}

/** An account row as the rule reads it. */
export function ruleAccount(row: AccountRow, entries: ReadonlyArray<{ teamId: string; name: string; rootId: string; isGeneral: boolean; subpath: string | null }>): RuleAccount {
  return {
    handle: row.handle,
    via: row.via,
    status: row.status,
    ownerKind: row.owner_kind,
    ownerUserId: row.owner_user_id,
    ownerName: row.owner_name,
    entries: entries.map((entry) => ({ teamId: entry.teamId, name: entry.name, rootId: entry.rootId, isGeneral: entry.isGeneral, subpath: entry.subpath })),
  };
}
