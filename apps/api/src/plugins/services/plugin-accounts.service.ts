import { isDeepStrictEqual } from 'node:util';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { AgentFilesNotifier } from '../../agent-files/services/agent-files-notifier.service.js';
import type { Actor } from '../../auth/lib/actor.js';
import { isSignedIn, requireSignedIn } from '../../auth/lib/looser.js';
import { conflict, forbidden, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { isAtOrInside } from '../../github/lib/mount-paths.js';
import { eventsFor } from '../../routines/lib/plugin-triggers.js';
import { lockRoutine } from '../../routines/lib/routine-lock.js';
import { BY_OTTERFLO, recordVersion } from '../../routines/lib/routine-versions.js';
import { parseFolderPath, ScopePathError } from '../../secrets/lib/secret-rules.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import {
  type AbilityId,
  abilitiesOf,
  abilitiesWithApis,
  abilityOf,
  abilityTakes,
  accountApiRule,
  accountRule,
  type AccountRules,
  defaultAbilityRule,
  groupOf,
  hasRule,
  isAbility,
  isPluginRule,
  type PluginGroup,
  type PluginRule,
  RULE_NAMES,
} from '../lib/abilities.js';
import { CloudError } from '../../cloud/lib/cloud-wire.js';
import type { ConnectApi } from '../lib/connect-client.js';
import { MAIL_APIS, MAIL_INPUT_ROLES } from '../lib/mail/mail-client.js';
import { baseAccountName, nameKey, parseAccountName, pickAccountName, providerName } from '../lib/account-names.js';
import { type AskedRules, looserAccountRules, type UseEntry, widerUse } from '../lib/rule-changes.js';
import { accountRuleChanges, loggedTools, recordRuleChanges, type RuleHistory, ruleChangesOf } from '../lib/rule-log.js';
import { planRules, type RulePlan } from '../lib/rule-plan.js';
import type { AccountMail, AccountStatus } from '../entities/plugin-account.entity.js';
import { ConnectService } from './connect.service.js';
import { type PolicySnapshot, type PolicyTools, permits, sharedPolicy, type ToolPolicy } from '../../plugin-policy/lib/policy.js';
import { PluginPolicyService } from '../../plugin-policy/services/plugin-policy.service.js';

/** An account row as the service reads it. */
export interface AccountRow {
  id: string;
  workspace_id: string;
  provider: string;
  via: 'cloud' | 'direct';
  owner_kind: 'workspace' | 'person';
  owner_user_id: string | null;
  owner_name: string | null;
  /** Its own name ("Sam's LinkedIn"): unique per workspace and provider in any case. */
  name: string;
  handle: string;
  account_kind: string | null;
  status: AccountStatus;
  status_message: string | null;
  rules: Record<string, string>;
  /** Rules for single tools, by API id, over their abilities' (contracts/plugins.md, "Rules"). */
  api_rules: Record<string, string>;
  mail: AccountMail | null;
  password_sealed: string | null;
  smtp_password_sealed: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: Date;
  connected_at: Date;
  last_used_at: Date | null;
}

export interface AccessEntry {
  teamId: string;
  name: string;
  rootId: string;
  isGeneral: boolean;
  subpath: string | null;
}

/** Who reaches what: a person in a workspace, and for a run, where it works. */
export interface Reach {
  workspaceId: string;
  userId: string;
  role: 'owner' | 'admin' | 'member';
  /** Their teams, General included. */
  teamIds: Set<string>;
  /** `task`: a task run, kept to its task's folder. `chat`: a chat run or an API key: no folder. */
  kind: 'task' | 'chat';
  folder: { rootId: string; path: string } | null;
}

export interface AbilityView {
  id: AbilityId;
  label: string;
  effect: 'read' | 'write';
  rule: PluginRule;
  default: PluginRule;
  /** Someone set the rule. Not for one it only starts with: a draft with none runs in Auto and asks in the modes where changes ask. */
  own: boolean;
  takes: PluginRule[];
  apis: number;
  /** The workspace's lock or floor when every API of the ability has the same one (contracts/plugins.md, "Workspace policy"). */
  policy?: ToolPolicy | null;
}

/** An account's status as people see it: `paused` while the workspace doesn't allow its app ("Workspace policy"). */
export type AccountViewStatus = AccountStatus | 'paused';

export interface PluginView {
  kind: 'account';
  id: string;
  provider: string;
  providerName: string;
  group: PluginGroup;
  /** Its own name: the row's title ("Sam's LinkedIn", "Acme support inbox"). */
  name: string;
  /** The account at the provider (`hello@acme.example`, `@acme`): the row's second line. */
  handle: string;
  owner: { kind: 'workspace' } | { kind: 'person'; userId: string; name: string };
  usedBy: Array<{ teamId: string; name: string; folder: string | null }> | null;
  status: AccountViewStatus;
  statusMessage: string | null;
  rules: { reads: PluginRule; changes: { ability: AbilityId; label: string; rule: PluginRule } | null; readOnly: boolean };
  detail: { accountKind: string | null };
  via: 'cloud' | 'direct';
  createdBy: { userId: string; name: string } | null;
  createdAt: string;
  lastUsedAt: string | null;
}

/** `ruleChanges` and `changedAt` ("What changed") are for who sees it whole, on its own page only. */
export interface AccountView extends PluginView, Partial<RuleHistory> {
  accountKind: string | null;
  abilities: AbilityView[];
  /** What it can do, for who sees it whole (contracts/plugins.md, "Accounts"): its provider's APIs, as a call of each counts. */
  /** `rule`: the tool's own rule when someone set one, else its ability's. `own`: someone set it for this tool. */
  /** `policy`: the workspace's lock or floor on the tool, or null ("Workspace policy"). */
  apis: Array<{ api: string; title: string; ability: AbilityId; writes: 'never' | 'always' | 'sometimes'; rule: PluginRule; own: boolean; policy: ToolPolicy | null }>;
  /** The events it can start a routine on, for who sees it whole; none on this server's own mail client. */
  triggers: Array<{ event: string; label: string; hint: string }>;
  canManage: boolean;
  cantSee: Array<{ teamId: string; name: string }> | null;
  routinesUsing: Array<{ id: string; name: string; owner: { userId: string; name: string } }>;
  connectedAt: string;
  mail: (Omit<AccountMail, never> & { hasPassword: boolean }) | null;
}

