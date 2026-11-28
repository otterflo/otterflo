import { readFileSync } from 'node:fs';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { conflict, forbidden, invalid, unavailable } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { deriveSecretKek, openSecretValue, sealSecretValue } from '../../secrets/lib/secret-crypto.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { FakePrimaryApiClient, type FakeSeed } from '../lib/fake-primaryapi-client.js';
import { LivePrimaryApiClient } from '../lib/live-primaryapi-client.js';
import { last4, newHookId } from '../lib/plugin-keys.js';
import { PRIMARYAPI_EVENTS, PrimaryApiError, type PrimaryApiClient } from '../lib/primaryapi-client.js';

export type LinkMode = 'deployment' | 'workspace' | 'off';

export interface PrimaryApiLinkView {
  mode: LinkMode;
  status: 'none' | 'connected' | 'key_refused' | 'unreachable';
  host: string | null;
  key: { last4: string; addedBy: { userId: string; name: string } | null; addedAt: string } | null;
  account: { workspaceName: string | null; plan: { name: string; interval: string } | null; balance: { credits: number } | null; usedThisMonth: { credits: number } } | null;
  apps: Array<{ provider: string; providerName: string; app: 'managed' | 'yours' | 'draft'; name: string | null }> | null;
  redirectBase: string;
  links: { dashboard: string; keys: string; topUp: string; addApp: string } | null;
}

interface LinkRow {
  workspace_id: string;
  key_sealed: string;
  key_last4: string;
  added_by: string | null;
  added_by_name: string | null;
  added_at: Date;
  webhook_secret_sealed: string | null;
  webhook_endpoint_id: string | null;
  hook_id: string;
  status: 'connected' | 'key_refused' | 'unreachable';
}

const PRICE_CACHE_MS = 60 * 60_000;

/**
 * Otterflo's link to PrimaryAPI (contracts/plugins.md, "The PrimaryAPI link"): which client talks
 * to it (live, the fake, or none), and which key a workspace uses: the server's own
 * (`PRIMARYAPI_API_KEY`, deployment mode) or the one an owner pasted (workspace mode), sealed
 * with the secrets' crypto and bound to the workspace. Keys never leave the product API.
 */
