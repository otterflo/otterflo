import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { conflict, forbidden, invalid, notFound, rateLimited, unavailable } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { deriveSecretKek, openSecretValue, sealSecretValue } from '../../secrets/lib/secret-crypto.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { customIdFor, hashState, newState, STATE_PATTERN } from '../lib/plugin-keys.js';
import { type PaConnectedApp, PrimaryApiError } from '../lib/primaryapi-client.js';
import type { FlowStatus } from '../entities/plugin-connect-flow.entity.js';
import { MailClientService, mailOf, parseMailForm } from './mail-client.service.js';
import { type AccountView, PluginAccountsService, providerName } from './plugin-accounts.service.js';
import { PrimaryApiService } from './primaryapi.service.js';

/** A flow lasts this long, then ends `expired` and its invite is revoked. */
const FLOW_MINUTES = 30;
/** Mailbox checks a person may run a minute. */
const MAIL_CHECKS_PER_MINUTE = 10;

export interface ConnectFlowView {
  id: string;
  provider: string;
  owner: 'me' | 'workspace';
  status: FlowStatus;
  url: string | null;
  expiresAt: string;
  account: { id: string } | null;
  refreshed: boolean;
  error: { code: string; message: string } | null;
}

interface FlowRow {
  id: string;
  workspace_id: string;
  user_id: string;
  provider: string;
  owner_kind: 'workspace' | 'person';
  account_id: string;
  reconnect: boolean;
  used_by: Array<{ teamId: string; subpath: string | null }>;
  invite_id: string | null;
  continue_url_sealed: string | null;
  status: FlowStatus;
  error_code: string | null;
  error_message: string | null;
  result_account_id: string | null;
  refreshed: boolean;
  expires_at: Date;
}

/** Plain sentences for PrimaryAPI's connect errors (contracts/plugins.md, "ConnectFlow"). */
const ERROR_MESSAGES: Record<string, string> = {
  access_denied: 'You said no at the provider, so nothing was connected. Try again when you are ready.',
  session_mismatch: 'The sign-in came back in another browser. Try again in this one.',
  exchange_failed: "The provider didn't finish the sign-in. Try again.",
  invite_unavailable: 'This sign-in link was used or has expired. Try again.',
  rate_limited: 'Too many sign-ins at once. Try again in a minute.',
  not_available: "This kind of account can't be connected right now.",
  state_expired: 'The sign-in took too long. Try again.',
  internal_error: 'Something went wrong at PrimaryAPI. Try again.',
  not_confirmed: "PrimaryAPI didn't confirm the connection, so nothing was saved. Try again.",
};

/** What a new account is bound to, or why it can't be. */
type Binding =
  | { kind: 'new' }
  | { kind: 'same'; accountId: string }
  | { kind: 'refused'; code: 'bound_in_workspace' | 'bound_elsewhere' | 'wrong_account'; message: string; restore: { accountId: string; customId: string } | null };

/**
 * Connecting app accounts (contracts/plugins.md, "Connecting an account"): through PrimaryAPI's
 * invites (a new tab to the provider and back), with a pasted key, or an IMAP form; reconnecting;
 * and binding each PrimaryAPI connected app to one Otterflo account.
 */