export { providerName } from '../lib/account-names.js';

/** 409 for a name another account of the provider here has. */
export const nameTaken = (provider: string, name: string) =>
  conflict(`Another ${providerName(provider)} account here is already called “${name}”. Pick another name.`, { field: 'name', reason: 'name_taken' });

/** A unique violation of the names' index. */
export const isNameClash = (error: unknown): boolean => {
  const cause = error as { code?: string; constraint?: string; driverError?: { code?: string; constraint?: string } };
  const code = cause?.driverError?.code ?? cause?.code;
  const constraint = cause?.driverError?.constraint ?? cause?.constraint;
  return code === '23505' && constraint === 'uq_plugin_accounts_name';
};

/** Why a rule can't be set: the workspace locked the tool, or holds it at least at a rule. */
export const policyWords = (what: string, policy: ToolPolicy): string =>
  policy.kind === 'lock'
    ? `Your workspace locked ${what} at ${RULE_NAMES[policy.rule]}: only an owner or admin can change it, in its workspace policy.`
    : `Your workspace keeps ${what} at ${RULE_NAMES[policy.rule]} or stricter: pick that or a stricter rule.`;

/** Rules with some set and others (null) taken away. */
const withRules = (rules: Record<string, string> | null, set: Record<string, PluginRule | null>): Record<string, string> =>
  Object.fromEntries(Object.entries({ ...rules, ...set }).filter((entry): entry is [string, string] => entry[1] !== null));

/** How long a routine counts as needing an account after its runs last used it. */
const ROUTINE_NEEDS_DAYS = 30;
const MAX_USED_BY = 20;

const ACCOUNT_COLUMNS = `a.*, o."name" AS "owner_name", c."name" AS "created_by_name"`;
const ACCOUNT_FROM = `"plugin_accounts" a LEFT JOIN "users" o ON o."id" = a."owner_user_id" LEFT JOIN "users" c ON c."id" = a."created_by"`;

/** A team folder entry's path: `/Sales` or `/Sales/Leads`. */
export const entryPath = (entry: Pick<AccessEntry, 'name' | 'subpath'>): string => `/${entry.name}${entry.subpath ? `/${entry.subpath}` : ''}`;

/** Whether one of a workspace account's entries reaches a run or a person (contracts/plugins.md, "Who can use it"). */
export function entriesReach(entries: readonly AccessEntry[], reach: Reach): boolean {
  if (reach.kind === 'task') {
    const folder = reach.folder;
    if (!folder) return false;
    return entries.some((entry) => entry.rootId === folder.rootId && (entry.subpath === null || isAtOrInside(folder.path, entryPath(entry))));
  }
  const manager = reach.role !== 'member';
  return entries.some((entry) => entry.subpath === null && (manager || entry.isGeneral || reach.teamIds.has(entry.teamId)));
}

/**
 * Whether a person sees an account whole (contracts/plugins.md, "Who sees which plugin"): its
 * person for their own; owners and admins, and members its `usedBy` reaches, for the workspace's.
 */
export function seesWhole(account: Pick<AccountRow, 'owner_kind' | 'owner_user_id'>, entries: readonly AccessEntry[], reach: Reach): boolean {
  if (account.owner_kind === 'person') return account.owner_user_id === reach.userId;
  if (reach.role !== 'member') return true;
  return entries.some((entry) => entry.isGeneral || reach.teamIds.has(entry.teamId));
}

/** The events an account can start a routine on: only accounts through the connect service send events (contracts/routines.md, "Plugin"). */
export function triggersOf(account: Pick<AccountRow, 'provider' | 'via'>): AccountView['triggers'] {
  if (account.via !== 'cloud') return [];
  return eventsFor(account.provider).map((spec) => ({ event: spec.event, label: spec.label, hint: spec.hint }));
}

/** Whether a run (or a key's owner) can use an account now. */
export function accountReaches(account: Pick<AccountRow, 'owner_kind' | 'owner_user_id'>, entries: readonly AccessEntry[], reach: Reach): boolean {
  if (account.owner_kind === 'person') return account.owner_user_id === reach.userId;
  return entriesReach(entries, reach);
}

/**
 * App accounts (contracts/plugins.md, "Accounts"): who sees and manages them, who can use them,
 * their rules, and disconnecting. The connect flows (ConnectFlowsService) make them.
 */
@Injectable()
export class PluginAccountsService {
  private readonly logger = new Logger(PluginAccountsService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly connect: ConnectService,
    private readonly agentFiles: AgentFilesNotifier,
    private readonly policy: PluginPolicyService,
  ) {}

  // --- reading ----------------------------------------------------------------------------------

  async rows(workspaceId: string, where = 'TRUE', params: unknown[] = []): Promise<AccountRow[]> {
    return this.db.query(`SELECT ${ACCOUNT_COLUMNS} FROM ${ACCOUNT_FROM} WHERE a."workspace_id" = $1 AND (${where}) ORDER BY lower(a."name"), lower(a."handle"), a."id"`, [workspaceId, ...params]);
  }

  /** One account; with `lock`, as it is now and kept so until the transaction ends. */
  async row(accountId: string, manager: EntityManager = this.db.manager, lock = false): Promise<AccountRow | null> {
    if (!isUuid(accountId)) return null;
    const rows: AccountRow[] = await manager.query(`SELECT ${ACCOUNT_COLUMNS} FROM ${ACCOUNT_FROM} WHERE a."id" = $1${lock ? ' FOR UPDATE OF a' : ''}`, [accountId]);
    return rows[0] ?? null;
  }

  /** Workspaces with accounts through the connect service, for the status sync. */
  async workspacesWithAccounts(): Promise<string[]> {
    const rows: Array<{ workspace_id: string }> = await this.db.query(`SELECT DISTINCT "workspace_id" FROM "plugin_accounts" WHERE "via" = 'cloud' AND "status" <> 'disconnected' LIMIT 1000`);
    return rows.map((row) => row.workspace_id);
  }

