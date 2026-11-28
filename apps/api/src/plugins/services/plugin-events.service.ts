import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { AppError, unavailable } from '../../common/lib/errors.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { HOOK_ID_PATTERN, PRIMARYAPI_EVENT_ID_HEADER, PRIMARYAPI_SIGNATURE_HEADER, parseCustomId, verifyPrimaryApi } from '../lib/plugin-keys.js';
import { ConnectFlowsService } from './connect-flows.service.js';
import { PluginAccountsService } from './plugin-accounts.service.js';
import { PluginCallsService } from './plugin-calls.service.js';
import { PrimaryApiService } from './primaryapi.service.js';

/** How long an event id is remembered: beyond PrimaryAPI's last retry (about 3.5 days). */
const SEEN_SECONDS = 7 * 86_400;
/** The hourly sweep: status sync, expired flows and cards, leavers' accounts. */
const SWEEP_MS = 60 * 60_000;

type Json = Record<string, unknown>;
type Headers = Record<string, string | string[] | undefined>;

const header = (headers: Headers, name: string): string | undefined => {
  const value = headers[name];
  return Array.isArray(value) ? value[0] : value;
};

/**
 * PrimaryAPI's signed events (contracts/plugins.md, "Events from PrimaryAPI"), and keeping
 * accounts' status current without them ("Keeping status"). The signature is the only proof: a
 * missing or wrong one is 401, and nothing is read.
 */
@Injectable()
export class PluginEventsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(PluginEventsService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly primaryapi: PrimaryApiService,
    private readonly accounts: PluginAccountsService,
    private readonly flows: ConnectFlowsService,
    private readonly calls: PluginCallsService,
    private readonly redis: RedisService,
  ) {}

  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.sweep().catch((error: unknown) => this.logger.warn(`Plugins sweep failed: ${String(error)}`)), SWEEP_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** `POST /v1/plugins/primaryapi/events[/:hookId]`. */
  async receive(hookId: string | null, headers: Headers, body: Buffer): Promise<{ status: 'handled' | 'ignored' | 'duplicate' }> {
    if (hookId !== null && !HOOK_ID_PATTERN.test(hookId)) throw new AppError('unauthorized', 'This event is not signed by PrimaryAPI.', 401);
    const signer = await this.primaryapi.eventSecret(hookId);
    if (!signer || !verifyPrimaryApi(header(headers, PRIMARYAPI_SIGNATURE_HEADER), body, signer.secret)) {
      throw new AppError('unauthorized', 'This event is not signed by PrimaryAPI.', 401);
    }
    let event: Json;
    try {
      event = JSON.parse(body.toString('utf8')) as Json;
    } catch {
      return { status: 'ignored' };
    }
    const id = header(headers, PRIMARYAPI_EVENT_ID_HEADER) ?? (typeof event.id === 'string' ? event.id : null);
    if (id) {
      const first = await this.redis.client.set(`otterflo:primaryapi:event:${id.slice(0, 200)}`, '1', 'EX', SEEN_SECONDS, 'NX').catch(() => {
        throw unavailable('Redis is unavailable; PrimaryAPI will send this event again.');
      });
      if (first !== 'OK') return { status: 'duplicate' };
    }
    try {
      return { status: (await this.handle(signer.workspaceId, event)) ? 'handled' : 'ignored' };
    } catch (error) {
      // Let PrimaryAPI send it again.
      if (id) await this.redis.client.del(`otterflo:primaryapi:event:${id.slice(0, 200)}`).catch(() => undefined);
      throw error;
    }
  }

  /** What an event changes. `workspaceId`: the link the event came through, or null for the server's key. */
  private async handle(workspaceId: string | null, event: Json): Promise<boolean> {
    const type = typeof event.type === 'string' ? event.type : '';
    if (!type.startsWith('connected_app.')) return false;
    const data = (event.data ?? {}) as Json;
    const connection = (data.connection ?? {}) as Json;
    const invite = (data.invite ?? {}) as Json;
    const appId = typeof connection.id === 'string' ? connection.id : typeof data.connectionId === 'string' ? data.connectionId : null;

    if (type === 'connected_app.invite_expired') {
      return typeof invite.id === 'string' ? (await this.flows.expireInvite(invite.id)) > 0 : false;
    }
    if (!appId) return false;
    const rows = await this.accounts.byConnectedApp(appId);
    const account = rows && (!workspaceId || rows.workspace_id === workspaceId) ? rows : null;

    if (type === 'connected_app.connected') {
      const inviteId = typeof invite.id === 'string' ? invite.id : typeof connection.inviteId === 'string' ? connection.inviteId : null;
      if (inviteId && (await this.flows.completeByInvite(inviteId, appId))) return true;
      if (!account) return false;
      await this.accounts.setStatus(account.id, 'connected', null);
      const custom = typeof connection.customId === 'string' ? connection.customId : null;
      const mine = parseCustomId(custom);
      if (custom !== null && mine?.accountId !== account.id) await this.flows.restoreCustomId(account);
      return true;
    }
    if (!account) return false;
    if (type === 'connected_app.needs_reauth' || type === 'connected_app.revoked_at_provider') {
      await this.accounts.setStatus(account.id, 'needs_reconnect', 'The provider asks for the account to be connected again.');
      return true;
    }
    if (type === 'connected_app.disconnected') {
      await this.accounts.markDisconnected(account, 'It was disconnected in PrimaryAPI. Reconnect it, or remove it.');
      return true;
    }
    return false;
  }

  /** Reads each account's connected app from PrimaryAPI and notes its status ("Keeping status"). */
  async syncWorkspace(workspaceId: string): Promise<void> {
    const key = await this.primaryapi.keyFor(workspaceId);
    const client = this.primaryapi.client;
    if (!key || !client) return;
    for (const account of await this.accounts.rows(workspaceId, `a."via" = 'primaryapi' AND a."connected_app_id" IS NOT NULL AND a."status" <> 'disconnected'`)) {
      try {
        const app = await client.connectedApp(key, account.connected_app_id!);
        if (!app || app.status === 'revoked') await this.accounts.markDisconnected(account, 'It was disconnected in PrimaryAPI. Reconnect it, or remove it.');
        else if (app.status === 'needs_reauth') await this.accounts.setStatus(account.id, 'needs_reconnect', 'The provider asks for the account to be connected again.');
        else if (account.status === 'needs_reconnect') await this.accounts.setStatus(account.id, 'connected', null);
      } catch {
        return; // PrimaryAPI out of reach or the key refused: try again later.
      }
    }
  }

  /** At most once a minute per workspace, when someone opens Settings › Plugins. */
  async syncSoon(workspaceId: string): Promise<void> {
    const first = await this.redis.client.set(`otterflo:plugins:synced:${workspaceId}`, '1', 'EX', 60, 'NX').catch(() => null);
    if (first === 'OK') void this.syncWorkspace(workspaceId).catch(() => undefined);
  }

  /** The hourly sweep, on one instance at a time. */
  async sweep(): Promise<void> {
    const lock = await this.redis.client.set('otterflo:plugins:sweep', '1', 'EX', 50 * 60, 'NX').catch(() => null);
    if (lock !== 'OK') return;
    await this.flows.expireFlows();
    await this.calls.expireCards();
    await this.accounts.sweepLeavers();
    for (const workspaceId of await this.accounts.workspacesWithAccounts()) await this.syncWorkspace(workspaceId);
  }
}
