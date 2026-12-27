import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { lookupById } from '@otterflo/lookups';
import type { DataSource } from 'typeorm';
import { AgentFilesNotifier } from '../../agent-files/services/agent-files-notifier.service.js';
import type { Actor } from '../../auth/lib/actor.js';
import { requireSignedIn } from '../../auth/lib/looser.js';
import { CloudError } from '../../cloud/lib/cloud-wire.js';
import { AppError, conflict, forbidden, invalid, notFound, unavailable } from '../../common/lib/errors.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { firstNameOf, ownerChangeMessages, peopleWhoLose, type SharingTarget } from '../lib/account-sharing.js';
import { BLOCK_MESSAGES, ConnectService } from './connect.service.js';
import { type AccessEntry, type AccountRow, type AccountView, PluginAccountsService, type Reach, seesWhole } from './plugin-accounts.service.js';

/** What moving an account to another owner stops (contracts/plugins.md, "Sharing an account"): the confirm's list. */
export interface OwnerChangePreview {
  to: SharingTarget;
  /** The teams and folders that use it now and won't (→ me). */
  teamsLosing: Array<{ teamId: string; name: string; folder: string | null }>;
  /** Active routines that need it and whose owners can't use it after. */
  routines: AccountView['routinesUsing'];
  /** Write cards waiting on it for people who can't use it after. */
  approvals: number;
  /** Lookups it answers instead of Otterflo's own (only the workspace's accounts can): they go back to Otterflo's. */
  lookups: Array<{ id: string; title: string }>;
}

interface Plan {
  account: AccountRow;
  /** Who it belongs to after: the workspace, or this person. */
  target: { kind: 'workspace' } | { kind: 'person'; userId: string; name: string };
  /** The access entries after (→ workspace), as `entriesReach` reads them. */
  entries: AccessEntry[];
  preview: OwnerChangePreview;
  /** The people whose waiting cards are canceled. */
  losingPeople: string[];
}

/**
 * Sharing an account (P20): "Shared with the team" ↔ "Only me" on an existing account. Its id,
 * name, rules and grant stay; its owner changes here and at the connect service (the owner tag),
 * and what can't use it any more stops: its teams' access (→ me), routines their owners can't run,
 * write cards waiting for people who lose it, lookups it answered.
 */
@Injectable()
export class AccountSharingService {
  private readonly logger = new Logger(AccountSharingService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly accounts: PluginAccountsService,
    private readonly connect: ConnectService,
    private readonly agentFiles: AgentFilesNotifier,
  ) {}

  /** `GET /v1/plugins/accounts/:id/owner-change?to=`: what the change would stop. `teams` (→ workspace): the team folders picked, General when none. */
  async preview(actor: Actor, accountId: string, to: unknown, teams?: unknown): Promise<OwnerChangePreview> {
    const target = parseTarget(to);
    const { account, reach } = await this.authorize(actor, accountId, target);
    let usedBy: Array<{ teamId: string; subpath: string | null }> | null = null;
    if (target === 'workspace') {
      const ids = typeof teams === 'string' && teams.trim() ? teams.split(',').map((id) => id.trim()) : [];
      usedBy = ids.length ? await this.accounts.parseUsedBy(account.workspace_id, ids.map((teamId) => ({ teamId }))) : await this.general(account.workspace_id);
    }
    return (await this.plan(account, reach, target, usedBy)).preview;
  }