  async entries(accountIds: readonly string[], manager: EntityManager = this.db.manager): Promise<Map<string, AccessEntry[]>> {
    const map = new Map<string, AccessEntry[]>();
    if (!accountIds.length) return map;
    const rows: Array<{ account_id: string; team_id: string; name: string; root_id: string; is_general: boolean; subpath: string | null }> = await manager.query(
      `SELECT x."account_id", x."team_id", t."name", t."root_id", t."is_general", x."subpath"
       FROM "plugin_account_access" x JOIN "teams" t ON t."id" = x."team_id" WHERE x."account_id" = ANY($1::uuid[])
       ORDER BY t."is_general" DESC, lower(t."name"), x."subpath" NULLS FIRST`,
      [accountIds],
    );
    for (const row of rows) {
      const list = map.get(row.account_id) ?? [];
      list.push({ teamId: row.team_id, name: row.name, rootId: row.root_id, isGeneral: row.is_general, subpath: row.subpath });
      map.set(row.account_id, list);
    }
    return map;
  }

  /** A person's reach in a workspace, without a folder: their teams (General included) and role. */
  async personReach(workspaceId: string, userId: string, role: Reach['role']): Promise<Reach> {
    const rows: Array<{ id: string }> = await this.db.query(
      `SELECT t."id" FROM "teams" t WHERE t."workspace_id" = $1
         AND (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = $2))`,
      [workspaceId, userId],
    );
    return { workspaceId, userId, role, teamIds: new Set(rows.map((row) => row.id)), kind: 'chat', folder: null };
  }

  /** The accounts a person sees whole, their log included (`seesWhole`). */
  async seenBy(workspaceId: string, userId: string, role: Reach['role']): Promise<AccountRow[]> {
    const rows = await this.rows(workspaceId);
    if (!rows.length) return [];
    const [entries, reach] = await Promise.all([this.entries(rows.map((row) => row.id)), this.personReach(workspaceId, userId, role)]);
    return rows.filter((row) => seesWhole(row, entries.get(row.id) ?? [], reach));
  }

  // --- names ------------------------------------------------------------------------------------

  /** The `nameKey`s of a provider's accounts in a workspace, but one. */
  async takenNames(manager: EntityManager, workspaceId: string, provider: string, exceptId: string | null = null): Promise<Set<string>> {
    const rows: Array<{ name: string }> = await manager.query(
      `SELECT "name" FROM "plugin_accounts" WHERE "workspace_id" = $1 AND "provider" = $2 AND "id" IS DISTINCT FROM $3::uuid`,
      [workspaceId, provider, exceptId],
    );
    return new Set(rows.map((row) => nameKey(row.name)));
  }

  /** 409 when another account of the provider here has the name already. */
  async requireFreeName(manager: EntityManager, account: { id: string | null; workspace_id: string; provider: string }, name: string): Promise<void> {
    if ((await this.takenNames(manager, account.workspace_id, account.provider, account.id)).has(nameKey(name))) throw nameTaken(account.provider, name);
  }

  /**
   * The name a new account starts with ("Account names"): "Sam's LinkedIn" for someone's own,
   * "Acme LinkedIn" for the workspace's; with its handle when that is taken ("Sam's LinkedIn (@sam)").
   */
  async defaultName(
    manager: EntityManager,
    input: { workspaceId: string; provider: string; ownerKind: 'workspace' | 'person'; ownerUserId: string | null; handle: string | null },
  ): Promise<string> {
    return pickAccountName(await this.baseName(manager, input), input.handle, await this.takenNames(manager, input.workspaceId, input.provider));
  }

  private async baseName(manager: EntityManager, input: { workspaceId: string; provider: string; ownerKind: 'workspace' | 'person'; ownerUserId: string | null }): Promise<string> {
    if (input.ownerKind === 'person') {
      const people: Array<{ name: string | null; email: string | null }> = input.ownerUserId ? await manager.query(`SELECT "name", "email" FROM "users" WHERE "id" = $1`, [input.ownerUserId]) : [];
      return baseAccountName({ provider: input.provider, ownerKind: 'person', ownerName: people[0]?.name, ownerEmail: people[0]?.email });
    }
    const workspaces: Array<{ name: string | null }> = await manager.query(`SELECT "name" FROM "workspaces" WHERE "id" = $1`, [input.workspaceId]);
    return baseAccountName({ provider: input.provider, ownerKind: 'workspace', workspaceName: workspaces[0]?.name });
  }

  /**
   * `GET …/plugins/accounts/default-name`: the name the connect dialog starts with. `taken`: an
   * account of the provider here has it already, so the new one gets its handle added once it connects.
   */
  async suggestName(actor: Actor, workspaceId: string, input: { provider?: unknown; owner?: unknown }): Promise<{ name: string; taken: boolean }> {
    const membership = await this.access.membership(actor, workspaceId);
    if (typeof input.provider !== 'string' || !/^[a-z0-9-]{1,40}$/.test(input.provider)) throw invalid('Name a provider.', { field: 'provider' });
    if (input.owner !== 'me' && input.owner !== 'workspace') throw invalid('owner is "me" or "workspace".', { field: 'owner' });
    const ws = membership.workspace.id;
    const facts = { workspaceId: ws, provider: input.provider, ownerKind: input.owner === 'me' ? ('person' as const) : ('workspace' as const), ownerUserId: actor.userId };
    const name = await this.baseName(this.db.manager, facts);
    return { name, taken: (await this.takenNames(this.db.manager, ws, input.provider)).has(nameKey(name)) };
  }

  /** Whether someone may change an account: their own, or as an owner or admin the workspace's. */
  manages(account: Pick<AccountRow, 'owner_kind' | 'owner_user_id'>, reach: Pick<Reach, 'userId' | 'role'>): boolean {
    return account.owner_kind === 'person' ? account.owner_user_id === reach.userId : reach.role !== 'member';
  }

  /** The account, for someone who may see it whole: 404 otherwise. */
  async readable(actor: Actor, accountId: string): Promise<{ account: AccountRow; entries: AccessEntry[]; reach: Reach }> {
    const account = await this.row(accountId);
    if (!account) throw notFound('Account not found.');
    const membership = await this.access.membership(actor, account.workspace_id).catch(() => {
      throw notFound('Account not found.');
    });
    const reach = await this.personReach(account.workspace_id, actor.userId, membership.role);
    const entries = (await this.entries([account.id])).get(account.id) ?? [];
    if (!seesWhole(account, entries, reach)) throw notFound('Account not found.');
    return { account, entries, reach };
  }

