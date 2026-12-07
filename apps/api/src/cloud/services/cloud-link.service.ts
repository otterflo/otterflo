import { randomUUID, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request } from 'express';
import type { DataSource } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import type { Auth } from '../../auth/lib/auth.options.js';
import { AUTH } from '../../auth/lib/auth.tokens.js';
import { AppError, conflict, forbidden, invalid, notFound, unauthorized, unavailable } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import type { CloudCredentials } from '../lib/cloud-client.js';
import {
  challengeOf,
  CloudError,
  type CloudServiceName,
  hashLinkState,
  isService,
  KEY_PATTERN,
  keyLast4,
  LINK_STATE_PATTERN,
  linkPageUrl,
  newLinkState,
  newVerifier,
  SERVICES,
} from '../lib/cloud-wire.js';
import type { LinkRequestStatus } from '../entities/cloud-link-request.entity.js';
import type { LinkLimit, LinkServices } from '../entities/cloud-link.entity.js';
import { resetsOn } from '../lib/plan-limits.js';
import { type CloudInstance, CloudService, type LinkRow, planColumns, STORAGE_IN_USE_MS } from './cloud.service.js';
import { Keyring, type Sealer } from '../../encryption/lib/keyring.js';

/** A link request lasts this long (contracts/cloud-services.md, "Sign-in and return"). */
const REQUEST_MINUTES = 30;
/** Usage is read from the cloud at most this often. */
const USAGE_CACHE_MS = 60_000;
/** The approval's return reads the instance at most this often (anyone can open the address). */
const APPROVE_READ_MS = 60_000;

export type ServiceState = 'ok' | 'off' | 'not_approved' | 'plan_limit' | 'unavailable';

export interface CloudLinkView {
  mode: 'hosted' | 'self_hosted' | 'off';
  status: 'none' | 'linked' | 'key_refused' | 'revoked' | 'unreachable' | 'upgrade_required';
  /** When `status` last changed, and why (`account`: revoked on app.otterflo.com). */
  statusAt: string | null;
  statusReason: string | null;
  checkedAt: string | null;
  canManage: boolean;
  server: { id: string; name: string; host: string } | null;
  account: { name: string; plan: { name: string } | null } | null;
  linkedBy: { userId: string; name: string } | null;
  linkedAt: string | null;
  key: { last4: string; source: 'link' | 'pasted' | 'environment' } | null;
  services: Record<CloudServiceName, { on: boolean; approved: boolean; state: ServiceState; message: string | null; inUse?: boolean }>;
  /** Plan limits near or reached (`usage.limit`), for the banners. */
  limits: Array<{ service: string; meter: string; state: 'warning' | 'reached'; resetsAt: string }>;
  usage: {
    month: string;
    plugins: { calls: number };
    models: { inputTokens: number; outputTokens: number; allowance: { used: number; limit: number | null } };
    github: { gitBytes: number };
    storage: { bytes: number };
  } | null;
  links: { manage: string; billing: string } | null;
}

export interface LinkRequestView {
  id: string;
  status: LinkRequestStatus;
  reason: string | null;
}

interface RequestRow {
  id: string;
  user_id: string;
  state_hash: string;
  verifier_sealed: string;
  services: string[];
  status: LinkRequestStatus;
  reason: string | null;
  expires_at: Date;
}

const SERVICE_WORDS: Record<CloudServiceName, string> = { plugins: 'plugins', models: 'models', github: 'GitHub', storage: 'storage' };

/** The link's limits as CloudLink shows them: what the banners need, never how they're worded. */
function limitsView(row: { limits: LinkLimit[] } | null): CloudLinkView['limits'] {
  return (row?.limits ?? []).map(({ service, meter, state, resetsAt }) => ({ service, meter, state, resetsAt }));
}

