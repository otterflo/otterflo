import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { CloudClient, type CloudCredentials } from '../lib/cloud-client.js';
import { type CloudTransport, fetchTransport } from '../lib/cloud-transport.js';
import { CloudError, type CloudServiceName, HOSTED_INSTANCE_ID, keyLast4, OTTERFLO_RELEASE, SERVICES } from '../lib/cloud-wire.js';
import { FakeCloud, type FakeCloudSeed } from '../lib/fake-cloud.js';
import type { CloudLinkStatus, KeySource, LinkLimit, LinkServices } from '../entities/cloud-link.entity.js';
import { Keyring, type Sealer } from '../../encryption/lib/keyring.js';
import { readPlanRef } from '../../billing/lib/billing-wire.js';

/** `hosted` (the service token), `self_hosted` or `off` (contracts/cloud-services.md, CloudLink). */
export type CloudMode = 'hosted' | 'self_hosted' | 'off';

/** Why a service can't be used now, in the plugins catalog's words; null when it can. */
export type ServiceBlock = 'off' | 'not_linked' | 'service_off' | 'plan_limit' | 'cloud_unreachable';

/** The link's row, as the services read it. */
export interface LinkRow {
  instance_id: string;
  key_sealed: string | null;
  key_last4: string | null;
  key_source: KeySource;
  name: string;
  account_name: string | null;
  plan_name: string | null;
  /** The account's plan's id and features (`GET /v1/instance`'s `plan`; contracts/plans-and-billing.md). */
  plan_id: string | null;
  plan_features: string[];
  services: LinkServices;
  linked_by: string | null;
  linked_by_name: string | null;
  linked_at: Date | null;
  status: CloudLinkStatus;
  status_at: Date;
  status_reason: string | null;
  checked_at: Date | null;
  events_cursor: string;
  limits: LinkLimit[];
  storage_used_at: Date | null;
}

/** How long without an answer before the link shows `unreachable` (the banner's 5 minutes). */
const UNREACHABLE_AFTER_MS = 5 * 60_000;
/** The storage service asks for credentials every hour: storage is in use while it asked within two. */
export const STORAGE_IN_USE_MS = 2 * 3_600_000;
const ROW_CACHE_MS = 2_000;

/**
 * The server's side of Otterflo Cloud (contracts/cloud-services.md): which cloud it talks to
 * (live, the fake, or none), the server's own id, the link's credentials (a sealed key, a key from
 * the environment, or hosted's service token), the base client every service uses, its link's
 * status as answers come back, and registering workspaces before their first workspace route.
 * The key never leaves the product API.
 */