  /** Of these accounts, the ones a person may see whole now, by id: `readable`'s rule, in one look for them all. */
  async seen(workspaceId: string, userId: string, accountIds: readonly string[]): Promise<Map<string, AccountRow>> {
    const ids = [...new Set(accountIds.filter(isUuid))];
    const role = ids.length ? await this.access.roleOf(workspaceId, userId) : null;
    if (!role) return new Map();
    const [reach, rows, entries] = await Promise.all([this.personReach(workspaceId, userId, role), this.rows(workspaceId, 'a."id" = ANY($2::uuid[])', [ids]), this.entries(ids)]);
    return new Map(rows.filter((row) => seesWhole(row, entries.get(row.id) ?? [], reach)).map((row) => [row.id, row]));
  }

  /** The APIs of an account's provider: Otterflo's own mail client's for a direct mailbox, else the connect service's. */
  async apisOf(account: Pick<AccountRow, 'provider' | 'via' | 'workspace_id'>): Promise<ConnectApi[]> {
    if (account.via === 'direct') {
      return MAIL_APIS.map((api) => ({
        api: api.sku,
        title: api.title,
        summary: api.summary,
        provider: 'imap',
        ability: api.ability,
        writes: api.writes ? 'always' : 'never',
        writesIf: null,
        inputRoles: MAIL_INPUT_ROLES[api.sku] ?? {},
        inputSchema: api.inputSchema,
        outputSchema: api.outputSchema,
        examples: api.examples,
        notes: (api as { notes?: string }).notes ?? null,
      }));
    }
    if (await this.connect.block()) return [];
    try {
      return await this.connect.client.apis(account.workspace_id, { provider: account.provider });
    } catch {
      return [];
    }
  }

  /** An account's rule for an ability (accountRule). */
  ruleOf(account: Pick<AccountRow, 'rules'>, ability: AbilityId, strict = false): PluginRule {
    return accountRule(account, ability, strict);
  }

  /** A tool's rule on an account, else its ability's (accountApiRule). */
  ruleOfApi(account: Pick<AccountRow, 'rules' | 'api_rules'>, api: string, ability: AbilityId, strict = false): PluginRule {
    return accountApiRule(account, api, ability, strict);
  }

  abilities(account: AccountRow, apis: readonly ConnectApi[] | null): AbilityView[] {
    const counts = new Map<AbilityId, number>();
    for (const api of apis ?? []) {
      const ability = abilityOf(api);
      counts.set(ability, (counts.get(ability) ?? 0) + 1);
    }
    return abilitiesWithApis(account.provider, counts.keys()).map((ability) => ({
      id: ability.id,
      label: ability.label,
      effect: ability.id === 'read' ? 'read' : 'write',
      rule: this.ruleOf(account, ability.id),
      default: defaultAbilityRule(ability.id),
      own: hasRule(account, ability.id),
      takes: abilityTakes(ability.id),
      apis: counts.get(ability.id) ?? 0,
    }));
  }

  summary(account: AccountRow, abilities: readonly AbilityView[]): PluginView['rules'] {
    const { headline } = abilitiesOf(account.provider);
    const writes = abilities.filter((ability) => ability.effect === 'write');
    return {
      reads: this.ruleOf(account, 'read'),
      changes: headline ? { ability: headline.ability, label: headline.label, rule: this.ruleOf(account, headline.ability) } : null,
      readOnly: writes.length === 0 || writes.every((ability) => ability.rule === 'off'),
    };
  }

  plugin(account: AccountRow, entries: readonly AccessEntry[], snapshot: PolicySnapshot | null = null): PluginView {
    const abilities = this.abilities(account, null);
    // Not allowed in the workspace: its row says Paused; it comes back once the app is allowed again.
    const paused = account.status !== 'disconnected' && snapshot !== null && !snapshot.isAllowed(account.provider);
    return {
      kind: 'account',
      id: account.id,
      provider: account.provider,
      providerName: providerName(account.provider),
      group: groupOf(account.provider),
      name: account.name,
      handle: account.handle,
      owner: account.owner_kind === 'workspace' ? { kind: 'workspace' } : { kind: 'person', userId: account.owner_user_id!, name: account.owner_name ?? '' },
      usedBy: account.owner_kind === 'workspace' ? entries.map((entry) => ({ teamId: entry.teamId, name: entry.name, folder: entry.subpath ? entryPath(entry) : null })) : null,
      status: paused ? 'paused' : account.status,
      statusMessage: paused ? `Your workspace doesn’t allow ${providerName(account.provider)} right now, so agents can’t use this account.` : account.status_message,
      rules: this.summary(account, abilities),
      detail: { accountKind: account.account_kind },
      via: account.via,
      createdBy: account.created_by ? { userId: account.created_by, name: account.created_by_name ?? '' } : null,
      createdAt: new Date(account.created_at).toISOString(),
      lastUsedAt: account.last_used_at ? new Date(account.last_used_at).toISOString() : null,
    };
  }