@Injectable()
export class PrimaryApiService {
  private readonly logger = new Logger(PrimaryApiService.name);
  private readonly kek: Buffer;
  readonly client: PrimaryApiClient | null;
  /** The fake, when `PRIMARYAPI_PROVIDER=fake`: tests read and drive it. */
  readonly fake: FakePrimaryApiClient | null;
  private readonly prices = new Map<string, { at: number; centsPerCredit: number }>();

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly access: WorkspaceAccessService,
    @InjectEnv() private readonly env: Env,
  ) {
    this.kek = deriveSecretKek(env.BETTER_AUTH_SECRET);
    if (env.PRIMARYAPI_PROVIDER === 'fake') {
      this.fake = new FakePrimaryApiClient(`${env.API_PUBLIC_URL}/v1/plugins/primaryapi/fake/consent`, this.seed());
      this.client = this.fake;
    } else {
      this.fake = null;
      this.client = env.PRIMARYAPI_PROVIDER === 'live' ? new LivePrimaryApiClient({ baseUrl: env.PRIMARYAPI_URL, userAgent: 'Otterflo' }) : null;
    }
  }

  private seed(): FakeSeed {
    if (!this.env.PRIMARYAPI_FAKE_SEED) return {};
    try {
      return JSON.parse(readFileSync(this.env.PRIMARYAPI_FAKE_SEED, 'utf8')) as FakeSeed;
    } catch (error) {
      throw new Error(`PRIMARYAPI_FAKE_SEED can't be read: ${String(error)}`);
    }
  }

  get mode(): LinkMode {
    if (!this.client) return 'off';
    return this.env.PRIMARYAPI_API_KEY ? 'deployment' : 'workspace';
  }

  /** The key a workspace's calls use, or null when it has none (no PrimaryAPI for it). */
  async keyFor(workspaceId: string): Promise<string | null> {
    if (!this.client) return null;
    if (this.env.PRIMARYAPI_API_KEY) return this.env.PRIMARYAPI_API_KEY;
    const row = await this.linkRow(workspaceId);
    if (!row) return null;
    try {
      return openSecretValue(row.key_sealed, this.kek, `primaryapi-key:${workspaceId}`);
    } catch {
      this.logger.error(`The PrimaryAPI key of workspace ${workspaceId} can't be opened (was BETTER_AUTH_SECRET changed?)`);
      return null;
    }
  }

  /** The client and key for a workspace, or a 409 that says why there is none. */
  async require(workspaceId: string): Promise<{ client: PrimaryApiClient; key: string }> {
    const key = await this.keyFor(workspaceId);
    if (!this.client || !key) {
      throw conflict(
        this.mode === 'off'
          ? 'This server connects no accounts through PrimaryAPI.'
          : 'Add a PrimaryAPI key in Settings › Plugins first: accounts connect through it.',
      );
    }
    return { client: this.client, key };
  }

  private async linkRow(workspaceId: string): Promise<LinkRow | null> {
    const rows: LinkRow[] = await this.db.query(
      `SELECT l.*, u."name" AS "added_by_name" FROM "plugin_primaryapi_links" l LEFT JOIN "users" u ON u."id" = l."added_by" WHERE l."workspace_id" = $1`,
      [workspaceId],
    );
    return rows[0] ?? null;
  }

  /** The signing secret for PrimaryAPI's events: the server's, or that of the link with `hookId`. */
  async eventSecret(hookId: string | null): Promise<{ secret: string; workspaceId: string | null } | null> {
    if (!hookId) return this.env.PRIMARYAPI_WEBHOOK_SECRET ? { secret: this.env.PRIMARYAPI_WEBHOOK_SECRET, workspaceId: null } : null;
    const rows: Array<{ workspace_id: string; webhook_secret_sealed: string | null }> = await this.db.query(
      `SELECT "workspace_id", "webhook_secret_sealed" FROM "plugin_primaryapi_links" WHERE "hook_id" = $1`,
      [hookId],
    );
    const row = rows[0];
    if (!row?.webhook_secret_sealed) return null;
    try {
      return { secret: openSecretValue(row.webhook_secret_sealed, this.kek, `primaryapi-webhook-secret:${row.workspace_id}`), workspaceId: row.workspace_id };
    } catch {
      return null;
    }
  }

  /** Cents per PrimaryAPI credit for a workspace's calls ("Spend"). */
  async centsPerCredit(workspaceId: string, key: string): Promise<number> {
    if (this.env.PLUGIN_CREDIT_CENTS !== undefined) return this.env.PLUGIN_CREDIT_CENTS;
    const known = this.prices.get(workspaceId);
    if (known && Date.now() - known.at < PRICE_CACHE_MS) return known.centsPerCredit;
    try {
      const balance = await this.client!.balance(key);
      const centsPerCredit = balance.creditPriceUsd * 100;
      this.prices.set(workspaceId, { at: Date.now(), centsPerCredit });
      return centsPerCredit;
    } catch {
      // PrimaryAPI's list price for pay as you go ($5 a thousand) until its own answer comes.
      return known?.centsPerCredit ?? 0.5;
    }
  }

  /** The link as Settings › Plugins shows it (W124a, W124b). */
  async view(actor: Actor, workspaceId: string): Promise<PrimaryApiLinkView> {
    const membership = await this.access.membership(actor, workspaceId);
    const mode = this.mode;
    const base = { redirectBase: `${this.env.API_PUBLIC_URL}/oauth` };
    if (mode !== 'workspace') {
      return { mode, status: mode === 'deployment' ? 'connected' : 'none', host: null, key: null, account: null, apps: null, links: null, ...base };
    }
    const row = await this.linkRow(workspaceId);
    const host = new URL(this.env.WEB_URL).host;
    const status = row ? row.status : 'none';
    const manager = membership.role !== 'member';
    if (!manager || !row) return { mode, status, host, key: null, account: null, apps: null, links: this.links(), ...base };
    const key = await this.keyFor(workspaceId);
    let info: { workspaceName: string | null; plan: { name: string; interval: string } | null } = { workspaceName: null, plan: null };
    let balance: { credits: number } | null = null;
    if (key) {
      info = await this.client!.checkKey(key).catch(() => info);
      balance = await this.client!.balance(key).then((b) => ({ credits: b.credits })).catch(() => null);
    }
    const used: Array<{ credits: string | null }> = await this.db.query(
      `SELECT COALESCE(SUM("credits"), 0) AS "credits" FROM "plugin_calls" WHERE "workspace_id" = $1 AND "created_at" >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'`,
      [workspaceId],
    );
    return {
      mode,
      status,
      host,
      key: {
        last4: row.key_last4,
        addedBy: row.added_by ? { userId: row.added_by, name: row.added_by_name ?? '' } : null,
        addedAt: row.added_at.toISOString(),
      },
      account: { ...info, balance, usedThisMonth: { credits: Number(used[0]?.credits ?? 0) } },
      // Until PrimaryAPI lets a key read its apps ("Until PrimaryAPI offers it", item 7).
      apps: null,
      links: this.links(),
      ...base,
    };
  }

  private links(): PrimaryApiLinkView['links'] {
    const web = this.env.PRIMARYAPI_WEB_URL;
    return { dashboard: `${web}/dashboard`, keys: `${web}/dashboard/keys`, topUp: `${web}/dashboard/billing`, addApp: `${web}/dashboard/connected-apps/apps` };
  }

  /** Saves a workspace's key (owners only), after PrimaryAPI accepts it; registers the events endpoint. */
  async setKey(actor: Actor, workspaceId: string, key: string): Promise<PrimaryApiLinkView> {
    const membership = await this.access.membership(actor, workspaceId);
    if (actor.apiKey) throw forbidden('A PrimaryAPI key is set by an owner, signed in, not with an API key.');
    if (membership.role !== 'owner') throw forbidden('Only owners can set the PrimaryAPI key: it spends PrimaryAPI credits.');
    if (this.mode !== 'workspace') {
      throw conflict(this.mode === 'deployment' ? 'This server connects accounts for you.' : 'This server connects no accounts through PrimaryAPI.');
    }
    const trimmed = key.trim();
    if (!/^[\x21-\x7E]{16,512}$/.test(trimmed)) throw invalid('Paste the whole PrimaryAPI key: it has no spaces.', { field: 'key' });
    const client = this.client!;
    let secret: string;
    try {
      await client.checkKey(trimmed);
      secret = await client.webhookSecret(trimmed);
    } catch (error) {
      if (error instanceof PrimaryApiError && error.status === 401) throw invalid("PrimaryAPI doesn't know this key. Copy it again from PrimaryAPI.", { field: 'key' });
      if (error instanceof PrimaryApiError && error.status === 403) {
        throw invalid('This key needs full access, and Connected apps turned on, to connect accounts. Change it in PrimaryAPI, or make another.', { field: 'key' });
      }
      throw unavailable("PrimaryAPI can't be reached right now, so the key wasn't saved. Try again shortly.");
    }

    const previous = await this.linkRow(workspaceId);
    const hookId = previous?.hook_id ?? newHookId();
    let endpointId: string | null = null;
    try {
      endpointId = (
        await client.createWebhookEndpoint(trimmed, {
          url: `${this.env.API_PUBLIC_URL}/v1/plugins/primaryapi/events/${hookId}`,
          events: [...PRIMARYAPI_EVENTS],
          description: 'Otterflo',
        })
      ).id;
    } catch (error) {
      // A server PrimaryAPI can't reach (a private network): status is synced instead ("Keeping status").
      this.logger.warn(`Workspace ${workspaceId}: PrimaryAPI's webhook endpoint wasn't registered: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (previous?.webhook_endpoint_id) {
      const old = await this.keyFor(workspaceId);
      if (old) await client.deleteWebhookEndpoint(old, previous.webhook_endpoint_id).catch(() => undefined);
    }
    await this.db.query(
      `INSERT INTO "plugin_primaryapi_links" ("workspace_id", "key_sealed", "key_last4", "added_by", "added_at", "webhook_secret_sealed", "webhook_endpoint_id", "hook_id", "status", "checked_at")
       VALUES ($1, $2, $3, $4, now(), $5, $6, $7, 'connected', now())
       ON CONFLICT ("workspace_id") DO UPDATE SET "key_sealed" = EXCLUDED."key_sealed", "key_last4" = EXCLUDED."key_last4", "added_by" = EXCLUDED."added_by",
         "added_at" = now(), "webhook_secret_sealed" = EXCLUDED."webhook_secret_sealed", "webhook_endpoint_id" = EXCLUDED."webhook_endpoint_id",
         "status" = 'connected', "checked_at" = now()`,
      [
        workspaceId,
        sealSecretValue(trimmed, this.kek, `primaryapi-key:${workspaceId}`),
        last4(trimmed),
        actor.userId,
        sealSecretValue(secret, this.kek, `primaryapi-webhook-secret:${workspaceId}`),
        endpointId,
        hookId,
      ],
    );
    this.prices.delete(workspaceId);
    this.logger.log(`Workspace ${workspaceId}: PrimaryAPI key ending ${last4(trimmed)} saved by ${displayName(actor)}`);
    return this.view(actor, workspaceId);
  }

  /** Removes a workspace's key (owners only). Its accounts are disconnected by the caller. */
  async removeKey(actor: Actor, workspaceId: string): Promise<boolean> {
    const membership = await this.access.membership(actor, workspaceId);
    if (actor.apiKey) throw forbidden('A PrimaryAPI key is removed by an owner, signed in, not with an API key.');
    if (membership.role !== 'owner') throw forbidden('Only owners can remove the PrimaryAPI key.');
    const row = await this.linkRow(workspaceId);
    if (!row) return false;
    const key = await this.keyFor(workspaceId);
    if (key && row.webhook_endpoint_id) await this.client?.deleteWebhookEndpoint(key, row.webhook_endpoint_id).catch(() => undefined);
    await this.db.query(`DELETE FROM "plugin_primaryapi_links" WHERE "workspace_id" = $1`, [workspaceId]);
    this.prices.delete(workspaceId);
    return true;
  }

  /** Notes what PrimaryAPI said of the key on a call: refused (401) or not. */
  async noteKeyStatus(workspaceId: string, status: 'connected' | 'key_refused' | 'unreachable'): Promise<void> {
    if (this.mode !== 'workspace') return;
    await this.db.query(`UPDATE "plugin_primaryapi_links" SET "status" = $2, "checked_at" = now() WHERE "workspace_id" = $1 AND "status" <> $2`, [workspaceId, status]);
  }
}
