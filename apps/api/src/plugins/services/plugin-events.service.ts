import { Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { isUuid } from '../../common/lib/ids.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { type CloudEvent, CloudEventsService } from '../../cloud/services/cloud-events.service.js';
import { CloudService } from '../../cloud/services/cloud.service.js';
import { ConnectFlowsService } from './connect-flows.service.js';
import { ConnectService } from './connect.service.js';
import { PluginAccountsService } from './plugin-accounts.service.js';
import { PluginCallsService } from './plugin-calls.service.js';

/** The hourly sweep: expired flows and cards, leavers' accounts. */
const SWEEP_MS = 60 * 60_000;

const RECONNECT_MESSAGES: Record<string, string> = {
  revoked_at_provider: 'The provider revoked Otterflo’s access. Reconnect it.',
  token_refused: 'The provider refused the account’s sign-in. Reconnect it.',
  idle: 'It wasn’t used for 90 days, so Otterflo Cloud let it go. Reconnect it.',
  credentials_rejected: 'The mail server refused its password. Reconnect it.',
  app_replaced: 'Otterflo’s app for this provider changed. Reconnect it.',
  deauthorized_at_meta: 'Otterflo’s app was removed in Meta’s settings, so its access and stored results are gone. Reconnect it.',
};
const RECONNECT_DEFAULT = 'The provider asks for the account to be connected again.';
const DISCONNECTED = 'It was disconnected in Otterflo Cloud. Reconnect it, or remove it.';

/**
 * The connect service's events (contracts/plugins.md, "Events from Otterflo Cloud"), handed over by
 * the cloud module's reader, and keeping accounts' status current without them ("Keeping status"):
 * the floor's sync, at most once a minute when someone opens Settings › Plugins, and every hour.
 */
@Injectable()
export class PluginEventsService implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(PluginEventsService.name);
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly cloud: CloudService,
    private readonly events: CloudEventsService,
    private readonly connect: ConnectService,
    private readonly accounts: PluginAccountsService,
    private readonly flows: ConnectFlowsService,
    private readonly calls: PluginCallsService,
    private readonly redis: RedisService,
  ) {}

  onModuleInit(): void {
    this.events.on('account.connected', (event) => this.connected(event));
    this.events.on('account.needs_reconnect', (event) => this.needsReconnect(event));
    this.events.on('account.disconnected', (event) => this.disconnected(event));
    this.events.on('session.ended', (event) => this.sessionEnded(event));
    // `provider.event` (new mail, chat messages, …) is received and ignored in v1.
    this.events.onFloor(async () => {
      for (const workspaceId of await this.accounts.workspacesWithAccounts()) await this.syncWorkspace(workspaceId);
    });
    // Unlinked, revoked, or linked again elsewhere: what went through the old link is gone.
    this.cloud.onRevoked(async () => {
      await this.accounts.cloudLinkEnded('This server’s link to Otterflo Cloud ended. Link it again, then reconnect it.');
    });
  }

  onApplicationBootstrap(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => void this.sweep().catch((error: unknown) => this.logger.warn(`Plugins sweep failed: ${String(error)}`)), SWEEP_MS);
    this.timer.unref();
  }

  onApplicationShutdown(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** The account the event names, in the event's workspace. */
  private async accountOf(event: CloudEvent) {
    const accountId = event.data.accountId;
    if (typeof accountId !== 'string' || !isUuid(accountId)) return null;
    const account = await this.accounts.row(accountId);
    if (!account || account.via !== 'cloud' || (event.workspaceId && account.workspace_id !== event.workspaceId)) return null;
    return account;
  }

  /** `account.connected`: completes the session's flow as its return would; otherwise the account is back. */
  private async connected(event: CloudEvent): Promise<void> {
    const sessionId = typeof event.data.sessionId === 'string' ? event.data.sessionId : '';
    if (event.data.fromSession === true && sessionId && typeof event.data.accountId === 'string') {
      await this.flows.addFromSession(sessionId, event.data.accountId);
      return;
    }
    const flow = sessionId ? await this.flows.flowBySession(sessionId) : null;
    if (flow?.status === 'pending') {
      await this.flows.settle(flow.id);
      return;
    }
    const account = await this.accountOf(event);
    if (account && account.status !== 'disconnected') await this.accounts.setStatus(account.id, 'connected', null);
  }

  private async needsReconnect(event: CloudEvent): Promise<void> {
    const account = await this.accountOf(event);
    if (!account || account.status === 'disconnected') return;
    const reason = typeof event.data.reason === 'string' ? event.data.reason : '';
    await this.accounts.setStatus(account.id, 'needs_reconnect', RECONNECT_MESSAGES[reason] ?? RECONNECT_DEFAULT);
  }

  private async disconnected(event: CloudEvent): Promise<void> {
    const account = await this.accountOf(event);
    if (account) await this.accounts.markDisconnected(account, DISCONNECTED);
  }

  /** `session.ended`: the flow ends as its session did. */
  private async sessionEnded(event: CloudEvent): Promise<void> {
    const sessionId = typeof event.data.sessionId === 'string' ? event.data.sessionId : '';
    const flow = sessionId ? await this.flows.flowBySession(sessionId) : null;
    if (flow?.status === 'pending') await this.flows.settle(flow.id);
  }

  /** Reads each account through the connect service, 100 at a time, and notes its status ("Keeping status"). */
  async syncWorkspace(workspaceId: string): Promise<void> {
    if (await this.connect.block()) return;
    const rows = await this.accounts.rows(workspaceId, `a."via" = 'cloud' AND a."status" <> 'disconnected'`);
    if (!rows.length) return;
    let found;
    try {
      found = await this.connect.client.accounts(workspaceId, rows.map((row) => row.id));
    } catch {
      return; // Otterflo Cloud out of reach, or the key refused: try again later.
    }
    const byId = new Map(found.map((account) => [account.accountId, account]));
    for (const row of rows) {
      const account = byId.get(row.id);
      if (!account || account.status === 'revoked') await this.accounts.markDisconnected(row, DISCONNECTED);
      else if (account.status === 'needs_reconnect') await this.accounts.setStatus(row.id, 'needs_reconnect', RECONNECT_MESSAGES[account.reason ?? ''] ?? RECONNECT_DEFAULT);
      else if (row.status === 'needs_reconnect') await this.accounts.setStatus(row.id, 'connected', null);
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
  }
}
