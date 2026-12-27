import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { AgentFilesNotifier } from '../../agent-files/services/agent-files-notifier.service.js';
import type { Actor } from '../../auth/lib/actor.js';
import { requireSignedIn } from '../../auth/lib/looser.js';
import { CloudError } from '../../cloud/lib/cloud-wire.js';
import { AppError, conflict, forbidden, invalid, notFound, rateLimited, unavailable } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { type ConnectAccount, type RequestedBy, requestedByOf } from '../lib/connect-client.js';
import { hashState, newState, STATE_PATTERN } from '../lib/plugin-keys.js';
import type { FlowStatus } from '../entities/plugin-connect-flow.entity.js';
import { BLOCK_MESSAGES, ConnectService } from './connect.service.js';
import { MailClientService, mailOf, parseMailForm } from './mail-client.service.js';
import { type AccountView, isNameClash, nameTaken, PluginAccountsService, providerName } from './plugin-accounts.service.js';
import { nameKey, parseAccountName } from '../lib/account-names.js';
import { namesOtherServers } from '../lib/rule-changes.js';
import { Keyring, type Sealer } from '../../encryption/lib/keyring.js';
import { PluginPolicyService } from '../../plugin-policy/services/plugin-policy.service.js';

/** A flow lasts this long, then ends `expired` and its session is ended. */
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
  error: FlowError | null;
}

/**
 * Why a flow failed, for its dialog's ending (W151): `signedInAs` is the provider account the
 * person signed in as (`bound_in_workspace`, `wrong_account`), `expected` the one a reconnect is
 * for (`wrong_account`), and `account` the account of this workspace that already holds it
 * (`bound_in_workspace`), when its person may open it.
 */
export interface FlowError {
  code: string;
  message: string;
  signedInAs?: string | null;
  expected?: string | null;
  account?: { id: string; handle: string; owner: { kind: 'workspace' } | { kind: 'person'; userId: string; name: string } } | null;
  /** `admin_consent_required`: the link the organization's admin opens to approve Otterflo's app. */
  adminConsentUrl?: string | null;
}

/** What a failed session said about the accounts involved, kept with the flow. */
interface ErrorDetails {
  accountId?: string;
  handle?: string;
  /** The session's "ask your admin" link, with `admin_consent_required`. */
  adminConsentUrl?: string;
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
  /** The name its person gave the new account; null: the default. */
  name: string | null;
  session_id: string | null;
  continue_url_sealed: string | null;
  status: FlowStatus;
  error_code: string | null;
  error_message: string | null;
  error_details: ErrorDetails | null;
  result_account_id: string | null;
  refreshed: boolean;
  expires_at: Date;
}

/** Plain sentences for the connect service's codes and Otterflo's (contracts/plugins.md, "ConnectFlow"). */
const ERROR_MESSAGES: Record<string, string> = {
  access_denied: 'You said no at the provider, so nothing was connected. Try again when you are ready.',
  exchange_failed: "The provider didn't finish the sign-in. Try again.",
  rate_limited: 'Too many sign-ins at once. Try again in a minute.',
  invalid_scope: 'The provider refused the sign-in. Try again.',
  provider_error: 'The provider refused the sign-in. Try again.',
  account_id_in_use: "Otterflo Cloud didn't confirm the account, so nothing was saved. Try again.",
  admin_consent_required: "Your organization's admin must approve Otterflo first.",
  not_available: "This kind of account can't be connected right now.",
  state_expired: 'The sign-in took too long. Try again.',
  provider_single_grant: 'This account is connected in another Otterflo workspace. Remove it there first.',
  bound_in_workspace: 'This account is already connected here under the other owner.',
  wrong_account: 'You signed in as another account than the one to reconnect.',
  internal_error: 'Something went wrong at Otterflo Cloud. Try again.',
  not_confirmed: "Otterflo Cloud didn't confirm the account, so nothing was saved. Try again.",
  owner_mismatch: 'That account belongs to someone else, so nothing was saved.',
};

/** Who an account belongs to here: its workspace, and its person for someone's own. */
interface Ownership {
  workspaceId: string;
  ownerKind: 'workspace' | 'person';
  /** The person who started the flow (or pasted the key); only someone's own account is theirs. */
  userId: string;
}