@Injectable()
export class CloudService implements OnModuleInit, OnApplicationBootstrap {
  private readonly logger = new Logger(CloudService.name);
  private readonly sealer: Sealer;
  /** The fake, when `OTTERFLO_CLOUD=fake`: tests and the fake pages drive it. */
  readonly fake: FakeCloud | null;
  readonly client: CloudClient;
  private id: string | null = null;
  private cached: { at: number; row: LinkRow | null } | null = null;
  private firstFailureAt: number | null = null;
  private readonly registered = new Map<string, string>();
  private readonly registering = new Map<string, Promise<void>>();
  private readonly revokedHooks: Array<() => Promise<void>> = [];

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    @InjectEnv() private readonly env: Env,
    keyring: Keyring,
  ) {
    this.sealer = keyring.sealer('secret-value');
    let transport: CloudTransport = fetchTransport;
    if (env.OTTERFLO_CLOUD === 'fake') {
      this.fake = new FakeCloud({ serviceToken: env.OTTERFLO_CLOUD_SERVICE_TOKEN ?? null, seed: this.seed().cloud });
      transport = this.fake.transport;
    } else {
      this.fake = null;
    }
    this.client = new CloudClient({
      baseUrl: env.OTTERFLO_CLOUD_URL,
      transport,
      version: OTTERFLO_RELEASE,
      credentials: () => this.credentials(),
      ensureWorkspace: (workspaceId, force) => this.ensureWorkspace(workspaceId, force),
      observe: (outcome) => void this.observe(outcome).catch((error: unknown) => this.logger.warn(`Otterflo Cloud link status not noted: ${String(error)}`)),
    });
  }

  /** `OTTERFLO_CLOUD_FAKE_SEED`: `cloud` for the fake cloud, `connect` for its connect service. */
  seed(): { cloud?: FakeCloudSeed; connect?: Record<string, unknown> } {
    if (this.env.OTTERFLO_CLOUD !== 'fake' || !this.env.OTTERFLO_CLOUD_FAKE_SEED) return {};
    try {
      return JSON.parse(readFileSync(this.env.OTTERFLO_CLOUD_FAKE_SEED, 'utf8')) as { cloud?: FakeCloudSeed; connect?: Record<string, unknown> };
    } catch (error) {
      throw new Error(`OTTERFLO_CLOUD_FAKE_SEED can't be read: ${String(error)}`);
    }
  }

  async onModuleInit(): Promise<void> {
    await this.serverId();
  }

  /** On every start: the key from the environment or the service token, and the server's address. */
  async onApplicationBootstrap(): Promise<void> {
    if (this.mode === 'off') return;
    void this.refreshOnStart().catch((error: unknown) => this.logger.warn(`Otterflo Cloud: the start-up check didn't finish: ${error instanceof Error ? error.message : String(error)}`));
  }

  get mode(): CloudMode {
    if (this.env.OTTERFLO_CLOUD === 'off') return 'off';
    return this.env.OTTERFLO_CLOUD_SERVICE_TOKEN ? 'hosted' : 'self_hosted';
  }

  /** The key comes from `OTTERFLO_CLOUD_KEY`: no link, paste, rotate or unlink here. */
  get keyFromEnvironment(): boolean {
    return this.mode === 'self_hosted' && !!this.env.OTTERFLO_CLOUD_KEY;
  }

  get release(): string {
    return OTTERFLO_RELEASE;
  }

  /** The server's own id: made on the first start and kept (`server_identity`). */
  async serverId(): Promise<string> {
    if (this.id) return this.id;
    await this.db.query(`INSERT INTO "server_identity" ("server_id") VALUES ($1) ON CONFLICT DO NOTHING`, [randomUUID()]);
    const rows: Array<{ server_id: string }> = await this.db.query(`SELECT "server_id" FROM "server_identity" LIMIT 1`);
    this.id = rows[0]!.server_id;
    return this.id;
  }

  // --- the link's row ---------------------------------------------------------------------------

  async link(fresh = false): Promise<LinkRow | null> {
    if (!fresh && this.cached && Date.now() - this.cached.at < ROW_CACHE_MS) return this.cached.row;
    const rows: LinkRow[] = await this.db.query(
      `SELECT l.*, u."name" AS "linked_by_name" FROM "cloud_links" l LEFT JOIN "users" u ON u."id" = l."linked_by" WHERE l."id" = 1`,
    );
    const row = rows[0] ?? null;
    this.cached = { at: Date.now(), row };
    return row;
  }

  invalidate(): void {
    this.cached = null;
  }

  sealKey(key: string, serverId: string): string {
    return this.sealer.seal(key, `cloud-key:${serverId}`);
  }

  sealEventsSecret(secret: string, serverId: string): string {
    return this.sealer.seal(secret, `cloud-events-secret:${serverId}`);
  }

  /** The credentials requests carry now, or null when there is no usable link. */
  async credentials(): Promise<CloudCredentials | null> {
    if (this.mode === 'off') return null;
    const serverId = await this.serverId();
    if (this.mode === 'hosted') return { authorization: `Bearer ${this.env.OTTERFLO_CLOUD_SERVICE_TOKEN!}`, serverId };
    if (this.env.OTTERFLO_CLOUD_KEY) return { authorization: `Bearer ${this.env.OTTERFLO_CLOUD_KEY}`, serverId };
    const row = await this.link();
    if (!row?.key_sealed || row.status === 'revoked') return null;
    try {
      return { authorization: `Bearer ${this.sealer.openText(row.key_sealed, `cloud-key:${serverId}`)}`, serverId };
    } catch {
      this.logger.error("The Otterflo Cloud key can't be opened (was BETTER_AUTH_SECRET changed?). Link the server again.");
      return null;
    }
  }

  /**
   * Whether a service can be used now, and why not: the link's status, the server's switch, the
   * account's approval and the plan's limits (contracts/cloud-services.md, CloudLink `services`).
   */
  async block(service: CloudServiceName): Promise<ServiceBlock | null> {
    if (this.mode === 'off') return 'off';
    const row = await this.link();
    if (!row || row.status === 'revoked' || row.status === 'key_refused') return 'not_linked';
    if (row.status === 'unreachable' || row.status === 'upgrade_required') return 'cloud_unreachable';
    const switchOf = row.services[service];
    if (!switchOf?.on || !switchOf.approved) return 'service_off';
    if (row.limits.some((limit) => limit.service === service && limit.state === 'reached' && new Date(limit.resetsAt).getTime() > Date.now())) return 'plan_limit';
    return null;
  }

  // --- status as answers come back --------------------------------------------------------------

  /** Called with every answer to the link's credentials: keeps `status` current, writing only changes. */
  private async observe(outcome: { status: number; code: string | null }): Promise<void> {
    const row = await this.link();
    if (!row) return;
    let next: CloudLinkStatus | null = null;
    let reason: string | null = null;
    if (outcome.status === 0) {
      this.firstFailureAt ??= Date.now();
      if (Date.now() - this.firstFailureAt >= UNREACHABLE_AFTER_MS) next = 'unreachable';
    } else {
      this.firstFailureAt = null;
      if (outcome.code === 'instance_revoked') next = 'revoked';
      else if (outcome.status === 401) next = 'key_refused';
      else if (outcome.status === 426) next = 'upgrade_required';
      else if (outcome.status < 300 && row.status !== 'revoked') next = 'linked';
      if (next === 'revoked') reason = 'account';
    }
    if (next) await this.setStatus(next, reason);
  }

  /** Records a status change (and, for a revoke, what unlinking does on the server). */
  async setStatus(status: CloudLinkStatus, reason: string | null = null): Promise<void> {
    const row = await this.link();
    if (!row || row.status === status || (row.status === 'revoked' && status !== 'linked')) return;
    await this.db.query(`UPDATE "cloud_links" SET "status" = $1, "status_at" = now(), "status_reason" = $2, "checked_at" = now(), "updated_at" = now() WHERE "id" = 1`, [status, reason]);
    this.invalidate();
    this.logger.log(`Otterflo Cloud link: ${status}`);
    if (status === 'revoked') for (const hook of this.revokedHooks) await hook().catch((error: unknown) => this.logger.warn(`After a revoke: ${String(error)}`));
  }

  /** What the server does when the link ends (contracts/cloud-services.md, "What unlinking does"). */
  onRevoked(hook: () => Promise<void>): void {
    this.revokedHooks.push(hook);
  }

  async revokedEffects(): Promise<void> {
    for (const hook of this.revokedHooks) await hook().catch((error: unknown) => this.logger.warn(`After an unlink: ${String(error)}`));
  }

  // --- workspaces -------------------------------------------------------------------------------

  /**
   * Registers a workspace with the cloud before its first workspace route, and again when its
   * name or address changed (contracts/cloud-services.md, "Identity": at link, when made or
   * renamed, and on first use).
   */
  async ensureWorkspace(workspaceId: string, force = false): Promise<void> {
    // Hosted also names the workspace's first owner, whose Free storage it counts against (contracts/plans-and-billing.md,
    // "Hosted sends who"), and sends it again when that changes; a self-hosted server never sends a person.
    const rows: Array<{ name: string; slug: string; owner_user_id: string | null }> = await this.db.query(
      `SELECT w."name", w."slug",
         (SELECT m."user_id" FROM "workspace_members" m WHERE m."workspace_id" = w."id" AND m."role" LIKE '%owner%' ORDER BY m."created_at", m."user_id" LIMIT 1) AS "owner_user_id"
       FROM "workspaces" w WHERE w."id" = $1`,
      [workspaceId],
    );
    const workspace = rows[0];
    if (!workspace) return;
    const ownerUserId = this.mode === 'hosted' ? workspace.owner_user_id : null;
    const signature = `${workspace.name}\u0000${workspace.slug}\u0000${ownerUserId ?? ''}`;
    if (!force && this.registered.get(workspaceId) === signature) return;
    const pending = this.registering.get(workspaceId);
    if (pending) return pending;
    const put = this.client
      .request({
        method: 'PUT',
        path: `/v1/instance/workspaces/${workspaceId}`,
        body: { name: workspace.name, slug: workspace.slug, ...(ownerUserId ? { ownerUserId } : {}) },
        idempotencyKey: `of-ws-${workspaceId}-${randomUUID()}`,
      })
      .then(() => {
        this.registered.set(workspaceId, signature);
      })
      .finally(() => this.registering.delete(workspaceId));
    this.registering.set(workspaceId, put);
    return put;
  }

  /** Every workspace on the server, at link and in the hourly floor. */
  async registerAll(): Promise<void> {
    this.registered.clear();
    const rows: Array<{ id: string }> = await this.db.query(`SELECT "id" FROM "workspaces" ORDER BY "created_at"`);
    for (const row of rows) await this.ensureWorkspace(row.id, true);
  }

  forgetRegistrations(): void {
    this.registered.clear();
  }

  // --- who manages the link ----------------------------------------------------------------------

  /**
   * Server admins (contracts/cloud-services.md, "Who links"): the people whose verified email is
   * in `SERVER_ADMIN_EMAILS`, else the owners of the server's oldest workspace.
   */
  async isServerAdmin(actor: Pick<Actor, 'userId' | 'email'>): Promise<boolean> {
    // Hosted Otterflo has no fallback: anyone can make the oldest workspace's owner there by signing up early. Its
    // settings require SERVER_ADMIN_EMAILS (env.ts); without them nobody is one.
    if (this.env.OTTERFLO_CLOUD_SERVICE_TOKEN && !this.env.SERVER_ADMIN_EMAILS.length) return false;
    if (this.env.SERVER_ADMIN_EMAILS.length) {
      const listed = this.env.SERVER_ADMIN_EMAILS.map((email) => email.toLowerCase());
      if (!listed.includes(actor.email.toLowerCase())) return false;
      const rows: Array<{ email_verified: boolean }> = await this.db.query(`SELECT "email_verified" FROM "users" WHERE "id" = $1`, [actor.userId]);
      return rows[0]?.email_verified === true;
    }
    const rows: unknown[] = await this.db.query(
      `SELECT 1 FROM "workspace_members" m
       WHERE m."user_id" = $1 AND m."role" LIKE '%owner%'
         AND m."workspace_id" = (SELECT w."id" FROM "workspaces" w ORDER BY w."created_at", w."id" LIMIT 1)`,
      [actor.userId],
    );
    return rows.length > 0;
  }

  /** The server's default name at the cloud: its oldest workspace's, else its web address's host. */
  async defaultName(): Promise<string> {
    const rows: Array<{ name: string }> = await this.db.query(`SELECT "name" FROM "workspaces" ORDER BY "created_at", "id" LIMIT 1`);
    return rows[0]?.name ?? new URL(this.env.WEB_URL).host;
  }

  get webHost(): string {
    return new URL(this.env.WEB_URL).host;
  }

  // --- start-up ---------------------------------------------------------------------------------

  /** Reads the instance with the key from the environment or the service token, and tells the cloud this server's address. */
  async refreshOnStart(): Promise<void> {
    if (this.mode === 'hosted' || this.keyFromEnvironment) {
      const instance = await this.readInstance();
      const source: KeySource = this.mode === 'hosted' ? 'service' : 'environment';
      const row = await this.link(true);
      const services = this.servicesFrom(instance, row?.instance_id === instance.id ? row.services : null);
      if (!row || row.instance_id !== instance.id || row.key_source !== source) {
        await this.db.query(`DELETE FROM "cloud_links"`);
        await this.db.query(
          `INSERT INTO "cloud_links" ("id", "instance_id", "key_source", "key_last4", "name", "account_name", "plan_name", "plan_id", "plan_features", "services", "linked_at", "status", "checked_at")
           VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9, now(), 'linked', now())`,
          [
            instance.id,
            source,
            source === 'environment' ? keyLast4(this.env.OTTERFLO_CLOUD_KEY!) : null,
            instance.name ?? (await this.defaultName()),
            instance.account?.name ?? null,
            ...planColumns(instance.plan),
            JSON.stringify(services),
          ],
        );
      } else {
        await this.updateFromInstance(instance);
      }
      this.invalidate();
    } else if (this.mode === 'self_hosted') {
      // A link a hosted run (the service token: `make hosted` in development) or a key from the
      // environment left behind, with nothing to reach the cloud with now: the server isn't linked.
      await this.db.query(`DELETE FROM "cloud_links" WHERE "key_source" IN ('service', 'environment')`);
      this.invalidate();
    }
    const row = await this.link(true);
    // Hosted too: the connect service sends sign-ins back only under the registered `apiUrl` (`409` before it is).
    if (row && row.status !== 'revoked' && (this.mode === 'hosted' || (this.mode === 'self_hosted' && (row.key_sealed || this.keyFromEnvironment)))) await this.putInstance(row.name);
  }

  /** `PUT /v1/instance`: the server's name and addresses, at link and on every start. */
  async putInstance(name: string): Promise<void> {
    await this.client.request({
      method: 'PUT',
      path: '/v1/instance',
      body: { name, webUrl: this.env.WEB_URL, apiUrl: this.env.API_PUBLIC_URL, version: OTTERFLO_RELEASE },
      idempotencyKey: `of-instance-${randomUUID()}`,
    });
  }

  /** `GET /v1/instance`, with the link's credentials or given ones. */
  async readInstance(credentials?: CloudCredentials): Promise<CloudInstance> {
    const { body } = await this.client.request<CloudInstance>({ method: 'GET', path: '/v1/instance', ...(credentials ? { auth: { credentials } } : {}) });
    return body;
  }

  /** The services as the instance says, with the server's own switches kept (new ones on). */
  servicesFrom(instance: CloudInstance, current: LinkServices | null): LinkServices {
    const services: LinkServices = {};
    for (const service of SERVICES) {
      const approved = instance.services?.[service]?.approved === true;
      services[service] = { on: current?.[service]?.on ?? approved, approved };
    }
    return services;
  }

  /** Takes the account, plan and services the instance has now (`instance.updated`, the floor). */
  async updateFromInstance(instance: CloudInstance): Promise<void> {
    const row = await this.link(true);
    if (!row || row.instance_id !== instance.id) return;
    const plan = readPlanRef(instance.plan);
    await this.db.query(
      `UPDATE "cloud_links" SET "account_name" = COALESCE($1, "account_name"), "plan_name" = COALESCE($2, "plan_name"), "plan_id" = COALESCE($3, "plan_id"),
         "plan_features" = COALESCE($4::jsonb, "plan_features"), "services" = $5, "checked_at" = now(), "updated_at" = now() WHERE "id" = 1`,
      [instance.account?.name ?? null, plan?.name ?? null, plan?.id ?? null, plan ? JSON.stringify(plan.features) : null, JSON.stringify(this.servicesFrom(instance, row.services))],
    );
    this.invalidate();
  }

  /** The hosted instance's id, or the link's. */
  async instanceId(): Promise<string | null> {
    if (this.mode === 'hosted') return HOSTED_INSTANCE_ID;
    return (await this.link())?.instance_id ?? null;
  }

  /** A CloudError's words for people, for the link's routes. */
  static isUnreachable(error: unknown): boolean {
    return error instanceof CloudError && (error.status === 0 || error.status >= 500);
  }
}

/** A plan as the link's three columns store it: name, id and features (JSON). */
export function planColumns(value: unknown): [string | null, string | null, string] {
  const plan = readPlanRef(value);
  return [plan?.name ?? null, plan?.id ?? null, JSON.stringify(plan?.features ?? [])];
}

/** `GET /v1/instance` (the cloud's InstanceSchema), as the server reads it. */
export interface CloudInstance {
  id: string;
  kind: 'self_hosted' | 'hosted';
  name: string | null;
  host: string | null;
  serverId: string | null;
  status: 'active' | 'unlinked' | 'revoked';
  account: { name: string } | null;
  /** `{ id, name, features }` (contracts/plans-and-billing.md, "What the product is told"); hosted's is null. Older clouds sent `{ name }`. */
  plan: { id?: string; name: string; features?: string[] } | null;
  services: Partial<Record<CloudServiceName, { approved: boolean; state: string }>>;
  key: { last4: string; createdAt: string; expiresAt: string | null } | null;
  linkedAt: string | null;
}