  async view(account: AccountRow, entries: readonly AccessEntry[], reach: Reach, whole: boolean, snapshot?: PolicySnapshot): Promise<AccountView> {
    const policy = snapshot ?? (await this.policy.snapshot(account.workspace_id));
    const apis = whole ? await this.apisOf(account) : null;
    const toolPolicy = (api: ConnectApi) => policy.toolPolicy(account.provider, api.api, abilityOf(api));
    // An ability's policy: the one every API of it shares, else none.
    const abilities = this.abilities(account, apis).map((ability) => ({
      ...ability,
      policy: sharedPolicy((apis ?? []).filter((api) => abilityOf(api) === ability.id).map(toolPolicy)),
    }));
    const canManage = this.manages(account, reach);
    let cantSee: AccountView['cantSee'] = null;
    if (account.owner_kind === 'workspace' && reach.role !== 'member') {
      const teams: Array<{ id: string; name: string }> = await this.db.query(
        `SELECT "id", "name" FROM "teams" WHERE "workspace_id" = $1 AND NOT "is_general" ORDER BY lower("name")`,
        [account.workspace_id],
      );
      const general = entries.some((entry) => entry.isGeneral && entry.subpath === null);
      cantSee = general ? [] : teams.filter((team) => !entries.some((entry) => entry.teamId === team.id)).map((team) => ({ teamId: team.id, name: team.name }));
    }
    return {
      ...this.plugin(account, entries, policy),
      rules: this.summary(account, abilities),
      accountKind: account.account_kind,
      abilities: whole ? abilities : [],
      apis: whole
        ? (apis ?? []).map((api) => {
            const ability = abilityOf(api);
            return {
              api: api.api,
              title: api.title,
              ability,
              writes: api.writes,
              rule: this.ruleOfApi(account, api.api, ability),
              own: isPluginRule(account.api_rules?.[api.api]),
              policy: toolPolicy(api),
            };
          })
        : [],
      triggers: whole ? triggersOf(account) : [],
      canManage,
      cantSee,
      routinesUsing: whole ? await this.routinesUsing(account.id) : [],
      connectedAt: new Date(account.connected_at).toISOString(),
      mail:
        whole && canManage && account.mail
          ? { ...account.mail, hasPassword: !!account.password_sealed }
          : null,
      ...(whole ? await ruleChangesOf(this.db, { accountId: account.id }) : {}),
    };
  }

  /** The accounts a person can see in a workspace (W120's rows), personal ones of others as bare rows for managers. */
  async list(actor: Actor, workspaceId: string, provider?: string): Promise<AccountView[]> {
    const membership = await this.access.membership(actor, workspaceId);
    const reach = await this.personReach(workspaceId, actor.userId, membership.role);
    const accounts = await this.rows(
      workspaceId,
      `(a."owner_kind" = 'workspace' OR EXISTS (SELECT 1 FROM "workspace_members" m WHERE m."workspace_id" = a."workspace_id" AND m."user_id" = a."owner_user_id"))${provider ? ' AND a."provider" = $2' : ''}`,
      provider ? [provider] : [],
    );
    const entries = await this.entries(accounts.map((account) => account.id));
    const snapshot = await this.policy.snapshot(workspaceId);
    const views: AccountView[] = [];
    for (const account of accounts) {
      const list = entries.get(account.id) ?? [];
      const whole = seesWhole(account, list, reach);
      // Someone else's own account: owners and admins see its row, nothing more.
      if (!whole && !(account.owner_kind === 'person' && reach.role !== 'member')) continue;
      const view = await this.view(account, list, reach, false, snapshot);
      views.push(whole ? view : { ...view, canManage: false, cantSee: null });
    }
    return views;
  }

  async get(actor: Actor, accountId: string): Promise<AccountView> {
    const { account, entries, reach } = await this.readable(actor, accountId);
    return this.view(account, entries, reach, true);
  }

  // --- changing -------------------------------------------------------------------------------

  /** Parses `usedBy` for a workspace account: teams of the workspace, whole or one folder in them. */
  async parseUsedBy(workspaceId: string, input: unknown): Promise<Array<{ teamId: string; subpath: string | null }>> {
    if (!Array.isArray(input) || input.length === 0) throw invalid('Pick at least one team or folder that can use it.', { field: 'usedBy' });
    if (input.length > MAX_USED_BY) throw invalid(`At most ${MAX_USED_BY} teams and folders.`, { field: 'usedBy' });
    const teams: Array<{ id: string; name: string }> = await this.db.query(`SELECT "id", "name" FROM "teams" WHERE "workspace_id" = $1`, [workspaceId]);
    const out = new Map<string, { teamId: string; subpath: string | null }>();
    for (const raw of input) {
      const entry = raw as { teamId?: unknown; folder?: unknown };
      const team = typeof entry?.teamId === 'string' ? teams.find((candidate) => candidate.id === entry.teamId) : undefined;
      if (!team) throw invalid('Each entry names a team of this workspace.', { field: 'usedBy' });
      let subpath: string | null = null;
      if (entry.folder !== undefined && entry.folder !== null) {
        let parsed: { teamName: string; subpath: string };
        try {
          parsed = parseFolderPath(entry.folder);
        } catch (error) {
          throw invalid(error instanceof ScopePathError ? error.message : 'Give the folder as a path, such as /Sales/Leads.', { field: 'usedBy' });
        }
        if (parsed.teamName.toLowerCase() !== team.name.toLowerCase()) throw invalid(`${String(entry.folder)} isn't in the ${team.name} team folder.`, { field: 'usedBy' });
        subpath = parsed.subpath || null;
      }
      out.set(`${team.id}:${(subpath ?? '').toLowerCase()}`, { teamId: team.id, subpath });
    }
    return [...out.values()];
  }