  /**
   * `PATCH /v1/plugins/accounts/:id { owner, usedBy?, … }`: moves it, then changes its name and
   * rules when they are sent too. → workspace: owners and admins, for an account of their own (or
   * the workspace's already: then nothing moves), `usedBy` required. → me: who connected it, or an
   * owner or admin taking it as their own; never someone else's own. Either way it reaches runs it
   * didn't, so not with an API key ("With an API key").
   */
  async change(actor: Actor, accountId: string, input: { owner?: unknown; usedBy?: unknown; name?: unknown; rules?: unknown; apiRules?: unknown }): Promise<AccountView> {
    const target = parseTarget(input.owner, 'owner');
    const { account, reach } = await this.authorize(actor, accountId, target);
    if (target === 'me' && input.usedBy !== undefined) throw invalid('Your own account has no teams that use it; it is used by runs for you.', { field: 'usedBy' });
    const already = target === 'workspace' ? account.owner_kind === 'workspace' : account.owner_kind === 'person' && account.owner_user_id === actor.userId;
    const { name, rules, apiRules } = input;
    const save = (changes: Parameters<PluginAccountsService['update']>[2]) =>
      Object.values(changes).some((value) => value !== undefined) ? this.accounts.update(actor, account.id, changes) : this.accounts.get(actor, account.id);
    // The same owner: the rest is one save, so a key's is refused whole.
    if (already) return save({ name, rules, apiRules, usedBy: input.usedBy });
    requireSignedIn(actor);
    const usedBy = target === 'workspace' ? await this.accounts.parseUsedBy(account.workspace_id, input.usedBy) : null;
    const plan = await this.plan(account, reach, target, usedBy);
    const ownerKind = plan.target.kind;
    const ownerUserId = plan.target.kind === 'person' ? plan.target.userId : null;

    // The connect service first: when it refuses, nothing here changes.
    const cloud = account.via === 'cloud';
    const before = cloud ? await this.connect.ownerTag(account.workspace_id, account.owner_kind, account.owner_user_id) : null;
    if (cloud) {
      const client = await this.connect.require();
      const tag = await this.connect.ownerTag(account.workspace_id, ownerKind, ownerUserId);
      await client.changeOwner(account.workspace_id, account.id, tag).catch((error: unknown) => {
        throw refusal(error);
      });
    }
    let moved: boolean;
    try {
      moved = await this.db.transaction(async (manager) => {
        const now = await this.accounts.row(account.id, manager, true);
        if (now?.owner_kind !== account.owner_kind || now.owner_user_id !== account.owner_user_id) return false;
        await manager.query(`UPDATE "plugin_accounts" SET "owner_kind" = $2, "owner_user_id" = $3, "updated_by" = $4, "updated_at" = now() WHERE "id" = $1`, [
          account.id,
          ownerKind,
          ownerUserId,
          actor.userId,
        ]);
        await this.accounts.replaceUsedBy(manager, account.id, (await this.accounts.entries([account.id], manager)).get(account.id) ?? [], usedBy ?? []);
        // Only the workspace's accounts answer lookups: Otterflo's own answers them again.
        if (target === 'me') await manager.query(`UPDATE "lookup_switches" SET "answered_by_account_id" = NULL WHERE "answered_by_account_id" = $1`, [account.id]);
        return true;
      });
    } catch (error) {
      if (before) await this.putTagBack(account, before);
      throw error;
    }
    if (!moved) {
      // In other hands since it was read: the connect service gets whose it is now, and the change is answered as if it was asked for now.
      const now = cloud ? await this.accounts.row(account.id) : null;
      if (now) await this.putTagBack(now, await this.connect.ownerTag(now.workspace_id, now.owner_kind, now.owner_user_id));
      return this.change(actor, accountId, input);
    }

    const words = ownerChangeMessages(account.name, target, plan.target.kind === 'person' ? firstNameOf(plan.target.name) : null);
    await this.accounts.pauseRoutines(account, plan.preview.routines, 'lost_access', words.routine);
    await this.accounts.cancelWaitingFor(account.id, plan.losingPeople, words.approval);
    // Who sees it changes on both sides: everyone's plugin files are written again.
    await this.agentFiles.touch(account.workspace_id, 'everyone', 'plugin_changed');
    return save({ name, rules, apiRules });
  }