/** Whether a saved account belongs to who the flow is for: the same workspace, owner kind and person. */
function ownedBy(row: { workspace_id: string; owner_kind: 'workspace' | 'person'; owner_user_id: string | null }, owner: Ownership): boolean {
  return row.workspace_id === owner.workspaceId && row.owner_kind === owner.ownerKind && (owner.ownerKind === 'workspace' || row.owner_user_id === owner.userId);
}

/** An admin consent link as the connect service gives it: https, no credentials, at most 2,048 characters. */
function adminLink(raw: string | null | undefined): string | null {
  if (!raw || raw.length > 2048) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * What a failed session names, checked: an account id, a provider handle and, when the
 * organization's admin must approve the app, the admin's link. Nothing else.
 */
function errorDetails(error: { code?: string; accountId?: string | null; handle?: string | null } | null, adminConsentUrl?: string | null): ErrorDetails | null {
  if (!error) return null;
  const details: ErrorDetails = {};
  if (error.accountId && isUuid(error.accountId)) details.accountId = error.accountId;
  const handle = error.handle?.trim();
  if (handle && handle.length <= 320 && !/[\u0000-\u001f]/.test(handle)) details.handle = handle;
  const link = error.code === 'admin_consent_required' ? adminLink(adminConsentUrl) : null;
  if (link) details.adminConsentUrl = link;
  return Object.keys(details).length ? details : null;
}

/**
 * Connecting app accounts (contracts/plugins.md, "Connecting an account"): through the connect
 * service's sessions (a new tab straight to the provider and back), with a pasted key, or an IMAP
 * form; reconnecting. Each account's own id names it at the connect service, with its owner tag.
 */
@Injectable()
export class ConnectFlowsService {
  private readonly logger = new Logger(ConnectFlowsService.name);
  private readonly sealer: Sealer;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly connect: ConnectService,
    private readonly accounts: PluginAccountsService,
    private readonly mail: MailClientService,
    private readonly redis: RedisService,
    @InjectEnv() private readonly env: Env,
    keyring: Keyring,
    private readonly agentFiles: AgentFilesNotifier,
    private readonly policy: PluginPolicyService,
  ) {
    this.sealer = keyring.sealer('secret-value');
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

  /**
   * An app the workspace doesn't allow can't be connected, by anyone, until an owner or admin allows
   * it (contracts/plugins.md, "Workspace policy"); members can still ask for it.
   */
  private async requireAllowed(workspaceId: string, provider: string): Promise<void> {
    if (await this.policy.isAllowed(workspaceId, provider)) return;
    throw new AppError('forbidden', `Your workspace doesn’t allow ${providerName(provider)} right now. An owner or admin can allow it in Plugins › Workspace policy; anyone can ask for it.`, 403, { reason: 'policy' });
  }

  /** The connect service's providers this server can connect a given way (the catalog's rule). */
  private async provider(workspaceId: string, provider: unknown, method: 'oauth2' | 'api_key'): Promise<string> {
    if (typeof provider !== 'string' || !/^[a-z0-9-]{1,40}$/.test(provider) || provider === 'github' || provider === 'imap') {
      throw invalid('Pick a provider the catalog offers.', { field: 'provider' });
    }
    const client = await this.connect.require();
    const providers = await client.providers(workspaceId).catch((error: unknown) => {
      throw this.refusal(error);
    });
    const found = providers.find((candidate) => candidate.id === provider);
    if (!found || !found.available || !found.authMethods.includes(method)) {
      const words = method === 'api_key' ? `${providerName(provider)} doesn't connect with a key.` : `${providerName(provider)} can't be connected here.`;
      throw invalid(words, { field: 'provider' });
    }
    return provider;
  }

  /**
   * The owner check (contracts/plugins.md, "The owner check"; the founder's yes, 2026-11-28): an
   * account the connect service answers must carry the owner tag of who started the flow, in its
   * workspace (the tag is per workspace and person), or nothing is saved.
   */
  private ownerTagOf(owner: Ownership): Promise<string> {
    return this.connect.ownerTag(owner.workspaceId, owner.ownerKind, owner.ownerKind === 'person' ? owner.userId : null);
  }

  private flowOwner(flow: FlowRow): Ownership {
    return { workspaceId: flow.workspace_id, ownerKind: flow.owner_kind, userId: flow.user_id };
  }

  /**
   * Refused by the owner check: logged (ids only). An account the service made for this very
   * request (`made`: the id Otterflo just picked) is disconnected there too, so nothing is left
   * anywhere and the person can try again; one it already had is left alone.
   */
  private async ownerMismatch(what: string, workspaceId: string, accountId: string, made: boolean): Promise<void> {
    this.logger.warn(`Owner check: ${what} answered account ${accountId} for another owner; nothing was saved.`);
    if (made) await this.connect.client.disconnect(workspaceId, accountId).catch(() => undefined);
  }

  // --- through the connect service's sessions -------------------------------------------------

  async start(actor: Actor, workspaceId: string, input: { provider?: unknown; owner?: unknown; usedBy?: unknown; name?: unknown }): Promise<ConnectFlowView> {
    const { ownerKind, entries, membership } = await this.adder(actor, workspaceId, input.owner, input.usedBy);
    const provider = await this.provider(workspaceId, input.provider, 'oauth2');
    await this.requireAllowed(membership.workspace.id, provider);
    const name = await this.givenName(workspaceId, provider, input.name);
    return this.open({ workspaceId, userId: actor.userId, requestedBy: requestedByOf(actor), provider, ownerKind, accountId: randomUUID(), reconnect: false, usedBy: entries, name });
  }

  /** The name a connect gives the new account, checked (400, or 409 when another account of the provider here has it); null for the default. */
  private async givenName(workspaceId: string, provider: string, input: unknown): Promise<string | null> {
    if (input === undefined || input === null) return null;
    const name = parseAccountName(input);
    await this.accounts.requireFreeName(this.db.manager, { id: null, workspace_id: workspaceId, provider }, name);
    return name;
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
      requestedBy: requestedByOf(actor),
      provider: account.provider,
      ownerKind: account.owner_kind,
      accountId: account.id,
      reconnect: true,
      usedBy: [],
      name: null,
    });
  }

  private async open(input: {
    workspaceId: string;
    userId: string;
    /** Who asked, for the cloud's confirmation page. */
    requestedBy: RequestedBy;
    provider: string;
    ownerKind: 'workspace' | 'person';
    accountId: string;
    reconnect: boolean;
    usedBy: Array<{ teamId: string; subpath: string | null }>;
    name: string | null;
  }): Promise<ConnectFlowView> {
    const client = await this.connect.require();
    // A reconnect keeps the account's owner: its person's tag, whoever presses Reconnect.
    const ownerUserId = input.reconnect && input.ownerKind === 'person' ? ((await this.accounts.row(input.accountId))?.owner_user_id ?? input.userId) : input.userId;
    const state = newState();
    let session;
    try {
      session = await client.startSession(input.workspaceId, {
        accountId: input.accountId,
        provider: input.provider,
        owner: await this.connect.ownerTag(input.workspaceId, input.ownerKind, ownerUserId),
        reconnect: input.reconnect,
        redirectUrl: `${this.env.API_PUBLIC_URL}/v1/plugins/connect/return/${state}`,
        requestedBy: input.requestedBy,
      });
    } catch (error) {
      throw this.refusal(error);
    }
    const id = randomUUID();
    await this.db.query(
      `INSERT INTO "plugin_connect_flows" ("id", "workspace_id", "user_id", "provider", "owner_kind", "account_id", "reconnect", "used_by", "session_id", "continue_url_sealed", "state_hash", "expires_at", "name")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now() + make_interval(mins => $12), $13)`,
      [
        id,
        input.workspaceId,
        input.userId,
        input.provider,
        input.ownerKind,
        input.accountId,
        input.reconnect,
        JSON.stringify(input.usedBy),
        session.id,
        this.sealer.seal(session.url, `plugin-flow:${id}`),
        hashState(state),
        FLOW_MINUTES,
        input.name,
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
        url = this.sealer.openText(flow.continue_url_sealed, `plugin-flow:${flow.id}`);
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
    const view = this.viewOf(flow);
    if (view.error) view.error = await this.errorAbout(actor, flow, view.error);
    return view;
  }

  /**
   * The accounts a failure names (W151): who the person signed in as, the account a reconnect is
   * for, and the account here that already holds it, when the person may open it.
   */
  private async errorAbout(actor: Actor, flow: FlowRow, error: FlowError): Promise<FlowError> {
    const details = flow.error_details ?? {};
    if (error.code === 'wrong_account') {
      const expected = flow.reconnect ? ((await this.accounts.row(flow.account_id))?.handle ?? null) : null;
      return { ...error, signedInAs: details.handle ?? null, expected };
    }
    if (error.code === 'admin_consent_required') return { ...error, adminConsentUrl: details.adminConsentUrl ?? null };
    if (error.code === 'bound_in_workspace') {
      let account: FlowError['account'] = null;
      if (details.accountId) {
        const found = await this.accounts.readable(actor, details.accountId).catch(() => null);
        if (found && found.account.workspace_id === flow.workspace_id) {
          const row = found.account;
          account = {
            id: row.id,
            handle: row.handle,
            owner: row.owner_kind === 'workspace' ? { kind: 'workspace' } : { kind: 'person', userId: row.owner_user_id!, name: row.owner_name ?? '' },
          };
        }
      }
      return { ...error, signedInAs: details.handle ?? account?.handle ?? null, account };
    }
    return error;
  }

  async cancel(actor: Actor, flowId: string): Promise<void> {
    const flow = await this.flowRow(flowId);
    if (!flow || flow.user_id !== actor.userId || actor.apiKey) throw notFound('Connect flow not found.');
    if (flow.status === 'pending') await this.finish(flow, 'canceled', {});
  }

  /** Ends a pending flow; anything but `connected` ends its session at the connect service. */
  private async finish(
    flow: FlowRow,
    status: Exclude<FlowStatus, 'pending'>,
    result: { accountId?: string; refreshed?: boolean; code?: string; message?: string; details?: ErrorDetails | null },
    manager: EntityManager = this.db.manager,
  ): Promise<void> {
    await manager.query(
      `UPDATE "plugin_connect_flows" SET "status" = $2, "result_account_id" = $3, "refreshed" = $4, "error_code" = $5, "error_message" = $6, "error_details" = $7, "finished_at" = now()
       WHERE "id" = $1 AND "status" = 'pending'`,
      [flow.id, status, result.accountId ?? null, result.refreshed ?? false, result.code ?? null, result.message ?? null, result.details ? JSON.stringify(result.details) : null],
    );
    if (status !== 'connected' && flow.session_id && !(await this.connect.block())) {
      await this.connect.client.endSession(flow.workspace_id, flow.session_id).catch(() => undefined);
    }
  }

  /**
   * The browser comes back from the connect service (`GET /v1/plugins/connect/return/:state`).
   * The state is the only authority, and the query is never trusted: the session is read from the
   * connect service. Answers where the browser goes next; null for a state that names no flow (404).
   */
  async return(state: string): Promise<string | null> {
    if (!STATE_PATTERN.test(state)) return null;
    const rows: FlowRow[] = await this.db.query(`SELECT * FROM "plugin_connect_flows" WHERE "state_hash" = $1`, [hashState(state)]);
    let flow = rows[0];
    if (!flow) return null;
    if (flow.status === 'pending') {
      if (new Date(flow.expires_at).getTime() <= Date.now()) await this.finish(flow, 'expired', {});
      else await this.settle(flow.id);
      flow = (await this.flowRow(flow.id))!;
    }
    // What the tab shows if it stays open (W150): the provider, how it ended, and the way back to
    // the workspace's Plugins activity. No handle and nothing secret.
    const workspace: Array<{ slug: string }> = await this.db.query(`SELECT "slug" FROM "workspaces" WHERE "id" = $1`, [flow.workspace_id]);
    const url = new URL(`${this.env.WEB_URL}/plugins/connected`);
    url.searchParams.set('flow', flow.id);
    url.searchParams.set('status', flow.status);
    url.searchParams.set('provider', flow.provider);
    url.searchParams.set('name', providerName(flow.provider));
    if (workspace[0]) url.searchParams.set('workspace', workspace[0].slug);
    return url.toString();
  }

  /**
   * Reads a pending flow's session from the connect service and ends the flow as it says: the
   * return, and the `account.connected` and `session.ended` events, all come here.
   */
  async settle(flowId: string): Promise<void> {
    const flow = await this.flowRow(flowId);
    if (!flow || flow.status !== 'pending' || !flow.session_id) return;
    let session;
    try {
      session = await (await this.connect.require()).session(flow.workspace_id, flow.session_id);
    } catch {
      await this.finish(flow, 'failed', { code: 'not_confirmed', message: ERROR_MESSAGES.not_confirmed });
      return;
    }
    if (!session || session.status === 'pending') return;
    if (session.status === 'expired') {
      await this.finish(flow, 'expired', {});
      return;
    }
    // Ended at the connect service while pending (`DELETE /v1/sessions/:id`): nothing was connected.
    if (session.status === 'canceled') {
      await this.finish(flow, 'canceled', {});
      return;
    }
    if (session.status === 'failed' || !session.accountId) {
      const code = session.error?.code && /^[a-z_]{1,40}$/.test(session.error.code) ? session.error.code : 'internal_error';
      await this.finish(flow, 'failed', { code, message: session.error?.message ?? ERROR_MESSAGES[code] ?? ERROR_MESSAGES.internal_error, details: errorDetails(session.error ? { ...session.error, code } : null, session.adminConsentUrl) });
      return;
    }
    await this.complete(flow, session.accountId, session.refreshed);
  }

  /** A session's flow, for its events. */
  async flowBySession(sessionId: string): Promise<FlowRow | null> {
    const rows: FlowRow[] = await this.db.query(`SELECT * FROM "plugin_connect_flows" WHERE "session_id" = $1 ORDER BY "created_at" DESC LIMIT 1`, [sessionId]);
    return rows[0] ?? null;
  }

  /**
   * Saves (or refreshes) the account a connected session names, once. It must be the flow's own
   * account, or, refreshed, an account of this workspace with the same provider; either way it must
   * belong to who started the flow (the owner check): here, and in its owner tag at the service.
   */
  private async complete(flow: FlowRow, accountId: string, refreshed: boolean): Promise<void> {
    const owner = this.flowOwner(flow);
    const sameAccount = accountId === flow.account_id;
    const existing = await this.accounts.row(accountId);
    if (!sameAccount) {
      const fits = refreshed && !!existing && existing.workspace_id === flow.workspace_id && existing.provider === flow.provider && existing.via === 'cloud';
      if (!fits) {
        await this.finish(flow, 'failed', { code: 'not_confirmed', message: ERROR_MESSAGES.not_confirmed });
        return;
      }
    }
    if (existing && !ownedBy(existing, owner)) {
      await this.ownerMismatch('a sign-in', flow.workspace_id, accountId, false);
      await this.finish(flow, 'failed', { code: 'owner_mismatch', message: ERROR_MESSAGES.owner_mismatch });
      return;
    }
    let account: ConnectAccount | null;
    try {
      account = await this.connect.client.account(flow.workspace_id, accountId);
    } catch {
      account = null;
    }
    if (!account || account.provider !== flow.provider || account.status === 'revoked') {
      await this.finish(flow, 'failed', { code: 'not_confirmed', message: ERROR_MESSAGES.not_confirmed });
      return;
    }
    if (account.owner !== (await this.ownerTagOf(owner))) {
      await this.ownerMismatch('a sign-in', flow.workspace_id, accountId, sameAccount && !refreshed && !existing);
      await this.finish(flow, 'failed', { code: 'owner_mismatch', message: ERROR_MESSAGES.owner_mismatch });
      return;
    }
    await this.db.transaction(async (manager) => {
      const locked = await this.flowRow(flow.id, manager, true);
      if (!locked || locked.status !== 'pending') return;
      const row = await this.accounts.row(accountId, manager);
      if (row && !ownedBy(row, owner)) {
        await this.finish(locked, 'failed', { code: 'owner_mismatch', message: ERROR_MESSAGES.owner_mismatch }, manager);
        return;
      }
      if (row) {
        await this.refresh(manager, accountId, account);
      } else {
        await this.insert(manager, {
          id: accountId,
          workspaceId: flow.workspace_id,
          provider: flow.provider,
          via: 'cloud',
          ownerKind: flow.owner_kind,
          ownerUserId: flow.owner_kind === 'person' ? flow.user_id : null,
          account,
          createdBy: flow.user_id,
          usedBy: flow.used_by,
          // Taken while the person signed in: the default instead, never a failed connect.
          name: flow.name,
          strictName: false,
        });
      }
      await this.finish(locked, 'connected', { accountId, refreshed: !!row || refreshed }, manager);
    });
  }

  private async refresh(manager: EntityManager, accountId: string, account: ConnectAccount): Promise<void> {
    await manager.query(
      `UPDATE "plugin_accounts" SET "status" = $2, "status_message" = NULL, "handle" = $3, "account_kind" = COALESCE($4, "account_kind"), "connected_at" = now(), "updated_at" = now() WHERE "id" = $1`,
      [accountId, account.status === 'needs_reconnect' ? 'needs_reconnect' : 'connected', account.handle || 'account', account.accountKind],
    );
    await this.agentFiles.touchAccount(accountId, 'plugin_connected');
  }

  private async insert(
    manager: EntityManager,
    input: {
      id: string;
      workspaceId: string;
      provider: string;
      via: 'cloud' | 'direct';
      ownerKind: 'workspace' | 'person';
      ownerUserId: string | null;
      account: ConnectAccount | null;
      handle?: string;
      mail?: unknown;
      passwordSealed?: string | null;
      smtpPasswordSealed?: string | null;
      createdBy: string;
      usedBy: ReadonlyArray<{ teamId: string; subpath: string | null }>;
      /** The name its person gave it; null: the default ("Account names"). */
      name?: string | null;
      /** A given name that is taken answers 409 (a key, a mailbox); otherwise the default instead (a sign-in that finished later). */
      strictName?: boolean;
    },
  ): Promise<void> {
    const handle = input.account?.handle || input.handle || 'account';
    // One name at a time per workspace and provider: two accounts connecting at once never pick the same default.
    await manager.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [`plugin-account-names:${input.workspaceId}:${input.provider}`]);
    let name = input.name ?? null;
    if (name !== null && (await this.accounts.takenNames(manager, input.workspaceId, input.provider)).has(nameKey(name))) {
      if (input.strictName !== false) throw nameTaken(input.provider, name);
      this.logger.log(`Account ${input.id}: its name was taken while it connected; it gets the default.`);
      name = null;
    }
    name ??= await this.accounts.defaultName(manager, { workspaceId: input.workspaceId, provider: input.provider, ownerKind: input.ownerKind, ownerUserId: input.ownerUserId, handle });
    await manager.query(
      `INSERT INTO "plugin_accounts" ("id", "workspace_id", "provider", "via", "owner_kind", "owner_user_id", "handle", "account_kind", "status", "mail", "password_sealed", "smtp_password_sealed", "created_by", "updated_by", "name")
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $13, $14)`,
      [
        input.id,
        input.workspaceId,
        input.provider,
        input.via,
        input.ownerKind,
        input.ownerUserId,
        handle,
        input.account?.accountKind ?? (input.provider === 'imap' ? 'mailbox' : null),
        input.account?.status === 'needs_reconnect' ? 'needs_reconnect' : 'connected',
        input.mail === undefined ? null : JSON.stringify(input.mail),
        input.passwordSealed ?? null,
        input.smtpPasswordSealed ?? null,
        input.createdBy,
        name,
      ],
    );
    if (input.ownerKind === 'workspace') await this.accounts.replaceUsedBy(manager, input.id, [], input.usedBy);
    await this.agentFiles.touch(input.workspaceId, input.ownerUserId ? [input.ownerUserId] : 'everyone', 'plugin_connected');
  }

  /**
   * Saves an account the connect service made at once (a key, a mailbox): new, or the same one
   * refreshed. The owner check first: it must carry the owner tag that was sent, and an account
   * already here must be the same owner's, or `409 owner_mismatch` and nothing is saved.
   */
  private async saveNow(
    actor: Actor,
    workspaceId: string,
    ownerKind: 'workspace' | 'person',
    requested: string,
    usedBy: ReadonlyArray<{ teamId: string; subpath: string | null }>,
    account: ConnectAccount,
    name: string | null,
  ): Promise<string> {
    const owner: Ownership = { workspaceId, ownerKind, userId: actor.userId };
    const existing = await this.accounts.row(account.accountId);
    if (account.owner !== (await this.ownerTagOf(owner)) || (existing && !ownedBy(existing, owner))) {
      await this.ownerMismatch(`connecting ${providerName(account.provider)}`, workspaceId, account.accountId, !existing && account.accountId === requested);
      throw conflict(ERROR_MESSAGES.owner_mismatch, { reason: 'owner_mismatch' });
    }
    if (existing) {
      await this.refresh(this.db.manager, existing.id, account);
      return existing.id;
    }
    if (account.accountId !== requested) throw conflict(ERROR_MESSAGES.not_confirmed, { reason: 'not_confirmed' });
    await this.db
      .transaction((manager) =>
        this.insert(manager, { id: account.accountId, workspaceId, provider: account.provider, via: 'cloud', ownerKind, ownerUserId: ownerKind === 'person' ? actor.userId : null, account, createdBy: actor.userId, usedBy, name }),
      )
      .catch(async (error: unknown) => {
        const clash = isNameClash(error) || (error instanceof AppError && error.details?.reason === 'name_taken');
        if (!clash || !name) throw error;
        // Its name was taken meanwhile, so nothing was saved: nothing stays at the connect service either.
        await this.connect.client.disconnect(workspaceId, account.accountId).catch(() => undefined);
        throw nameTaken(account.provider, name);
      });
    return account.accountId;
  }

  /** "With a key": providers the connect service connects with a pasted key. */
  async connectWithKey(actor: Actor, workspaceId: string, input: { provider?: unknown; owner?: unknown; usedBy?: unknown; apiKey?: unknown; name?: unknown }): Promise<AccountView> {
    const { ownerKind, entries, membership } = await this.adder(actor, workspaceId, input.owner, input.usedBy);
    const provider = await this.provider(workspaceId, input.provider, 'api_key');
    await this.requireAllowed(membership.workspace.id, provider);
    const name = await this.givenName(workspaceId, provider, input.name);
    if (typeof input.apiKey !== 'string' || !/^[\x21-\x7E]{16,512}$/.test(input.apiKey.trim())) throw invalid('Paste the whole key: it has no spaces.', { field: 'apiKey' });
    const client = await this.connect.require();
    const accountId = randomUUID();
    let account: ConnectAccount;
    try {
      account = await client.connectWithKey(workspaceId, { accountId, provider, owner: await this.connect.ownerTag(workspaceId, ownerKind, actor.userId), apiKey: input.apiKey.trim() });
    } catch (error) {
      throw this.refusal(error);
    }
    const id = await this.saveNow(actor, workspaceId, ownerKind, accountId, entries, account, name);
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
   * own client (`IMAP_PLUGIN=direct`) or through the connect service (`cloud`).
   */
  async connectMailbox(
    actor: Actor,
    workspaceId: string,
    body: Record<string, unknown>,
  ): Promise<{ dryRun: true; ok: boolean; checks: unknown[] } | AccountView> {
    const { ownerKind, entries, membership } = await this.adder(actor, workspaceId, body.owner, body.usedBy);
    await this.requireAllowed(membership.workspace.id, 'imap');
    const form = parseMailForm(body);
    const dryRun = body.dryRun === true;
    const name = await this.givenName(workspaceId, 'imap', body.name);
    if (this.env.IMAP_PLUGIN === 'off') throw conflict('This server connects no IMAP mailboxes.');
    await this.mailLimit(actor.userId);
    const accountId = randomUUID();

    if (!this.mail.direct) {
      const client = await this.connect.require();
      let result;
      try {
        result = await client.connectMailbox(workspaceId, { accountId, owner: await this.connect.ownerTag(workspaceId, ownerKind, actor.userId), login: form, dryRun });
      } catch (error) {
        throw this.refusal(error);
      }
      if (result.dryRun) {
        if (dryRun) return { dryRun: true, ok: result.ok, checks: result.checks };
        // `use_oauth`: the mailbox takes no password here; the connect service may name the provider to connect instead (`useProvider`).
        const message =
          result.reason === 'use_oauth'
            ? result.useProvider
              ? `Connect ${providerName(result.useProvider)} instead.`
              : 'This mailbox doesn’t connect with a password here.'
            : (result.checks.find((check) => check.problem)?.problem ?? 'The mailbox check failed.');
        throw invalid(message, { reason: result.reason, checks: result.checks, ...(result.useProvider ? { useProvider: result.useProvider } : {}) });
      }
      const id = await this.saveNow(actor, workspaceId, ownerKind, accountId, entries, result.account, name);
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
      await this.agentFiles.touchAccount(id, 'plugin_connected');
    } else {
      await this.db.transaction((manager) =>
        this.insert(manager, {
          id,
          workspaceId,
          provider: 'imap',
          via: 'direct',
          ownerKind,
          ownerUserId: ownerKind === 'person' ? actor.userId : null,
          account: null,
          handle: form.email,
          mail: mailOf(form),
          passwordSealed: sealed,
          smtpPasswordSealed: smtpSealed,
          createdBy: actor.userId,
          usedBy: entries,
          name,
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
    // Checking it signs in to the servers it names with the saved password.
    if (namesOtherServers(account.mail!, mailOf(form))) requireSignedIn(actor);
    await this.mailLimit(actor.userId);
    const check = await this.mail.client!.check(form);
    if (!check.ok) throw invalid(check.checks.find((step) => step.problem)?.problem ?? 'The mailbox check failed.', { reason: check.reason, checks: check.checks });
    // Saved over the login it was checked against: one that changed meanwhile stays. An UPDATE answers [rows, count].
    const [, count]: [unknown, number] = await this.db.query(
      `UPDATE "plugin_accounts" SET "mail" = $2, "password_sealed" = $3, "smtp_password_sealed" = $4, "status" = 'connected', "status_message" = NULL, "updated_by" = $5, "updated_at" = now()
       WHERE "id" = $1 AND ("mail", "password_sealed", "smtp_password_sealed") IS NOT DISTINCT FROM ($6::jsonb, $7::text, $8::text)`,
      [
        account.id,
        JSON.stringify(mailOf(form)),
        this.mail.seal(account.id, 'mail-password', form.password),
        form.smtp?.password ? this.mail.seal(account.id, 'smtp-password', form.smtp.password) : null,
        actor.userId,
        JSON.stringify(account.mail),
        account.password_sealed,
        account.smtp_password_sealed,
      ],
    );
    if (!count) throw conflict('This mailbox was changed at the same moment, so nothing was saved. Try again.');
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

  /** Flows past their time end `expired` (the hourly sweep). */
  async expireFlows(): Promise<number> {
    const rows: FlowRow[] = await this.db.query(`SELECT * FROM "plugin_connect_flows" WHERE "status" = 'pending' AND "expires_at" <= now() LIMIT 200`);
    for (const flow of rows) await this.finish(flow, 'expired', {});
    return rows.length;
  }

  /** The connect service's refusal as Otterflo's error. */
  private refusal(error: unknown): Error {
    if (error instanceof AppError) return error;
    if (!(error instanceof CloudError)) return error instanceof Error ? error : new Error(String(error));
    if (error.code === 'not_linked' || error.status === 401) return conflict(BLOCK_MESSAGES.not_linked, { reason: 'not_linked' });
    if (error.code === 'service_off') return conflict(BLOCK_MESSAGES.service_off, { reason: 'service_off' });
    if (error.code === 'plan_limit') return conflict(BLOCK_MESSAGES.plan_limit, { reason: 'plan_limit' });
    if (error.status === 0 || error.status >= 500) return unavailable(BLOCK_MESSAGES.cloud_unreachable);
    // A mailbox tried too often (`too_many_attempts`, 5 in 15 minutes) says so in the connect service's words.
    if (error.status === 429) return rateLimited(error.details?.reason === 'too_many_attempts' ? error.message : 'Otterflo Cloud asks to slow down. Try again in a minute.');
    if (error.status === 409) return conflict(error.message, { reason: (error.details?.reason as string | undefined) ?? error.code });
    return invalid(error.message, { reason: (error.details?.reason as string | undefined) ?? error.code });
  }
}