  /** Who can use it, from the entries it has to exactly these. One that stays isn't written again: a team taken away at the same moment stays away. */
  async replaceUsedBy(manager: EntityManager, accountId: string, had: readonly UseEntry[], usedBy: readonly UseEntry[]): Promise<void> {
    const without = (list: readonly UseEntry[], other: readonly UseEntry[]) => list.filter((entry) => !other.some((one) => one.teamId === entry.teamId && one.subpath === entry.subpath));
    for (const entry of without(had, usedBy)) {
      await manager.query(`DELETE FROM "plugin_account_access" WHERE "account_id" = $1 AND "team_id" = $2 AND "subpath" IS NOT DISTINCT FROM $3`, [accountId, entry.teamId, entry.subpath]);
    }
    for (const entry of without(usedBy, had)) {
      await manager.query(`INSERT INTO "plugin_account_access" ("account_id", "team_id", "subpath") VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [accountId, entry.teamId, entry.subpath]);
    }
  }

  /** The account, for who may change it (`manages`): 403 for who only uses it. */
  private async managed(actor: Actor, accountId: string): Promise<AccountRow> {
    const { account, reach } = await this.readable(actor, accountId);
    if (this.manages(account, reach)) return account;
    throw forbidden(account.owner_kind === 'person' ? 'Only its person can change this account.' : 'Only owners and admins can change the workspace’s accounts.');
  }

  /**
   * Saves an account's rules, in the transaction that holds it as `now`: what gives agents more takes
   * a signed-in person, and each rule that changes gets its line ("What changed").
   */
  private async saveRules(
    manager: EntityManager,
    actor: Actor,
    now: AccountRow,
    after: AccountRules,
    known: { apis: readonly ConnectApi[]; policy: PolicyTools },
    also: { name?: string | null; runId?: string } = {},
  ): Promise<void> {
    if (looserAccountRules({ rules: now.rules, api_rules: now.api_rules }, after, known.apis)) requireSignedIn(actor);
    await manager.query(`UPDATE "plugin_accounts" SET "name" = COALESCE($4, "name"), "rules" = $2, "api_rules" = $5, "updated_by" = $3, "updated_at" = now() WHERE "id" = $1`, [
      now.id,
      JSON.stringify(after.rules),
      actor.userId,
      also.name ?? null,
      JSON.stringify(after.api_rules),
    ]);
    const changes = accountRuleChanges(now.provider, { ...now, policy: known.policy }, { ...after, policy: known.policy }, loggedTools(known.apis));
    await recordRuleChanges(
      manager,
      now.workspace_id,
      changes.map((change) => ({ ...change, accountId: now.id })),
      { userId: actor.userId, runId: also.runId },
    );
  }

  /** An account's rules or name changed: the agents that can use it read it again. */
  private async tellAgents(account: Pick<AccountRow, 'workspace_id' | 'owner_user_id'>): Promise<void> {
    await this.agentFiles.touch(account.workspace_id, account.owner_user_id ? [account.owner_user_id] : 'everyone', 'plugin_changed');
  }

  /**
   * What a person asked an agent to change in an account's rules (contracts/plugins.md, "Asked for in
   * a chat"), with the account as `read` had it. With `card` the person said yes to a card made from
   * that, so it's held to all of it. Null, and nothing is changed: it isn't so any more, or it gives
   * agents more now and nobody was asked.
   */
  async changeRules(
    actor: Actor,
    read: { account: AccountRow; apis: readonly ConnectApi[]; policy: PolicyTools },
    asked: AskedRules,
    by: { runId: string; card: boolean },
  ): Promise<RulePlan | null> {
    const account = await this.managed(actor, read.account.id);
    const { policy, apis } = read;
    // Whose it is too: a yes for an account only they use isn't one for the whole team's.
    const onCard = (row: AccountRow) => [row.name, row.owner_kind, row.owner_user_id, row.rules, row.api_rules];
    const done = await this.db.transaction(async (manager) => {
      const now = await this.row(account.id, manager, true);
      if (now?.owner_kind !== account.owner_kind || now.owner_user_id !== account.owner_user_id) return null;
      const held = await this.policy.snapshot(account.workspace_id, manager);
      if (!held.isAllowed(account.provider) || !isDeepStrictEqual(held.tools(account.provider), policy)) return null;
      if (by.card && !isDeepStrictEqual(onCard(now), onCard(read.account))) return null;
      const plan = planRules(now.provider, { rules: now.rules, api_rules: now.api_rules, policy }, asked, apis);
      if (plan.unsaid.length || (plan.looser && !by.card)) return null;
      if (plan.changes.length) await this.saveRules(manager, actor, now, plan.after, { apis, policy }, { runId: by.runId });
      return plan;
    });
    if (done?.changes.length) await this.tellAgents(account);
    return done;
  }

  /** Changes its name, rules and who can use it (PATCH; a direct mailbox's password and servers go through ConnectFlowsService.updateMailbox). */
  async update(actor: Actor, accountId: string, input: { name?: unknown; rules?: unknown; apiRules?: unknown; usedBy?: unknown }): Promise<AccountView> {
    const account = await this.managed(actor, accountId);
    // What the request sets, by ability and by tool; null puts one back to its default.
    const setRules: Record<string, PluginRule | null> = {};
    const setApiRules: Record<string, PluginRule | null> = {};
    const catalog = input.rules !== undefined || input.apiRules !== undefined ? await this.apisOf(account) : [];
    // The workspace's locks and floors: no account loosens them (contracts/plugins.md, "Workspace policy").
    const policy = input.rules !== undefined || input.apiRules !== undefined ? await this.policy.snapshot(account.workspace_id) : null;
    if (input.rules !== undefined) {
      if (!input.rules || typeof input.rules !== 'object' || Array.isArray(input.rules)) throw invalid('rules is an object of ability and rule.', { field: 'rules' });
      const known = new Set(this.abilities(account, catalog).map((ability) => ability.id));
      for (const [ability, rule] of Object.entries(input.rules as Record<string, unknown>)) {
        if (!isAbility(ability) || !known.has(ability)) throw invalid(`${providerName(account.provider)} has no ability ${ability}.`, { field: 'rules' });
        if (rule === null) {
          setRules[ability] = null;
          continue;
        }
        if (!isPluginRule(rule) || !abilityTakes(ability).includes(rule)) {
          throw invalid(`${ability} takes ${abilityTakes(ability).join(' or ')}.`, { field: 'rules' });
        }
        const held = sharedPolicy(catalog.filter((api) => abilityOf(api) === ability).map((api) => policy?.toolPolicy(account.provider, api.api, ability) ?? null));
        if (!permits(held, rule)) throw invalid(policyWords(this.abilities(account, catalog).find((one) => one.id === ability)?.label ?? ability, held!), { field: 'rules', reason: 'policy' });
        setRules[ability] = rule;
      }
    }
    // One tool's rule, over its ability's (contracts/plugins.md, "Rules"); null puts it back to its ability's.
    if (input.apiRules !== undefined) {
      if (!input.apiRules || typeof input.apiRules !== 'object' || Array.isArray(input.apiRules)) throw invalid('apiRules is an object of API and rule.', { field: 'apiRules' });
      for (const [sku, rule] of Object.entries(input.apiRules as Record<string, unknown>)) {
        const api = catalog.find((candidate) => candidate.api === sku);
        if (!api) throw invalid(`${providerName(account.provider)} has no API ${sku}.`, { field: 'apiRules' });
        if (rule === null) {
          setApiRules[sku] = null;
          continue;
        }
        const ability = abilityOf(api);
        if (!isPluginRule(rule) || !abilityTakes(ability).includes(rule)) {
          throw invalid(`${api.title} takes ${abilityTakes(ability).join(' or ')}.`, { field: 'apiRules' });
        }
        const held = policy?.toolPolicy(account.provider, sku, ability) ?? null;
        if (!permits(held, rule)) throw invalid(policyWords(api.title, held!), { field: 'apiRules', reason: 'policy' });
        setApiRules[sku] = rule;
      }
    }
    const name = input.name === undefined ? null : parseAccountName(input.name);
    if (name !== null && name !== account.name) await this.requireFreeName(this.db.manager, account, name);
    let usedBy: Array<{ teamId: string; subpath: string | null }> | null = null;
    if (input.usedBy !== undefined) {
      if (account.owner_kind !== 'workspace') throw invalid('Only the workspace’s accounts have teams that use them; yours is used by runs for you.', { field: 'usedBy' });
      usedBy = await this.parseUsedBy(account.workspace_id, input.usedBy);
    }
    const saved = await this.db
      .transaction(async (manager) => {
        // The account as it is now: what someone else changed since it was read above stays.
        const now = await this.row(account.id, manager, true);
        if (now?.owner_kind !== account.owner_kind || now.owner_user_id !== account.owner_user_id) return false;
        // The policy these rules were held to is still the workspace's, now that the account is held: one that changes next says so itself.
        const held = policy?.tools(account.provider) ?? {};
        if (policy && !isDeepStrictEqual(await this.policy.tools(account.workspace_id, account.provider, manager), held)) return false;
        const rules = withRules(now.rules, setRules);
        const apiRules = withRules(now.api_rules, setApiRules);
        // A tool's rule that is its ability's anyway is dropped, so it follows its ability from now on.
        // With a key, a tool that had one keeps one: Off by itself, it isn't opened with its ability later.
        for (const [sku, rule] of Object.entries(apiRules)) {
          const api = catalog.find((candidate) => candidate.api === sku);
          if (api && rule === this.ruleOf({ rules }, abilityOf(api)) && (isSignedIn(actor) || !now.api_rules[sku])) delete apiRules[sku];
        }
        await this.saveRules(manager, actor, now, { rules, api_rules: apiRules }, { apis: catalog, policy: held }, { name });
        if (usedBy) {
          const had = (await this.entries([account.id], manager)).get(account.id) ?? [];
          if (widerUse(had, usedBy)) requireSignedIn(actor);
          await this.replaceUsedBy(manager, account.id, had, usedBy);
        }
        return true;
      })
      .catch((error: unknown) => {
        // Taken in the meantime: the unique index says so.
        if (name !== null && isNameClash(error)) throw nameTaken(account.provider, name);
        throw error;
      });
    // Gone, in other hands, or under another policy since it was read: answered as if it was asked now.
    if (!saved) return this.update(actor, accountId, input);
    await this.tellAgents(account);
    return this.get(actor, account.id);
  }

  /** Marks what the connect service (or the mail server) says of an account. */
  async setStatus(accountId: string, status: AccountStatus, message: string | null): Promise<void> {
    await this.db.query(`UPDATE "plugin_accounts" SET "status" = $2, "status_message" = $3, "updated_at" = now() WHERE "id" = $1 AND ("status" <> $2 OR "status_message" IS DISTINCT FROM $3)`, [
      accountId,
      status,
      message,
    ]);
  }

  /**
   * The routines whose runs used an account in the last 30 days, or whose plugin trigger names it
   * (contracts/routines.md, "Plugin"), still active.
   */
  async routinesUsing(accountId: string): Promise<AccountView['routinesUsing']> {
    const rows: Array<{ id: string; name: string; owner_id: string; owner_name: string | null }> = await this.db.query(
      `SELECT r."id", r."name", r."owner_id", u."name" AS "owner_name" FROM "routines" r LEFT JOIN "users" u ON u."id" = r."owner_id"
       WHERE r."state" = 'active' AND (r."id" IN (
         SELECT DISTINCT c."routine_id" FROM "plugin_calls" c
         WHERE c."account_id" = $1 AND c."routine_id" IS NOT NULL AND c."created_at" > now() - make_interval(days => $2))
         OR r."triggers" @> jsonb_build_array(jsonb_build_object('kind', 'plugin', 'accountId', $1::text)))
       ORDER BY lower(r."name")`,
      [accountId, ROUTINE_NEEDS_DAYS],
    );
    return rows.map((row) => ({ id: row.id, name: row.name, owner: { userId: row.owner_id, name: row.owner_name ?? '' } }));
  }

  /**
   * Pauses the routines that need an account that is gone (default 8): `plugin_disconnected`, with
   * the Inbox item `routine_paused` for each owner.
   */
  async pauseRoutinesUsing(account: Pick<AccountRow, 'id' | 'workspace_id' | 'name'>): Promise<Array<{ id: string; name: string }>> {
    return this.pauseRoutines(account, await this.routinesUsing(account.id), 'plugin_disconnected', `Paused: ${account.name} was disconnected. Connect it again, or change the routine.`);
  }

  /**
   * Pauses routines (still active) for a reason, with an Inbox item (`routine_paused`) for each
   * owner that says `message`: disconnecting an account, or moving it where they can't use it.
   */
  async pauseRoutines(
    account: Pick<AccountRow, 'workspace_id'>,
    routines: AccountView['routinesUsing'],
    reason: 'plugin_disconnected' | 'lost_access',
    message: string,
  ): Promise<Array<{ id: string; name: string }>> {
    const paused: Array<{ id: string; name: string }> = [];
    for (const routine of routines) {
      const done = await this.db.transaction(async (manager) => {
        await lockRoutine(manager, routine.id);
        const rows: Array<{ team_id: string }> = await manager
          .query(
            `UPDATE "routines" SET "state" = 'paused', "paused_reason" = $2, "paused_at" = now(), "paused_by" = NULL, "updated_at" = now()
             WHERE "id" = $1 AND "state" = 'active' RETURNING "team_id"`,
            [routine.id, reason],
          )
          .then((result: unknown[]) => (Array.isArray(result[0]) ? (result[0] as never) : (result as never)));
        if (!rows[0]) return false;
        await recordVersion(manager, { routine: { id: routine.id, workspaceId: account.workspace_id, teamId: rows[0].team_id }, kind: 'paused', reason, by: BY_OTTERFLO });
        await manager.query(
          `INSERT INTO "routine_notices" ("workspace_id", "routine_id", "recipient_id", "reason", "message") VALUES ($1, $2, $3, $4, $5)`,
          [account.workspace_id, routine.id, routine.owner.userId, reason, message],
        );
        return true;
      });
      if (done) paused.push({ id: routine.id, name: routine.name });
    }
    return paused;
  }

  /**
   * Disconnects an account (contracts/plugins.md, "Disconnecting"): agents stop at once, the
   * connect service revokes it (a direct mailbox's passwords go), its waiting cards are canceled, the routines that
   * need it pause, and the row goes. Its actions stay, with its handle.
   */
  async disconnect(actor: Actor, accountId: string): Promise<{ pausedRoutines: Array<{ id: string; name: string }> }> {
    const account = await this.row(accountId);
    if (!account) throw notFound('Account not found.');
    const membership = await this.access.membership(actor, account.workspace_id).catch(() => {
      throw notFound('Account not found.');
    });
    const reach = await this.personReach(account.workspace_id, actor.userId, membership.role);
    const entries = (await this.entries([account.id])).get(account.id) ?? [];
    const visible = seesWhole(account, entries, reach) || (account.owner_kind === 'person' && reach.role !== 'member');
    if (!visible) throw notFound('Account not found.');
    if (!this.manages(account, reach) && reach.role === 'member') throw forbidden('Only owners and admins can disconnect the workspace’s accounts.');
    return this.remove(account);
  }

  /** Removes an account for whatever reason (its person left, its link ended): no access checks. */
  async remove(account: AccountRow): Promise<{ pausedRoutines: Array<{ id: string; name: string }> }> {
    const pausedRoutines = await this.pauseRoutinesUsing(account);
    if (account.via === 'cloud' && account.status !== 'disconnected' && !(await this.connect.block())) {
      await this.connect.client.disconnect(account.workspace_id, account.id).catch((error: unknown) => {
        this.logger.warn(`Account ${account.id}: the connect service didn't disconnect it: ${error instanceof CloudError ? error.code : String(error)}`);
      });
    }
    await this.cancelWaiting(account.id, 'The account was disconnected, so this no longer applies.');
    await this.db.query(`DELETE FROM "plugin_accounts" WHERE "id" = $1`, [account.id]);
    await this.agentFiles.touch(account.workspace_id, account.owner_user_id ? [account.owner_user_id] : 'everyone', 'plugin_disconnected');
    return { pausedRoutines };
  }

  /** Cancels an account's pending write cards for some people only (their calls never run): how many. */
  async cancelWaitingFor(accountId: string, userIds: readonly string[], why: string): Promise<number> {
    if (!userIds.length) return 0;
    const rows: Array<{ id: string }> = await this.db.query(
      `UPDATE "approvals" SET "status" = 'canceled', "decided_at" = now(), "message" = $3
       WHERE "status" = 'pending' AND "plugin" IS NOT NULL AND "plugin"->'account'->>'id' = $1 AND "requested_for" = ANY($2::uuid[]) RETURNING "id"`,
      [accountId, userIds, why],
    ).then((out: unknown) => (Array.isArray(out) && Array.isArray(out[0]) ? (out[0] as Array<{ id: string }>) : (out as Array<{ id: string }>)));
    await this.db.query(`UPDATE "plugin_calls" SET "outcome" = 'canceled', "finished_at" = now() WHERE "account_id" = $1 AND "outcome" = 'waiting' AND "user_id" = ANY($2::uuid[])`, [accountId, userIds]);
    return rows.length;
  }

  /** Cancels an account's pending write cards (their calls never run). */
  async cancelWaiting(accountId: string, why: string): Promise<void> {
    await this.db.query(
      `UPDATE "approvals" SET "status" = 'canceled', "decided_at" = now(), "message" = $2
       WHERE "status" = 'pending' AND "plugin" IS NOT NULL AND "plugin"->'account'->>'id' = $1`,
      [accountId, why],
    );
    await this.db.query(`UPDATE "plugin_calls" SET "outcome" = 'canceled', "finished_at" = now() WHERE "account_id" = $1 AND "outcome" = 'waiting'`, [accountId]);
  }

  /**
   * An account the connect service no longer has (revoked there, or the server unlinked):
   * `disconnected`, its routines paused, its waiting cards canceled. The row stays, so people see
   * what happened.
   */
  async markDisconnected(account: AccountRow, message: string): Promise<void> {
    if (account.status === 'disconnected') return;
    await this.setStatus(account.id, 'disconnected', message);
    await this.agentFiles.touch(account.workspace_id, account.owner_user_id ? [account.owner_user_id] : 'everyone', 'plugin_disconnected');
    await this.cancelWaiting(account.id, 'The account was disconnected, so this no longer applies.');
    await this.pauseRoutinesUsing(account);
  }

  /**
   * Every account through the connect service, in every workspace, when the server's link to
   * Otterflo Cloud ends (unlinked, revoked, or linked again to another instance).
   */
  async cloudLinkEnded(message: string): Promise<number> {
    const rows: AccountRow[] = await this.db.query(`SELECT ${ACCOUNT_COLUMNS} FROM ${ACCOUNT_FROM} WHERE a."via" = 'cloud' AND a."status" <> 'disconnected'`);
    for (const account of rows) await this.markDisconnected(account, message);
    return rows.length;
  }

  /** Accounts of people who left their workspace: disconnected with them ("Accounts"). */
  async sweepLeavers(): Promise<number> {
    const rows: AccountRow[] = await this.db.query(
      `SELECT ${ACCOUNT_COLUMNS} FROM ${ACCOUNT_FROM}
       WHERE a."owner_kind" = 'person' AND NOT EXISTS (SELECT 1 FROM "workspace_members" m WHERE m."workspace_id" = a."workspace_id" AND m."user_id" = a."owner_user_id")
       LIMIT 200`,
    );
    for (const account of rows) await this.remove(account);
    return rows.length;
  }
}