@Injectable()
export class ConnectFlowsService {
  private readonly logger = new Logger(ConnectFlowsService.name);
  private readonly kek: Buffer;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly primaryapi: PrimaryApiService,
    private readonly accounts: PluginAccountsService,
    private readonly mail: MailClientService,
    private readonly redis: RedisService,
    @InjectEnv() private readonly env: Env,
  ) {
    this.kek = deriveSecretKek(env.BETTER_AUTH_SECRET);
  }

  /** Who may add an account of this owner: anyone their own, owners and admins the workspace's (default 1). */
  private async adder(actor: Actor, workspaceId: string, owner: unknown, usedBy: unknown) {
    if (actor.apiKey) throw forbidden('Connecting an account needs a person signed in, in a browser: not an API key.');
    const membership = await this.access.membership(actor, workspaceId);
    if (owner !== 'me' && owner !== 'workspace') throw invalid('owner is "me" or "workspace".', { field: 'owner' });
    if (owner === 'workspace' && membership.role === 'member') throw forbidden('Only owners and admins add the workspace’s accounts. Connect it as yours instead.');
    if (owner === 'me' && usedBy !== undefined && usedBy !== null) throw invalid('Your own account is used only by runs for you: leave out usedBy.', { field: 'usedBy' });
    const entries = owner === 'workspace' ? await this.accounts.parseUsedBy(workspaceId, usedBy) : [];
    return { membership, ownerKind: (owner === 'workspace' ? 'workspace' : 'person') as 'workspace' | 'person', entries };
  }

  /** PrimaryAPI's providers this workspace can connect a given way (the catalog's rule). */
  private async provider(provider: unknown, method: 'oauth2' | 'api_key'): Promise<string> {
    if (typeof provider !== 'string' || !/^[a-z0-9-]{1,40}$/.test(provider) || provider === 'github' || provider === 'imap') {
      throw invalid('Pick a provider the catalog offers.', { field: 'provider' });
    }
    const client = this.primaryapi.client;
    const providers = client ? await client.providers(null).catch(() => null) : null;
    if (!providers) throw unavailable("PrimaryAPI can't be reached right now. Try again shortly.");
    const found = providers.find((candidate) => candidate.id === provider);
    if (!found || !found.authMethods.includes(method)) {
      throw invalid(method === 'api_key' ? `${providerName(provider)} doesn't connect with a key.` : `${providerName(provider)} can't be connected here.`, { field: 'provider' });
    }
    return provider;
  }

  // --- through PrimaryAPI's invites -----------------------------------------------------------

  async start(actor: Actor, workspaceId: string, input: { provider?: unknown; owner?: unknown; usedBy?: unknown }): Promise<ConnectFlowView> {
    const { ownerKind, entries } = await this.adder(actor, workspaceId, input.owner, input.usedBy);
    const provider = await this.provider(input.provider, 'oauth2');
    return this.open({ workspaceId, userId: actor.userId, provider, ownerKind, accountId: randomUUID(), reconnect: false, usedBy: entries });
  }

  async reconnect(actor: Actor, accountId: string): Promise<ConnectFlowView> {
    if (actor.apiKey) throw forbidden('Reconnecting needs a person signed in, in a browser: not an API key.');
    const { account, reach } = await this.accounts.readable(actor, accountId);
    const manages = account.owner_kind === 'person' ? account.owner_user_id === actor.userId : reach.role !== 'member';
    if (!manages) throw forbidden(account.owner_kind === 'person' ? 'Only its person can reconnect this account.' : 'Only owners and admins can reconnect the workspace’s accounts.');
    if (account.via === 'direct') throw invalid('A mailbox on this server reconnects with a new password: send password.', { field: 'password' });
    return this.open({
      workspaceId: account.workspace_id,
      userId: actor.userId,
      provider: account.provider,
      ownerKind: account.owner_kind,
      accountId: account.id,
      reconnect: true,
      usedBy: [],
    });
  }

  private async open(input: {
    workspaceId: string;
    userId: string;
    provider: string;
    ownerKind: 'workspace' | 'person';
    accountId: string;
    reconnect: boolean;
    usedBy: Array<{ teamId: string; subpath: string | null }>;
  }): Promise<ConnectFlowView> {
    const { client, key } = await this.primaryapi.require(input.workspaceId);
    const state = newState();
    let invite;
    try {
      invite = await client.createInvite(key, input.provider, {
        customId: customIdFor(input.workspaceId, input.ownerKind, input.accountId),
        redirectUrl: `${this.env.API_PUBLIC_URL}/v1/plugins/connect/return/${state}`,
        expiresInDays: 1,
      });
    } catch (error) {
      throw this.refusal(error, input.workspaceId);
    }
    if (!invite.continueUrl) throw unavailable("PrimaryAPI didn't give a sign-in address. Try again shortly.");
    const id = randomUUID();
    await this.db.query(
      `INSERT INTO "plugin_connect_flows" ("id", "workspace_id", "user_id", "provider", "owner_kind", "account_id", "reconnect", "used_by", "invite_id", "continue_url_sealed", "state_hash", "expires_at")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now() + make_interval(mins => $12))`,
      [
        id,
        input.workspaceId,
        input.userId,
        input.provider,
        input.ownerKind,
        input.accountId,
        input.reconnect,
        JSON.stringify(input.usedBy),
        invite.id,
        sealSecretValue(invite.continueUrl, this.kek, `plugin-flow:${id}`),
        hashState(state),
        FLOW_MINUTES,
      ],
    );
    return this.viewOf((await this.flowRow(id))!);
  }

  private async flowRow(id: string, manager: EntityManager = this.db.manager, lock = false): Promise<FlowRow | null> {
    if (!isUuid(id)) return null;
    const rows: FlowRow[] = await manager.query(`SELECT * FROM "plugin_connect_flows" WHERE "id" = $1${lock ? ' FOR UPDATE' : ''}`, [id]);
    return rows[0] ?? null;
  }

  private viewOf(flow: FlowRow): ConnectFlowView {
    let url: string | null = null;
    if (flow.status === 'pending' && flow.continue_url_sealed) {
      try {
        url = openSecretValue(flow.continue_url_sealed, this.kek, `plugin-flow:${flow.id}`);
      } catch {
        url = null;
      }
    }
    return {
      id: flow.id,
      provider: flow.provider,
      owner: flow.owner_kind === 'workspace' ? 'workspace' : 'me',
      status: flow.status,
      url,
      expiresAt: new Date(flow.expires_at).toISOString(),
      account: flow.result_account_id ? { id: flow.result_account_id } : null,
      refreshed: flow.refreshed,
      error: flow.error_code ? { code: flow.error_code, message: flow.error_message ?? ERROR_MESSAGES[flow.error_code] ?? 'Something went wrong. Try again.' } : null,
    };
  }

  /** A flow, for its person only (404 for anyone else). An unanswered one past its time ends `expired`. */
  async get(actor: Actor, flowId: string): Promise<ConnectFlowView> {
    let flow = await this.flowRow(flowId);
    if (!flow || flow.user_id !== actor.userId || actor.apiKey) throw notFound('Connect flow not found.');
    if (flow.status === 'pending' && new Date(flow.expires_at).getTime() <= Date.now()) {
      await this.finish(flow, 'expired', {});
      flow = (await this.flowRow(flowId))!;
    }
    return this.viewOf(flow);
  }

  async cancel(actor: Actor, flowId: string): Promise<void> {
    const flow = await this.flowRow(flowId);
    if (!flow || flow.user_id !== actor.userId || actor.apiKey) throw notFound('Connect flow not found.');
    if (flow.status === 'pending') await this.finish(flow, 'canceled', {});
  }

  /** Ends a pending flow; anything but `connected` revokes its invite at PrimaryAPI. */
  private async finish(
    flow: FlowRow,
    status: Exclude<FlowStatus, 'pending'>,
    result: { accountId?: string; refreshed?: boolean; code?: string; message?: string },
    manager: EntityManager = this.db.manager,
  ): Promise<void> {
    await manager.query(
      `UPDATE "plugin_connect_flows" SET "status" = $2, "result_account_id" = $3, "refreshed" = $4, "error_code" = $5, "error_message" = $6, "finished_at" = now()
       WHERE "id" = $1 AND "status" = 'pending'`,
      [flow.id, status, result.accountId ?? null, result.refreshed ?? false, result.code ?? null, result.message ?? null],
    );
    if (status !== 'connected' && flow.invite_id) {
      const key = await this.primaryapi.keyFor(flow.workspace_id);
      if (key) await this.primaryapi.client?.revokeInvite(key, flow.invite_id).catch(() => undefined);
    }
  }

  /**
   * The browser comes back from PrimaryAPI (`GET /v1/plugins/connect/return/:state`). The state is
   * the only authority, and the query is never trusted: the connected app is read from PrimaryAPI.
   * Answers where the browser goes next; null for a state that names no flow (404).
   */
  async return(state: string, query: Record<string, unknown>): Promise<string | null> {
    if (!STATE_PATTERN.test(state)) return null;
    const rows: FlowRow[] = await this.db.query(`SELECT * FROM "plugin_connect_flows" WHERE "state_hash" = $1`, [hashState(state)]);
    let flow = rows[0];
    if (!flow) return null;
    if (flow.status === 'pending') {
      if (new Date(flow.expires_at).getTime() <= Date.now()) {
        await this.finish(flow, 'expired', {});
      } else if (query.status === 'connected' && typeof query.connection_id === 'string') {
        await this.complete(flow.id, query.connection_id.slice(0, 200));
      } else {
        const code = typeof query.error === 'string' && /^[a-z_]{1,40}$/.test(query.error) ? query.error : 'internal_error';
        await this.finish(flow, 'failed', { code, message: ERROR_MESSAGES[code] ?? ERROR_MESSAGES.internal_error });
      }
      flow = (await this.flowRow(flow.id))!;
    }
    const url = new URL(`${this.env.WEB_URL}/plugins/connected`);
    url.searchParams.set('flow', flow.id);
    url.searchParams.set('status', flow.status);
    return url.toString();
  }

  /** A `connected_app.connected` event for a flow's invite: completes it as its return would. */
  async completeByInvite(inviteId: string, connectedAppId: string): Promise<boolean> {
    const rows: Array<{ id: string }> = await this.db.query(`SELECT "id" FROM "plugin_connect_flows" WHERE "invite_id" = $1 AND "status" = 'pending'`, [inviteId]);
    if (!rows[0]) return false;
    await this.complete(rows[0].id, connectedAppId);
    return true;
  }

  /** Binds the connected app PrimaryAPI made for a flow to its account, once. */
  private async complete(flowId: string, connectedAppId: string): Promise<void> {
    const flow = await this.flowRow(flowId);
    if (!flow || flow.status !== 'pending') return;
    const key = await this.primaryapi.keyFor(flow.workspace_id);
    const client = this.primaryapi.client;
    if (!key || !client) {
      await this.finish(flow, 'failed', { code: 'not_confirmed', message: ERROR_MESSAGES.not_confirmed });
      return;
    }
    let app: PaConnectedApp | null;
    try {
      app = await client.connectedApp(key, connectedAppId);
    } catch {
      app = null;
    }
    if (!app || app.inviteId !== flow.invite_id || app.provider !== flow.provider) {
      await this.finish(flow, 'failed', { code: 'not_confirmed', message: ERROR_MESSAGES.not_confirmed });
      return;
    }
    const expected = customIdFor(flow.workspace_id, flow.owner_kind, flow.account_id);
    const binding = await this.bindingOf(flow.workspace_id, flow.owner_kind, flow.user_id, app, flow.reconnect ? flow.account_id : null);
    if (binding.kind === 'refused') {
      if (binding.restore) await client.setCustomId(key, app.id, binding.restore.customId).catch(() => undefined);
      else if (binding.code === 'wrong_account') await client.revokeConnectedApp(key, app.id).catch(() => undefined);
      await this.finish(flow, 'failed', { code: binding.code, message: binding.message });
      return;
    }
    const accountId = binding.kind === 'same' ? binding.accountId : flow.account_id;
    const customId = binding.kind === 'same' ? await this.customIdOf(binding.accountId) : expected;
    if (customId && app.customId !== customId) await client.setCustomId(key, app.id, customId).catch(() => undefined);
    await this.db.transaction(async (manager) => {
      const locked = await this.flowRow(flow.id, manager, true);
      if (!locked || locked.status !== 'pending') return;
      if (binding.kind === 'same') {
        await this.refresh(manager, binding.accountId, app);
      } else {
        await this.insert(manager, {
          id: accountId,
          workspaceId: flow.workspace_id,
          provider: flow.provider,
          via: 'primaryapi',
          ownerKind: flow.owner_kind,
          ownerUserId: flow.owner_kind === 'person' ? flow.user_id : null,
          app,
          createdBy: flow.user_id,
          usedBy: flow.used_by,
        });
      }
      await this.finish(locked, 'connected', { accountId, refreshed: binding.kind === 'same' }, manager);
    });
  }

  private async customIdOf(accountId: string): Promise<string | null> {
    const account = await this.accounts.row(accountId);
    return account ? customIdFor(account.workspace_id, account.owner_kind, account.id) : null;
  }

  /**
   * One connected app is one Otterflo account at a time ("Connected elsewhere"): the same account
   * by the same owner here is refreshed; anything else is refused, and the other account's customId
   * goes back. A reconnect must come back with its own connected app.
   */
  private async bindingOf(workspaceId: string, ownerKind: 'workspace' | 'person', userId: string, app: PaConnectedApp, reconnectOf: string | null): Promise<Binding> {
    const holders: Array<{ id: string; workspace_id: string; owner_kind: 'workspace' | 'person'; owner_user_id: string | null; handle: string; connected_app_id: string | null }> =
      await this.db.query(`SELECT "id", "workspace_id", "owner_kind", "owner_user_id", "handle", "connected_app_id" FROM "plugin_accounts" WHERE "connected_app_id" = $1`, [app.id]);
    const holder = holders[0];
    if (reconnectOf) {
      const account = await this.accounts.row(reconnectOf);
      if (account && account.connected_app_id === app.id) return { kind: 'same', accountId: account.id };
      return {
        kind: 'refused',
        code: 'wrong_account',
        message: `You signed in as ${app.label}, not ${account?.handle ?? 'the account to reconnect'}. Reconnect with ${account?.handle ?? 'that account'}, or connect ${app.label} as a new account.`,
        restore: holder ? { accountId: holder.id, customId: customIdFor(holder.workspace_id, holder.owner_kind, holder.id) } : null,
      };
    }
    if (!holder) return { kind: 'new' };
    const restore = { accountId: holder.id, customId: customIdFor(holder.workspace_id, holder.owner_kind, holder.id) };
    if (holder.workspace_id === workspaceId && holder.owner_kind === ownerKind && (ownerKind === 'workspace' || holder.owner_user_id === userId)) {
      return { kind: 'same', accountId: holder.id };
    }
    if (holder.workspace_id === workspaceId) {
      return {
        kind: 'refused',
        code: 'bound_in_workspace',
        message: `${holder.handle} is already connected here as ${holder.owner_kind === 'workspace' ? 'the workspace’s account' : 'someone’s own account'}.`,
        restore,
      };
    }
    return { kind: 'refused', code: 'bound_elsewhere', message: `This ${providerName(app.provider)} account is connected in another Otterflo workspace. Remove it there first.`, restore };
  }

  private async refresh(manager: EntityManager, accountId: string, app: PaConnectedApp): Promise<void> {
    await manager.query(
      `UPDATE "plugin_accounts" SET "status" = $2, "status_message" = NULL, "handle" = $3, "account_kind" = COALESCE($4, "account_kind"), "connected_at" = now(), "updated_at" = now() WHERE "id" = $1`,
      [accountId, app.status === 'needs_reauth' ? 'needs_reconnect' : 'connected', app.label || 'account', app.accountKind],
    );
  }

  private async insert(
    manager: EntityManager,
    input: {
      id: string;
      workspaceId: string;
      provider: string;
      via: 'primaryapi' | 'direct';
      ownerKind: 'workspace' | 'person';
      ownerUserId: string | null;
      app: PaConnectedApp | null;
      handle?: string;
      mail?: unknown;
      passwordSealed?: string | null;
      smtpPasswordSealed?: string | null;
      createdBy: string;
      usedBy: ReadonlyArray<{ teamId: string; subpath: string | null }>;
    },
  ): Promise<void> {
    await manager.query(
      `INSERT INTO "plugin_accounts" ("id", "workspace_id", "provider", "via", "owner_kind", "owner_user_id", "connected_app_id", "handle", "account_kind", "status", "mail", "password_sealed", "smtp_password_sealed", "created_by", "updated_by")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $14)`,
      [
        input.id,
        input.workspaceId,
        input.provider,
        input.via,
        input.ownerKind,
        input.ownerUserId,
        input.app?.id ?? null,
        input.app?.label || input.handle || 'account',
        input.app?.accountKind ?? (input.provider === 'imap' ? 'mailbox' : null),
        input.app?.status === 'needs_reauth' ? 'needs_reconnect' : 'connected',
        input.mail === undefined ? null : JSON.stringify(input.mail),
        input.passwordSealed ?? null,
        input.smtpPasswordSealed ?? null,
        input.createdBy,
      ],
    );
    if (input.ownerKind === 'workspace') await this.accounts.replaceUsedBy(manager, input.id, input.usedBy);
  }

  /** Saves a connected app PrimaryAPI made at once (a key, a mailbox), or refuses it as a flow would. */
  private async bindNow(
    actor: Actor,
    workspaceId: string,
    ownerKind: 'workspace' | 'person',
    accountId: string,
    usedBy: ReadonlyArray<{ teamId: string; subpath: string | null }>,
    app: PaConnectedApp,
  ): Promise<string> {
    const { client, key } = await this.primaryapi.require(workspaceId);
    const binding = await this.bindingOf(workspaceId, ownerKind, actor.userId, app, null);
    if (binding.kind === 'refused') {
      if (binding.restore) await client.setCustomId(key, app.id, binding.restore.customId).catch(() => undefined);
      throw conflict(binding.message, { reason: binding.code });
    }
    if (binding.kind === 'same') {
      await this.refresh(this.db.manager, binding.accountId, app);
      return binding.accountId;
    }
    await this.db.transaction((manager) =>
      this.insert(manager, { id: accountId, workspaceId, provider: app.provider, via: 'primaryapi', ownerKind, ownerUserId: ownerKind === 'person' ? actor.userId : null, app, createdBy: actor.userId, usedBy }),
    );
    return accountId;
  }

  /** "With a key": providers PrimaryAPI connects with a pasted key (Stripe's restricted keys). */
  async connectWithKey(actor: Actor, workspaceId: string, input: { provider?: unknown; owner?: unknown; usedBy?: unknown; apiKey?: unknown }): Promise<AccountView> {
    const { ownerKind, entries } = await this.adder(actor, workspaceId, input.owner, input.usedBy);
    const provider = await this.provider(input.provider, 'api_key');
    if (typeof input.apiKey !== 'string' || !/^[\x21-\x7E]{16,512}$/.test(input.apiKey.trim())) throw invalid('Paste the whole key: it has no spaces.', { field: 'apiKey' });
    const { client, key } = await this.primaryapi.require(workspaceId);
    const accountId = randomUUID();
    let app: PaConnectedApp;
    try {
      app = await client.connectWithKey(key, provider, { apiKey: input.apiKey.trim(), customId: customIdFor(workspaceId, ownerKind, accountId) });
    } catch (error) {
      throw this.refusal(error, workspaceId);
    }
    const id = await this.bindNow(actor, workspaceId, ownerKind, accountId, entries, app);
    return this.accounts.get(actor, id);
  }

  // --- IMAP (W123) ----------------------------------------------------------------------------

  private async mailLimit(userId: string): Promise<void> {
    const key = `otterflo:plugins:mail-checks:${userId}:${Math.floor(Date.now() / 60_000)}`;
    const count = await this.redis.client
      .multi()
      .incr(key)
      .expire(key, 90)
      .exec()
      .then((replies) => Number(replies?.[0]?.[1] ?? 0))
      .catch(() => 0);
    if (count > MAIL_CHECKS_PER_MINUTE) throw rateLimited('That is a lot of mailbox checks. Wait a minute, then try again.');
  }

  /**
   * `POST …/plugins/accounts/imap`: checks a mailbox (`dryRun`) or connects it, on this server's
   * own client (`IMAP_PLUGIN=direct`) or through PrimaryAPI (`primaryapi`).
   */
  async connectMailbox(
    actor: Actor,
    workspaceId: string,
    body: Record<string, unknown>,
  ): Promise<{ dryRun: true; ok: boolean; checks: unknown[] } | AccountView> {
    const { ownerKind, entries } = await this.adder(actor, workspaceId, body.owner, body.usedBy);
    const form = parseMailForm(body);
    const dryRun = body.dryRun === true;
    if (this.env.IMAP_PLUGIN === 'off') throw conflict('This server connects no IMAP mailboxes.');
    await this.mailLimit(actor.userId);
    const accountId = randomUUID();

    if (!this.mail.direct) {
      const { client, key } = await this.primaryapi.require(workspaceId);
      let result;
      try {
        result = await client.connectWithCredentials(key, { ...form, customId: customIdFor(workspaceId, ownerKind, accountId), dryRun });
      } catch (error) {
        throw this.refusal(error, workspaceId);
      }
      if (result.dryRun) {
        if (dryRun) return { dryRun: true, ok: result.ok, checks: result.checks };
        throw invalid(result.checks.find((check) => check.problem)?.problem ?? 'The mailbox check failed.', { reason: result.reason, checks: result.checks });
      }
      const id = await this.bindNow(actor, workspaceId, ownerKind, accountId, entries, result.connectedApp);
      return this.accounts.get(actor, id);
    }

    const check = await this.mail.client!.check({ ...form });
    if (dryRun) return { dryRun: true, ok: check.ok, checks: check.checks };
    if (!check.ok) throw invalid(check.checks.find((step) => step.problem)?.problem ?? 'The mailbox check failed.', { reason: check.reason, checks: check.checks });
    // The same mailbox by the same owner is refreshed, not added twice.
    const same: Array<{ id: string }> = await this.db.query(
      `SELECT "id" FROM "plugin_accounts" WHERE "workspace_id" = $1 AND "via" = 'direct' AND lower("handle") = lower($2) AND "owner_kind" = $3 AND ("owner_user_id" IS NOT DISTINCT FROM $4)`,
      [workspaceId, form.email, ownerKind, ownerKind === 'person' ? actor.userId : null],
    );
    const id = same[0]?.id ?? accountId;
    const sealed = this.mail.seal(id, 'mail-password', form.password);
    const smtpSealed = form.smtp?.password ? this.mail.seal(id, 'smtp-password', form.smtp.password) : null;
    if (same[0]) {
      await this.db.query(
        `UPDATE "plugin_accounts" SET "mail" = $2, "password_sealed" = $3, "smtp_password_sealed" = $4, "status" = 'connected', "status_message" = NULL, "connected_at" = now(), "updated_by" = $5, "updated_at" = now() WHERE "id" = $1`,
        [id, JSON.stringify(mailOf(form)), sealed, smtpSealed, actor.userId],
      );
    } else {
      await this.db.transaction((manager) =>
        this.insert(manager, {
          id,
          workspaceId,
          provider: 'imap',
          via: 'direct',
          ownerKind,
          ownerUserId: ownerKind === 'person' ? actor.userId : null,
          app: null,
          handle: form.email,
          mail: mailOf(form),
          passwordSealed: sealed,
          smtpPasswordSealed: smtpSealed,
          createdBy: actor.userId,
          usedBy: entries,
        }),
      );
    }
    return this.accounts.get(actor, id);
  }

  /** A direct mailbox's new password or hosts (PATCH), checked first. */
  async updateMailbox(actor: Actor, accountId: string, input: { password?: unknown; mail?: unknown }): Promise<void> {
    const { account, reach } = await this.accounts.readable(actor, accountId);
    const manages = account.owner_kind === 'person' ? account.owner_user_id === actor.userId : reach.role !== 'member';
    if (!manages) throw forbidden('Only who manages this mailbox can change its login.');
    if (account.via !== 'direct' || !this.mail.direct) throw invalid('Only a mailbox on this server has a password here.', { field: 'password' });
    const current = this.mail.login(account);
    const change = (input.mail ?? {}) as Record<string, unknown>;
    const form = parseMailForm({
      email: current.email,
      displayName: change.displayName === undefined ? current.displayName : change.displayName,
      password: input.password === undefined ? current.password : input.password,
      imap: change.imap ?? current.imap,
      smtp: change.smtp === undefined ? current.smtp : change.smtp,
    });
    await this.mailLimit(actor.userId);
    const check = await this.mail.client!.check(form);
    if (!check.ok) throw invalid(check.checks.find((step) => step.problem)?.problem ?? 'The mailbox check failed.', { reason: check.reason, checks: check.checks });
    await this.db.query(
      `UPDATE "plugin_accounts" SET "mail" = $2, "password_sealed" = $3, "smtp_password_sealed" = $4, "status" = 'connected', "status_message" = NULL, "updated_by" = $5, "updated_at" = now() WHERE "id" = $1`,
      [account.id, JSON.stringify(mailOf(form)), this.mail.seal(account.id, 'mail-password', form.password), form.smtp?.password ? this.mail.seal(account.id, 'smtp-password', form.smtp.password) : null, actor.userId],
    );
  }

  /** Test again on a saved direct mailbox (W123). */
  async testMailbox(actor: Actor, accountId: string): Promise<{ ok: boolean; checks: unknown[] }> {
    const { account } = await this.accounts.readable(actor, accountId);
    if (account.via !== 'direct' || !this.mail.direct) throw invalid('Only a mailbox on this server is tested here.');
    await this.mailLimit(actor.userId);
    const check = await this.mail.client!.check(this.mail.login(account));
    if (!check.ok && (check.reason === 'imap_auth_failed' || check.reason === 'app_password_required')) {
      await this.accounts.setStatus(account.id, 'needs_reconnect', check.checks.find((step) => step.problem)?.problem ?? null);
    }
    return { ok: check.ok, checks: check.checks };
  }

  /** A `connected_app.invite_expired` event: the flow that made the invite ends `expired`. */
  async expireInvite(inviteId: string): Promise<number> {
    const rows: FlowRow[] = await this.db.query(`SELECT * FROM "plugin_connect_flows" WHERE "invite_id" = $1 AND "status" = 'pending'`, [inviteId]);
    for (const flow of rows) await this.finish(flow, 'expired', {});
    return rows.length;
  }

  /** Puts an account's own customId back at PrimaryAPI (another connect took it). */
  async restoreCustomId(account: { id: string; workspace_id: string; owner_kind: 'workspace' | 'person'; connected_app_id: string | null }): Promise<void> {
    const key = await this.primaryapi.keyFor(account.workspace_id);
    if (!key || !account.connected_app_id || !this.primaryapi.client) return;
    await this.primaryapi.client.setCustomId(key, account.connected_app_id, customIdFor(account.workspace_id, account.owner_kind, account.id)).catch(() => undefined);
  }

  /** Flows past their time end `expired` (the hourly sweep). */
  async expireFlows(): Promise<number> {
    const rows: FlowRow[] = await this.db.query(`SELECT * FROM "plugin_connect_flows" WHERE "status" = 'pending' AND "expires_at" <= now() LIMIT 200`);
    for (const flow of rows) await this.finish(flow, 'expired', {});
    return rows.length;
  }

  /** PrimaryAPI's refusal as Otterflo's error. */
  private refusal(error: unknown, workspaceId: string): Error {
    if (!(error instanceof PrimaryApiError)) return error instanceof Error ? error : new Error(String(error));
    if (error.status === 401) {
      void this.primaryapi.noteKeyStatus(workspaceId, 'key_refused');
      return conflict('PrimaryAPI refused this workspace’s key. An owner can add a new one in Settings › Plugins.');
    }
    if (error.status === 403) return conflict('This PrimaryAPI key can’t connect accounts: it needs full access and Connected apps turned on.');
    if (error.status === 0 || error.status >= 500) return unavailable("PrimaryAPI can't be reached right now. Try again shortly.");
    if (error.status === 429) return rateLimited('PrimaryAPI asks to slow down. Try again in a minute.');
    if (error.status === 409) return conflict(error.message);
    return invalid(error.message, { reason: (error.details?.reason as string | undefined) ?? error.code });
  }
}