function sameSecret(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Linking a self-hosted server to Otterflo Cloud (contracts/cloud-services.md, "Linking a
 * self-hosted server"): sign-in and return with PKCE, a pasted key, the key from the environment,
 * the services' switches, rotation, unlinking (refused while storage is in use), what Settings ›
 * Otterflo Cloud shows, and the storage service's credentials.
 */
@Injectable()
export class CloudLinkService {
  private readonly logger = new Logger(CloudLinkService.name);
  private readonly sealer: Sealer;
  private usageCache: { at: number; instanceId: string; value: CloudLinkView['usage'] } | null = null;
  private approveReadAt = 0;

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly cloud: CloudService,
    @Inject(AUTH) private readonly auth: Auth,
    @InjectEnv() private readonly env: Env,
    keyring: Keyring,
  ) {
    this.sealer = keyring.sealer('secret-value');
  }

  // --- who --------------------------------------------------------------------------------------

  /** A server admin, signed in in a browser (not an API key or a run). */
  private async admin(actor: Actor, what: string): Promise<void> {
    if (actor.apiKey || actor.run) throw forbidden(`${what} needs a server admin signed in, in a browser: not an API key.`);
    if (!(await this.cloud.isServerAdmin(actor))) throw forbidden(`Only server admins can ${what.toLowerCase()}.`);
  }

  private selfHostedOnly(what: string): void {
    if (this.cloud.mode === 'off') throw conflict('This server never talks to Otterflo Cloud (OTTERFLO_CLOUD=off).');
    if (this.cloud.mode === 'hosted') throw conflict(`Hosted Otterflo has no link to ${what}.`);
  }

  // --- the view ---------------------------------------------------------------------------------

  /** `GET /v1/server/cloud`: everyone signed in sees the link; server admins see every field. */
  async view(actor: Actor): Promise<CloudLinkView> {
    const mode = this.cloud.mode;
    const canManage = mode === 'self_hosted' && !actor.apiKey && !actor.run && (await this.cloud.isServerAdmin(actor));
    const row = mode === 'off' ? null : await this.cloud.link(true);
    const status: CloudLinkView['status'] = row ? row.status : 'none';
    const services = this.servicesView(row, mode);
    if (mode !== 'self_hosted') {
      return { mode, status: mode === 'off' ? 'none' : status, statusAt: null, statusReason: null, checkedAt: null, canManage: false, server: null, account: null, linkedBy: null, linkedAt: null, key: null, services, limits: limitsView(row), usage: null, links: null };
    }
    const serverId = await this.cloud.serverId();
    const linked = !!row && row.status !== 'revoked';
    return {
      mode,
      status,
      statusAt: row ? new Date(row.status_at).toISOString() : null,
      statusReason: row?.status_reason ?? null,
      checkedAt: row?.checked_at ? new Date(row.checked_at).toISOString() : null,
      canManage,
      server: { id: serverId, name: row?.name ?? (await this.cloud.defaultName()), host: this.cloud.webHost },
      account: row && row.account_name ? { name: row.account_name, plan: row.plan_name ? { name: row.plan_name } : null } : null,
      linkedBy: row?.linked_by ? { userId: row.linked_by, name: row.linked_by_name ?? '' } : null,
      linkedAt: row?.linked_at && row.key_source !== 'environment' ? new Date(row.linked_at).toISOString() : null,
      key: canManage && row && row.key_last4 && row.key_source !== 'service' ? { last4: row.key_last4, source: row.key_source } : null,
      services,
      limits: limitsView(row),
      usage: canManage && linked ? await this.usage(row!) : null,
      links: row ? { manage: `${this.env.OTTERFLO_CLOUD_WEB_URL}/account/servers/${encodeURIComponent(row.instance_id)}`, billing: `${this.env.OTTERFLO_CLOUD_WEB_URL}/account/billing` } : null,
    };
  }

  private servicesView(row: LinkRow | null, mode: CloudLinkView['mode']): CloudLinkView['services'] {
    const inUse = this.storageInUse(row);
    const out = {} as CloudLinkView['services'];
    for (const service of SERVICES) {
      const switchOf = row?.services[service];
      const on = !!switchOf?.on;
      const approved = mode === 'hosted' ? !!switchOf?.approved : !!switchOf?.approved;
      let state: ServiceState = 'ok';
      let message: string | null = null;
      const limit = row?.limits.find((one) => one.service === service && one.state === 'reached' && new Date(one.resetsAt).getTime() > Date.now());
      if (mode === 'off' || !row) {
        state = 'off';
      } else if (!approved) {
        state = 'not_approved';
        message = `Not approved for this key yet: approve ${SERVICE_WORDS[service]} on app.otterflo.com.`;
      } else if (!on) {
        state = 'off';
        message = service === 'plugins' ? 'Off: app accounts can’t be used; IMAP, GitHub and databases work.' : `Off on this server.`;
      } else if (row.status !== 'linked') {
        state = 'unavailable';
        message = row.status === 'unreachable' ? 'Otterflo Cloud can’t be reached right now.' : null;
      } else if (limit) {
        state = 'plan_limit';
        // Past the allowance with no credit left (contracts/plans-and-billing.md, "At each limit"); before billing, nothing
        // to buy, so when it resets ("The alpha's spend guard", "Words").
        message =
          limit.mode === 'billing'
            ? `This server’s Otterflo account has used its ${limit.meter.replace(/_/g, ' ')} until ${new Date(limit.resetsAt).toISOString().slice(0, 10)}. A server admin can add credit or change the plan on app.otterflo.com.`
            : `This server’s Otterflo account has used its ${limit.meter.replace(/_/g, ' ')} for this period. It resets on ${resetsOn(limit.resetsAt)}.`;
      }
      out[service] = { on, approved, state, message, ...(service === 'storage' ? { inUse } : {}) };
    }
    return out;
  }

  private storageInUse(row: LinkRow | null): boolean {
    return !!row?.storage_used_at && Date.now() - new Date(row.storage_used_at).getTime() < STORAGE_IN_USE_MS;
  }

  private async usage(row: LinkRow): Promise<CloudLinkView['usage']> {
    if (this.usageCache && this.usageCache.instanceId === row.instance_id && Date.now() - this.usageCache.at < USAGE_CACHE_MS) return this.usageCache.value;
    try {
      const { body } = await this.cloud.client.request<NonNullable<CloudLinkView['usage']>>({ method: 'GET', path: '/v1/instance/usage' });
      this.usageCache = { at: Date.now(), instanceId: row.instance_id, value: body };
      return body;
    } catch {
      return this.usageCache?.instanceId === row.instance_id ? this.usageCache.value : null;
    }
  }

  // --- sign-in and return -----------------------------------------------------------------------

  private parseServices(input: unknown): CloudServiceName[] {
    if (input === undefined || input === null) return [...SERVICES];
    const list = Array.isArray(input) ? input : null;
    if (!list || !list.length || !list.every(isService)) throw invalid(`services lists some of: ${SERVICES.join(', ')}.`, { field: 'services' });
    return SERVICES.filter((service) => list.includes(service));
  }

  /** `POST /v1/server/cloud/link`: a link request and the link page's address (step 1). */
  async start(actor: Actor, input: { services?: unknown }): Promise<{ id: string; url: string; expiresAt: string }> {
    this.selfHostedOnly('start');
    if (this.cloud.keyFromEnvironment) throw conflict('This server is linked by its settings (OTTERFLO_CLOUD_KEY). Change them to link another way.');
    await this.admin(actor, 'Link this server');
    const services = this.parseServices(input.services);
    const state = newLinkState();
    const verifier = newVerifier();
    const id = randomUUID();
    const expiresAt = new Date(Date.now() + REQUEST_MINUTES * 60_000);
    await this.db.query(
      `INSERT INTO "cloud_link_requests" ("id", "user_id", "state_hash", "verifier_sealed", "services", "expires_at") VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, actor.userId, hashLinkState(state), this.sealer.seal(verifier, `cloud-link-verifier:${id}`), JSON.stringify(services), expiresAt],
    );
    const row = await this.cloud.link();
    const url = linkPageUrl(this.linkPage(), {
      serverId: await this.cloud.serverId(),
      name: row?.name ?? (await this.cloud.defaultName()),
      host: this.cloud.webHost,
      returnUrl: `${this.env.API_PUBLIC_URL}/v1/server/cloud/link/return`,
      state,
      challenge: challengeOf(verifier),
      services,
      version: this.cloud.release,
    });
    return { id, url, expiresAt: expiresAt.toISOString() };
  }

  /** app.otterflo.com/link, or the fake's page in the API with `OTTERFLO_CLOUD=fake`. */
  private linkPage(): string {
    return this.cloud.fake ? `${this.env.API_PUBLIC_URL}/v1/server/cloud/fake/link` : `${this.env.OTTERFLO_CLOUD_WEB_URL}/link`;
  }

  private async requestRow(id: string): Promise<RequestRow | null> {
    if (!isUuid(id)) return null;
    const rows: RequestRow[] = await this.db.query(`SELECT * FROM "cloud_link_requests" WHERE "id" = $1`, [id]);
    return rows[0] ?? null;
  }

  private async finish(id: string, status: Exclude<LinkRequestStatus, 'pending'>, reason: string | null): Promise<void> {
    await this.db.query(`UPDATE "cloud_link_requests" SET "status" = $2, "reason" = $3, "finished_at" = now() WHERE "id" = $1 AND "status" = 'pending'`, [id, status, reason]);
  }

  /** `GET /v1/server/cloud/link/:id`: its person polls it every 2 seconds while they wait. */
  async request(actor: Actor, id: string): Promise<LinkRequestView> {
    let row = await this.requestRow(id);
    if (!row || row.user_id !== actor.userId || actor.apiKey) throw notFound('Link request not found.');
    if (row.status === 'pending' && new Date(row.expires_at).getTime() <= Date.now()) {
      await this.finish(row.id, 'expired', 'expired');
      row = (await this.requestRow(id))!;
    }
    return { id: row.id, status: row.status, reason: row.reason };
  }

  async cancel(actor: Actor, id: string): Promise<void> {
    const row = await this.requestRow(id);
    if (!row || row.user_id !== actor.userId || actor.apiKey) throw notFound('Link request not found.');
    await this.finish(row.id, 'canceled', null);
  }

  /**
   * `GET /v1/server/cloud/link/return` (step 4). Public: the state is the authority. The person
   * must be signed in here as the server admin who started it; the code is exchanged once, with
   * the verifier. Answers where the browser goes: `WEB_URL/link-done?status=…`.
   */
  async return(req: Request, query: Record<string, unknown>): Promise<string> {
    const done = (status: 'linked' | 'error', reason?: string) => {
      const url = new URL(`${this.env.WEB_URL}/link-done`);
      url.searchParams.set('status', status);
      if (reason) url.searchParams.set('reason', reason);
      return url.toString();
    };
    const state = typeof query.state === 'string' ? query.state : '';
    if (!LINK_STATE_PATTERN.test(state)) return done('error', 'not_found');
    const rows: RequestRow[] = await this.db.query(`SELECT * FROM "cloud_link_requests" WHERE "state_hash" = $1`, [hashLinkState(state)]);
    const row = rows[0];
    if (!row) return done('error', 'not_found');
    if (row.status !== 'pending') return row.status === 'linked' ? done('linked') : done('error', row.reason ?? row.status);
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      await this.finish(row.id, 'expired', 'expired');
      return done('error', 'expired');
    }
    if (typeof query.error === 'string') {
      const reason = /^[a-z_]{1,40}$/.test(query.error) ? query.error : 'access_denied';
      await this.finish(row.id, 'failed', reason);
      return done('error', reason);
    }
    // Only the server admin who started it, signed in here, finishes it; anyone else changes nothing.
    const session = await this.auth.api.getSession({ headers: fromNodeHeaders(req.headers) }).catch(() => null);
    const person = session ? { userId: session.user.id, email: session.user.email } : null;
    if (!person || person.userId !== row.user_id || !(await this.cloud.isServerAdmin(person))) return done('error', 'wrong_person');
    const code = typeof query.code === 'string' ? query.code.slice(0, 200) : '';
    if (!code) {
      await this.finish(row.id, 'failed', 'invalid_grant');
      return done('error', 'invalid_grant');
    }
    let verifier: string;
    try {
      verifier = this.sealer.openText(row.verifier_sealed, `cloud-link-verifier:${row.id}`);
    } catch {
      await this.finish(row.id, 'failed', 'internal');
      return done('error', 'internal');
    }
    const serverId = await this.cloud.serverId();
    let answer: { instanceId: string; key: string; account: { name: string }; plan: { id?: string; name: string; features?: string[] } | null; services: string[]; eventsSecret: string };
    try {
      answer = (await this.cloud.client.request<typeof answer>({ method: 'POST', path: '/v1/instance/link-codes/exchange', body: { code, verifier, serverId }, auth: 'none' })).body;
    } catch (error) {
      const reason = error instanceof CloudError ? (error.status === 0 || error.status >= 500 ? 'unreachable' : error.code) : 'internal';
      await this.finish(row.id, 'failed', reason);
      return done('error', reason);
    }
    const services = SERVICES.filter((service) => answer.services.includes(service));
    await this.store({
      instanceId: answer.instanceId,
      key: answer.key,
      source: 'link',
      account: answer.account?.name ?? null,
      plan: answer.plan ?? null,
      services: Object.fromEntries(SERVICES.map((service) => [service, { on: services.includes(service), approved: services.includes(service) }])),
      linkedBy: row.user_id,
      eventsSecret: answer.eventsSecret,
    });
    await this.finish(row.id, 'linked', null);
    this.logger.log(`Linked to Otterflo Cloud as instance ${answer.instanceId}, key ending ${keyLast4(answer.key)}`);
    return done('linked');
  }

  /**
   * Keeps a new key (sealed) and its instance; the key it replaces is revoked once the new one is
   * stored, and accounts made through the old instance can't be used any more.
   */
  private async store(input: {
    instanceId: string;
    key: string;
    source: 'link' | 'pasted';
    account: string | null;
    /** The account's plan as the cloud sent it (planColumns reads it). */
    plan: unknown;
    services: LinkServices;
    linkedBy: string;
    eventsSecret: string | null;
  }): Promise<void> {
    const serverId = await this.cloud.serverId();
    const previous = await this.cloud.link(true);
    const previousCredentials = await this.cloud.credentials();
    const name = previous?.name ?? (await this.cloud.defaultName());
    await this.db.transaction(async (manager) => {
      await manager.query(`DELETE FROM "cloud_links"`);
      await manager.query(
        `INSERT INTO "cloud_links" ("id", "instance_id", "key_sealed", "key_last4", "key_source", "name", "account_name", "plan_name", "plan_id", "plan_features", "services", "linked_by", "linked_at", "status", "checked_at", "events_cursor", "events_secret_sealed")
         VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now(), 'linked', now(), 0, $12)`,
        [
          input.instanceId,
          this.cloud.sealKey(input.key, serverId),
          keyLast4(input.key),
          input.source,
          name,
          input.account,
          ...planColumns(input.plan),
          JSON.stringify(input.services),
          input.linkedBy,
          input.eventsSecret ? this.cloud.sealEventsSecret(input.eventsSecret, serverId) : null,
        ],
      );
    });
    this.cloud.invalidate();
    this.cloud.forgetRegistrations();
    this.usageCache = null;
    if (previous && previous.instance_id !== input.instanceId) {
      // The old instance's accounts and GitHub link were the old link's.
      await this.cloud.revokedEffects();
      if (previousCredentials && previous.status !== 'revoked') {
        await this.cloud.client.request({ method: 'DELETE', path: '/v1/instance', auth: { credentials: previousCredentials }, idempotencyKey: `of-unlink-${randomUUID()}` }).catch((error: unknown) => {
          this.logger.warn(`The replaced Otterflo Cloud key wasn't revoked: ${error instanceof Error ? error.message : String(error)}`);
        });
      }
    }
    await this.cloud.putInstance(name).catch((error: unknown) => this.logger.warn(`PUT /v1/instance after linking: ${String(error)}`));
    await this.cloud.registerAll().catch((error: unknown) => this.logger.warn(`Registering workspaces after linking: ${String(error)}`));
  }

  // --- a pasted key -----------------------------------------------------------------------------

  /** `PUT /v1/server/cloud/key`: checked with `GET /v1/instance` before it is kept. */
  async paste(actor: Actor, key: unknown): Promise<CloudLinkView> {
    this.selfHostedOnly('paste a key into');
    if (this.cloud.keyFromEnvironment) throw conflict('This server is linked by its settings (OTTERFLO_CLOUD_KEY). Change them instead.');
    await this.admin(actor, 'Paste an Otterflo Cloud key');
    const trimmed = typeof key === 'string' ? key.trim() : '';
    if (!KEY_PATTERN.test(trimmed)) throw invalid('Paste the whole key: it starts with ofck_live_ and has no spaces.', { field: 'key' });
    const credentials: CloudCredentials = { authorization: `Bearer ${trimmed}`, serverId: await this.cloud.serverId() };
    let instance: CloudInstance;
    try {
      instance = await this.cloud.readInstance(credentials);
    } catch (error) {
      if (error instanceof CloudError && error.code === 'server_mismatch') throw new AppError('server_mismatch', 'This key belongs to another Otterflo server. Make a new key for this one on app.otterflo.com.', 403);
      if (error instanceof CloudError && (error.status === 401 || error.status === 400 || error.status === 403)) {
        throw invalid("Otterflo Cloud doesn't accept this key. Copy it again from Linked servers on app.otterflo.com.", { field: 'key', reason: error.code });
      }
      throw unavailable("Otterflo Cloud can't be reached right now, so the key wasn't kept. Try again shortly.");
    }
    if (instance.status !== 'active') throw invalid('This key’s server was unlinked or revoked on app.otterflo.com. Make a new key.', { field: 'key' });
    await this.store({
      instanceId: instance.id,
      key: trimmed,
      source: 'pasted',
      account: instance.account?.name ?? null,
      plan: instance.plan ?? null,
      services: this.cloud.servicesFrom(instance, null),
      linkedBy: actor.userId,
      eventsSecret: null,
    });
    this.logger.log(`Otterflo Cloud key ending ${keyLast4(trimmed)} pasted by ${displayName(actor)}`);
    return this.view(actor);
  }

  // --- switches, rotation, unlinking ------------------------------------------------------------

  /** `PATCH /v1/server/cloud`: the server's name and its services' switches. */
  async update(actor: Actor, input: { name?: unknown; services?: unknown }): Promise<{ status: 200; view: CloudLinkView } | { status: 202; url: string }> {
    this.selfHostedOnly('change');
    await this.admin(actor, 'Change the link');
    const row = await this.cloud.link(true);
    if (!row) throw conflict('Link this server first.');
    let name = row.name;
    if (input.name !== undefined) {
      if (typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 120 || /[\r\n]/.test(input.name)) throw invalid('A name is one line, 1 to 120 characters.', { field: 'name' });
      name = input.name.trim();
    }
    const services: LinkServices = { ...row.services };
    const toApprove: CloudServiceName[] = [];
    if (input.services !== undefined) {
      if (!input.services || typeof input.services !== 'object' || Array.isArray(input.services)) throw invalid('services is an object of service and true or false.', { field: 'services' });
      for (const [service, on] of Object.entries(input.services as Record<string, unknown>)) {
        if (!isService(service) || typeof on !== 'boolean') throw invalid(`services takes ${SERVICES.join(', ')}, each true or false.`, { field: 'services' });
        const current = services[service] ?? { on: false, approved: false };
        if (on && !current.approved) toApprove.push(service);
        services[service] = { ...current, on };
      }
    }
    await this.db.query(`UPDATE "cloud_links" SET "name" = $1, "services" = $2, "updated_at" = now() WHERE "id" = 1`, [name, JSON.stringify(services)]);
    this.cloud.invalidate();
    if (name !== row.name) await this.cloud.putInstance(name).catch((error: unknown) => this.logger.warn(`PUT /v1/instance after a rename: ${String(error)}`));
    if (toApprove.length) {
      // The account approves them on app.otterflo.com; `instance.updated` brings them back.
      const page = this.cloud.fake ? `${this.env.API_PUBLIC_URL}/v1/server/cloud/fake/approve` : `${this.env.OTTERFLO_CLOUD_WEB_URL}/link`;
      const url = new URL(page);
      url.searchParams.set('server', await this.cloud.serverId());
      url.searchParams.set('instance', row.instance_id);
      url.searchParams.set('services', toApprove.join(','));
      url.searchParams.set('approve', '1');
      // Where the account's page sends the browser once it has answered.
      url.searchParams.set('return', this.approveReturnUrl);
      return { status: 202, url: url.toString() };
    }
    return { status: 200, view: await this.view(actor) };
  }

  /** `POST /v1/server/cloud/key/rotate`: a new key; the cloud ends the old one at the new one's first use, at most 24 hours later. */
  async rotate(actor: Actor): Promise<CloudLinkView> {
    this.selfHostedOnly('rotate');
    if (this.cloud.keyFromEnvironment) throw conflict('This server’s key comes from its settings (OTTERFLO_CLOUD_KEY): rotate it there.');
    await this.admin(actor, 'Rotate the key');
    const row = await this.cloud.link(true);
    if (!row?.key_sealed || row.status === 'revoked') throw conflict('Link this server first.');
    let answer: { key: string };
    try {
      answer = (await this.cloud.client.request<{ key: string }>({ method: 'POST', path: '/v1/instance/keys', idempotencyKey: `of-rotate-${randomUUID()}` })).body;
    } catch (error) {
      throw this.refusal(error);
    }
    const serverId = await this.cloud.serverId();
    await this.db.query(`UPDATE "cloud_links" SET "key_sealed" = $1, "key_last4" = $2, "updated_at" = now() WHERE "id" = 1`, [this.cloud.sealKey(answer.key, serverId), keyLast4(answer.key)]);
    this.cloud.invalidate();
    // The new key's first use ends the old one.
    await this.cloud.readInstance().catch(() => undefined);
    this.logger.log(`Otterflo Cloud key rotated by ${displayName(actor)}: now ending ${keyLast4(answer.key)}`);
    return this.view(actor);
  }

  /** `DELETE /v1/server/cloud`: the key is revoked at once. Refused while storage is in use. */
  async unlink(actor: Actor): Promise<void> {
    this.selfHostedOnly('unlink');
    if (this.cloud.keyFromEnvironment) throw conflict('This server is linked by its settings (OTTERFLO_CLOUD_KEY): remove it there.');
    await this.admin(actor, 'Unlink this server');
    const row = await this.cloud.link(true);
    if (!row) return;
    if (this.storageInUse(row)) {
      throw new AppError('storage_in_use', 'This server keeps its files in Otterflo Cloud storage. Move them first (otterflo-storage migrate), then unlink.', 409);
    }
    if (row.status !== 'revoked') {
      try {
        await this.cloud.client.request({ method: 'DELETE', path: '/v1/instance', idempotencyKey: `of-unlink-${randomUUID()}` });
      } catch (error) {
        // A key the cloud already refuses is as good as revoked.
        if (!(error instanceof CloudError && error.status === 401)) throw this.refusal(error);
      }
    }
    await this.db.query(`DELETE FROM "cloud_links"`);
    this.cloud.invalidate();
    this.cloud.forgetRegistrations();
    await this.cloud.revokedEffects();
    this.logger.log(`Unlinked from Otterflo Cloud by ${displayName(actor)}`);
  }

  private refusal(error: unknown): Error {
    if (!(error instanceof CloudError)) return error instanceof Error ? error : new Error(String(error));
    if (error.status === 0 || error.status >= 500) return unavailable("Otterflo Cloud can't be reached right now. Try again shortly.");
    if (error.code === 'not_linked') return conflict('Link this server first.');
    if (error.status === 426) return new AppError('upgrade_required', error.message, 426);
    if (error.status === 401) return new AppError(error.code === 'instance_revoked' ? 'instance_revoked' : 'unauthorized', error.message, 401);
    return new AppError(error.code === 'server_mismatch' ? 'server_mismatch' : 'conflict', error.message, error.status === 403 ? 403 : 409);
  }

  // --- the storage service's credentials --------------------------------------------------------

  /**
   * `POST /internal/cloud/storage-credentials` (contracts/object-storage.md, "Otterflo Cloud
   * credentials"): short-lived S3 credentials for the instance's own prefix, for the storage
   * service only (its service token). On a self-hosted server, asking marks storage in use, so
   * unlinking waits for a move. Hosted asks as one more instance, with Otterflo Cloud's service
   * token: its own file service stores through Otterflo Cloud too (`STORAGE_BACKEND=otterflo-cloud`).
   */
  async storageCredentials(authorization: string | undefined): Promise<Record<string, unknown>> {
    const token = /^bearer\s+/i.test(authorization ?? '') ? authorization!.replace(/^bearer\s+/i, '').trim() : '';
    if (!token || !sameSecret(token, this.env.STORAGE_SERVICE_TOKEN)) throw unauthorized('Send the storage service token: Authorization: Bearer <SERVICE_TOKEN>.');
    if (this.cloud.mode === 'off') throw conflict('This server never talks to Otterflo Cloud (OTTERFLO_CLOUD=off).');
    const row = await this.cloud.link(true);
    if (this.cloud.mode === 'hosted') {
      // Linked by the service token, with no switches of its own: Otterflo Cloud decides what it may use,
      // including before the start-up check has written the link's row.
      if (row?.status === 'revoked') throw new AppError('instance_revoked', 'Hosted Otterflo’s service token was refused by Otterflo Cloud.', 401);
      if (row && !row.services.storage?.approved) throw new AppError('service_off', 'Otterflo Cloud storage isn’t approved for hosted Otterflo’s service token.', 403);
    } else {
      if (!row || (!row.key_sealed && row.key_source !== 'environment')) throw conflict("This server isn't linked to Otterflo Cloud. A server admin can link it in Settings › Otterflo Cloud.");
      if (row.status === 'revoked') throw new AppError('instance_revoked', 'This server’s link to Otterflo Cloud was revoked. A server admin can link it again.', 401);
      if (!row.services.storage?.on || !row.services.storage.approved) throw new AppError('service_off', 'Otterflo Cloud storage is off for this server. A server admin can turn it on in Settings › Otterflo Cloud.', 403);
      // In use: unlinking waits for a move (hosted never unlinks).
      await this.db.query(`UPDATE "cloud_links" SET "storage_used_at" = now() WHERE "id" = 1`);
      this.cloud.invalidate();
    }
    try {
      const { body } = await this.cloud.client.request({ method: 'POST', path: '/v1/storage/credentials', body: {}, idempotencyKey: `of-storage-${randomUUID()}` });
      return body;
    } catch (error) {
      if (error instanceof CloudError && error.status > 0 && error.status < 500) {
        const code = (['service_off', 'instance_revoked', 'server_mismatch', 'upgrade_required', 'plan_limit'] as const).find((known) => known === error.code) ?? (error.status === 401 ? 'unauthorized' : 'conflict');
        throw new AppError(code, error.message, error.status === 404 ? 409 : error.status);
      }
      throw unavailable("Otterflo Cloud can't be reached right now. Try again shortly.");
    }
  }

  /** Where app.otterflo.com sends the browser after approving more services (`PATCH`'s `202`). */
  get approveReturnUrl(): string {
    return `${this.env.API_PUBLIC_URL}/v1/server/cloud/approve/return`;
  }

  /**
   * `GET /v1/server/cloud/approve/return`: the browser back from approving more services on
   * app.otterflo.com, with `status=approved` or `error=<code>`. It carries no authority (the
   * approval itself comes as `instance.updated`), so it only reads the instance again, at most
   * once a minute, so the switch is on by the time the first tab looks, and sends the browser to
   * `/link-done`.
   */
  async approveReturn(query: Record<string, unknown>): Promise<string> {
    const url = new URL(`${this.env.WEB_URL}/link-done`);
    if (query.status === 'approved' && query.error === undefined) {
      url.searchParams.set('status', 'approved');
      if (this.cloud.mode === 'self_hosted' && Date.now() - this.approveReadAt > APPROVE_READ_MS) {
        this.approveReadAt = Date.now();
        await this.cloud
          .readInstance()
          .then((instance) => this.cloud.updateFromInstance(instance))
          .catch((error: unknown) => this.logger.warn(`GET /v1/instance after an approval: ${String(error)}`));
      }
    } else {
      url.searchParams.set('status', 'not_approved');
      url.searchParams.set('reason', typeof query.error === 'string' && /^[a-z_]{1,40}$/.test(query.error) ? query.error : 'access_denied');
    }
    return url.toString();
  }

  // --- the fake's pages (OTTERFLO_CLOUD=fake) ---------------------------------------------------

  /** The fake link page: links at once, or says no with `deny=1` (or another `error`). */
  fakeLink(query: Record<string, unknown>): string {
    const fake = this.cloud.fake;
    if (!fake) throw notFound('Not found.');
    const params = new URLSearchParams(Object.entries(query).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
    if (!params.get('return')?.startsWith(`${this.env.API_PUBLIC_URL}/`)) throw invalid('This return address isn’t allowed.');
    return fake.approveLink(params, { deny: params.get('deny') === '1', error: params.get('error') ?? undefined, account: params.get('account') ?? undefined });
  }

  /**
   * The fake approval page: the account approves more services for the instance at once (or says
   * no with `deny=1`), then sends the browser to the server's `return`, as app.otterflo.com does.
   */
  async fakeApprove(query: Record<string, unknown>): Promise<string> {
    const fake = this.cloud.fake;
    if (!fake) throw notFound('Not found.');
    const back = typeof query.return === 'string' ? query.return : '';
    if (back !== this.approveReturnUrl) throw invalid('This return address isn’t allowed.');
    const url = new URL(back);
    if (query.deny === '1') {
      url.searchParams.set('error', 'access_denied');
      return url.toString();
    }
    const instance = typeof query.instance === 'string' ? query.instance : '';
    const services = (typeof query.services === 'string' ? query.services : '').split(',').filter(isService);
    fake.approveServices(instance, services);
    url.searchParams.set('status', 'approved');
    return url.toString();
  }
}