  /** After an owner change that wasn't saved here: the account's own tag again at the connect service. */
  private async putTagBack(account: AccountRow, tag: string): Promise<void> {
    await this.connect.client.changeOwner(account.workspace_id, account.id, tag).catch((undo: unknown) => {
      this.logger.warn(`Account ${account.id}: its owner tag wasn't put back at the connect service: ${undo instanceof CloudError ? undo.code : String(undo)}`);
    });
  }

  /** The account, and whether the caller may move it to `to`. */
  private async authorize(actor: Actor, accountId: string, to: SharingTarget): Promise<{ account: AccountRow; reach: Reach }> {
    const account = await this.accounts.row(accountId);
    if (!account) throw notFound('Account not found.');
    const membership = await this.access.membership(actor, account.workspace_id).catch(() => {
      throw notFound('Account not found.');
    });
    const reach = await this.accounts.personReach(account.workspace_id, actor.userId, membership.role);
    const entries = (await this.accounts.entries([account.id])).get(account.id) ?? [];
    const manager = reach.role !== 'member';
    const visible = seesWhole(account, entries, reach) || (account.owner_kind === 'person' && manager);
    if (!visible) throw notFound('Account not found.');
    const someoneElses = account.owner_kind === 'person' && account.owner_user_id !== actor.userId;
    if (someoneElses) throw forbidden(`This is ${account.owner_name || 'someone else'}’s own account. Only they can share it or give it up.`);
    if (to === 'workspace' && !manager) throw forbidden('Only owners and admins can share an account with the team.');
    if (to === 'me' && account.owner_kind === 'workspace' && !manager && account.created_by !== actor.userId) {
      throw forbidden('Only owners and admins, or who connected it, can make a shared account their own.');
    }
    if (account.status === 'disconnected') throw conflict('This account is disconnected. Reconnect it first.', { reason: 'disconnected' });
    return { account, reach };
  }

  /** What changes, for the preview and the change alike. */
  private async plan(account: AccountRow, reach: Reach, to: SharingTarget, usedBy: Array<{ teamId: string; subpath: string | null }> | null): Promise<Plan> {
    const current = (await this.accounts.entries([account.id])).get(account.id) ?? [];
    const entries = to === 'workspace' ? await this.entriesOf(account.workspace_id, usedBy ?? []) : [];
    const people: Array<{ name: string | null }> = await this.db.query(`SELECT "name" FROM "users" WHERE "id" = $1`, [reach.userId]);
    const target: Plan['target'] = to === 'me' ? { kind: 'person', userId: reach.userId, name: people[0]?.name ?? '' } : { kind: 'workspace' };

    const routines = await this.accounts.routinesUsing(account.id);
    const waiting: Array<{ requested_for: string; n: string }> = await this.db.query(
      `SELECT "requested_for", count(*)::int AS "n" FROM "approvals" WHERE "status" = 'pending' AND "plugin" IS NOT NULL AND "plugin"->'account'->>'id' = $1 GROUP BY "requested_for"`,
      [account.id],
    );
    const candidates = [...new Set([...routines.map((routine) => routine.owner.userId), ...waiting.map((row) => row.requested_for)])];
    const reaches = await this.reaches(account.workspace_id, candidates);
    const losing = new Set(peopleWhoLose(candidates, (userId) => reaches.get(userId) ?? null, target.kind === 'person' ? { kind: 'person', userId: target.userId } : { kind: 'workspace', entries }));

    const lookups: Array<{ target: string }> =
      to === 'me' ? await this.db.query(`SELECT "target" FROM "lookup_switches" WHERE "answered_by_account_id" = $1 AND "team_id" IS NULL AND "target" LIKE 'lookup:%'`, [account.id]) : [];
    return {
      account,
      target,
      entries,
      losingPeople: waiting.filter((row) => losing.has(row.requested_for)).map((row) => row.requested_for),
      preview: {
        to,
        teamsLosing: to === 'me' && account.owner_kind === 'workspace' ? current.map((entry) => ({ teamId: entry.teamId, name: entry.name, folder: entry.subpath ? `/${entry.name}/${entry.subpath}` : null })) : [],
        routines: routines.filter((routine) => losing.has(routine.owner.userId)),
        approvals: waiting.filter((row) => losing.has(row.requested_for)).reduce((sum, row) => sum + Number(row.n), 0),
        lookups: lookups.map((row) => {
          const id = row.target.slice('lookup:'.length);
          return { id, title: lookupById(id)?.title ?? id };
        }),
      },
    };
  }

  /** Each person's reach in the workspace (role and teams); people who left are left out. */
  private async reaches(workspaceId: string, userIds: readonly string[]): Promise<Map<string, Reach>> {
    const out = new Map<string, Reach>();
    if (!userIds.length) return out;
    const members: Array<{ user_id: string; role: Reach['role'] }> = await this.db.query(`SELECT "user_id", "role" FROM "workspace_members" WHERE "workspace_id" = $1 AND "user_id" = ANY($2::uuid[])`, [
      workspaceId,
      userIds,
    ]);
    for (const member of members) out.set(member.user_id, await this.accounts.personReach(workspaceId, member.user_id, member.role));
    return out;
  }

  /** Parsed `usedBy` as access entries (team names, roots, General). */
  private async entriesOf(workspaceId: string, usedBy: ReadonlyArray<{ teamId: string; subpath: string | null }>): Promise<AccessEntry[]> {
    if (!usedBy.length) return [];
    const teams: Array<{ id: string; name: string; root_id: string; is_general: boolean }> = await this.db.query(
      `SELECT "id", "name", "root_id", "is_general" FROM "teams" WHERE "workspace_id" = $1 AND "id" = ANY($2::uuid[])`,
      [workspaceId, usedBy.map((entry) => entry.teamId)],
    );
    const byId = new Map(teams.map((team) => [team.id, team]));
    return usedBy.flatMap((entry) => {
      const team = byId.get(entry.teamId);
      return team ? [{ teamId: team.id, name: team.name, rootId: team.root_id, isGeneral: team.is_general, subpath: entry.subpath }] : [];
    });
  }

  /** The General team folder, whole: what the share dialog starts with. */
  private async general(workspaceId: string): Promise<Array<{ teamId: string; subpath: null }>> {
    const rows: Array<{ id: string }> = await this.db.query(`SELECT "id" FROM "teams" WHERE "workspace_id" = $1 AND "is_general" LIMIT 1`, [workspaceId]);
    return rows.map((row) => ({ teamId: row.id, subpath: null }));
  }
}

function parseTarget(value: unknown, field = 'to'): SharingTarget {
  if (value === 'me' || value === 'workspace') return value;
  throw invalid(`${field} is "me" or "workspace".`, { field });
}

/** The connect service's refusal in Otterflo's words. */
function refusal(error: unknown): Error {
  if (error instanceof AppError) return error;
  if (!(error instanceof CloudError)) return error instanceof Error ? error : new Error(String(error));
  if (error.code === 'not_linked' || error.status === 401) return conflict(BLOCK_MESSAGES.not_linked, { reason: 'not_linked' });
  if (error.status === 0 || error.status >= 500) return unavailable(BLOCK_MESSAGES.cloud_unreachable);
  if (error.status === 404) return conflict('Otterflo Cloud doesn’t have this account any more. Reconnect it first.', { reason: 'not_found' });
  if (error.status === 409) {
    const reason = (error.details?.reason as string | undefined) ?? error.code;
    if (reason === 'bound_in_workspace') return conflict('That owner has this account connected here already. Disconnect that one first.', { reason });
    if (reason === 'account_revoked') return conflict('This account is disconnected. Reconnect it first.', { reason });
    return conflict(error.message, { reason });
  }
  return invalid(error.message, { reason: (error.details?.reason as string | undefined) ?? error.code });
}
