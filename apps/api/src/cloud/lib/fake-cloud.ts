// Otterflo Cloud in memory, for the e2e suites and development (contracts/cloud-services.md,
// "Settings", `OTTERFLO_CLOUD=fake`; refused in production). It answers at the wire: the clients
// send it the same requests they send the real cloud (it is a CloudTransport), and it keeps the
// cloud's rules that matter to the server: keys and their binding to one server, instances made
// at each link, approved services, rotation, unlinking and revoking, the events queue and its
// long poll, workspace registration, usage, and storage credentials. The connect service
// (plugins/lib/fake-connect-client.ts) and later services mount their routes on it. No test calls
// Otterflo Cloud. Framework-free.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { TransportRequest, TransportResponse } from './cloud-transport.js';
import { CLOUD_HEADERS, type CloudServiceName, HOSTED_INSTANCE_ID, isService, keyLast4, SERVICES } from './cloud-wire.js';

type Json = Record<string, unknown>;

export type FakeServiceState = 'ok' | 'not_approved' | 'plan_limit' | 'unavailable';

export interface FakeInstance {
  id: string;
  kind: 'self_hosted' | 'hosted';
  serverId: string | null;
  status: 'active' | 'unlinked' | 'revoked';
  name: string;
  host: string | null;
  webUrl: string | null;
  apiUrl: string | null;
  version: string | null;
  account: { name: string };
  /** The account's plan (contracts/plans-and-billing.md, "What the product is told"); hosted's is null (each workspace has its own). */
  plan: { id: string; name: string; features: string[] } | null;
  services: Record<CloudServiceName, { approved: boolean; state: FakeServiceState }>;
  /** `ownerUserId`: hosted's, whose Free storage the workspace counts against. */
  workspaces: Map<string, { name: string; slug: string; ownerUserId?: string | null }>;
  events: FakeEvent[];
  seq: number;
  /** Events at or below this were dropped (the 7-day floor): an `after` below it answers `resync`. */
  floor: number;
  acked: number;
  /** The `provider.event` types this server listens for (`PUT /v1/instance/provider-events`): only these are queued. None at first. */
  providerEventTypes: Set<string>;
  usage: { pluginCalls: number; inputTokens: number; outputTokens: number; allowanceUsed: number; allowanceLimit: number | null; gitBytes: number; storageBytes: number };
  linkedAt: string | null;
}

export interface FakeEvent {
  id: string;
  seq: number;
  type: string;
  workspaceId: string | null;
  at: string;
  data: Json;
}

interface FakeKey {
  instanceId: string;
  createdAt: string;
  revoked: boolean;
  expiresAt: number | null;
  rotatedFrom: string | null;
  used: boolean;
}

interface FakeLinkCode {
  instanceId: string;
  key: string;
  challenge: string;
  serverId: string;
  used: boolean;
  expiresAt: number;
}

/** What a mounted service sees of a request. */
export interface FakeRequest {
  instance: FakeInstance;
  method: string;
  /** The path under the base, such as `/v1/accounts/…`. */
  path: string;
  query: URLSearchParams;
  body: Json;
  raw: string | Uint8Array | undefined;
  headers: Record<string, string>;
  workspaceId: string | null;
  /** `Prefer: wait=N`. */
  waitSeconds: number;
}

export interface FakeAnswer {
  status: number;
  body?: unknown;
  /** A body that isn't JSON, sent as it is (GitHub's raw answers through the pass-through). */
  text?: string;
  headers?: Record<string, string>;
}

/** A service's routes in the fake: null when the route isn't one of its own (404). */
export type FakeHandler = (request: FakeRequest) => Promise<FakeAnswer | null>;
export type FakePublicHandler = (request: { method: string; path: string; raw: string | Uint8Array | undefined; headers: Record<string, string> }) => Promise<FakeAnswer | null>;

interface Mount {
  prefixes: string[];
  handler: FakeHandler;
  /** The service the key must have (`403 service_off` otherwise). */
  service: CloudServiceName | null;
  /** Workspace routes: `Otterflo-Workspace`, registered (`404` `not_registered` otherwise). */
  workspace: boolean;
}

/** Instances and keys the fake starts with, beside what links make (OTTERFLO_CLOUD_FAKE_SEED's `cloud`). */
export interface FakeCloudSeed {
  /** What `POST /v1/storage/credentials` answers; made-up values unless the seed points it at a real store. */
  storage?: { endpoint: string; bucket?: string; region?: string; accessKeyId: string; secretAccessKey: string; sessionToken?: string | null };
  /** The models service's list and the gateway's address (model-providers/lib/fake-cloud-models.ts). */
  models?: Record<string, unknown>;
  /** The GitHub service's installations and repos, as GITHUB_FAKE_SEED's (github/lib/fake-cloud-github.ts). */
  github?: Record<string, unknown>;
  /** The web service's results and pages (web-tools/lib/fake-cloud-web.ts). */
  web?: Record<string, unknown>;
  /** The lookup service's available and paused lookups and their answers (lookups/lib/fake-cloud-lookups.ts). */
  lookups?: Record<string, unknown>;
}

export class FakeError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: Json | null = null,
  ) {
    super(message);
  }
}

/**
 * The `provider.event` types a server may listen for (`PUT /v1/instance/provider-events`): the
 * connect service's PROVIDER_EVENT_TYPES, but `account.revoked_at_provider`, which the cloud turns
 * into `account.needs_reconnect` itself. Other providers' events went with their connectors
 * (contracts/cloud-services.md): only the IMAP watcher's `email.received`
 * stays, beside GitHub's.
 */
export const LISTENABLE_PROVIDER_EVENT_TYPES: readonly string[] = [
  'email.received',
  'github.pull_request',
  'github.issue',
  'github.check_run.completed',
  'github.workflow_run.completed',
  'github.push',
];

/** A pasted key the fake makes an instance for on first use: `ofck_test_<name>_<letters and digits>`. */
export const FAKE_KEY_PATTERN = /^ofck_test_([a-z0-9]+)_([A-Za-z0-9]+)$/;
/** The key the fake refuses (401). */
export const FAKE_REFUSED_KEY = 'ofck_test_refused_0000';

const KEPT_EVENTS_MAX = 10_000;
const MAX_WAIT_SECONDS = 25;
const alnum = (n: number): string => {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return [...randomBytes(n)].map((byte) => chars[byte % chars.length]).join('');
};
const ulid = (): string => [...randomBytes(26)].map((byte) => '0123456789abcdefghjkmnpqrstvwxyz'[byte % 32]).join('');
const now = (): string => new Date().toISOString();

const allServices = (approved: readonly CloudServiceName[]): FakeInstance['services'] =>
  Object.fromEntries(SERVICES.map((service) => [service, { approved: approved.includes(service), state: approved.includes(service) ? 'ok' : 'not_approved' }])) as FakeInstance['services'];

export class FakeCloud {
  readonly instances = new Map<string, FakeInstance>();
  readonly keys = new Map<string, FakeKey>();
  readonly linkCodes = new Map<string, FakeLinkCode>();
  /** Every request, without its credentials or body: tests read what was sent. */
  readonly requests: Array<{ method: string; path: string; workspaceId: string | null; server: string | null; version: string | null; idempotencyKey: string | null }> = [];
  /** No answer at all (the cloud out of reach) while true. */
  down = false;
  private readonly mounts: Mount[] = [];
  private readonly publicMounts: Array<{ prefix: string; handler: FakePublicHandler }> = [];
  private readonly waiters = new Map<string, Set<() => void>>();
  private readonly idempotent = new Map<string, { hash: string; answer: FakeAnswer }>();
  private readonly unlinkHooks: Array<(instance: FakeInstance) => void> = [];

  constructor(
    private readonly options: { serviceToken?: string | null; seed?: FakeCloudSeed } = {},
  ) {
    this.reset();
  }

  /** Forgets everything but the hosted instance: between test files. */
  reset(): void {
    this.instances.clear();
    this.keys.clear();
    this.linkCodes.clear();
    this.requests.length = 0;
    this.idempotent.clear();
    this.down = false;
    if (this.options.serviceToken) {
      this.instances.set(HOSTED_INSTANCE_ID, this.newInstance(HOSTED_INSTANCE_ID, 'hosted', null, 'Otterflo', SERVICES));
    }
  }

  /** Another service's routes: the connect service, later models and GitHub. */
  mount(prefixes: string[], handler: FakeHandler, options: { service: CloudServiceName | null; workspace: boolean }): void {
    this.mounts.push({ prefixes, handler, service: options.service, workspace: options.workspace });
  }

  /** A route that takes no key, such as an upload's own address (`/fake/uploads/…`). */
  mountPublic(prefix: string, handler: FakePublicHandler): void {
    this.publicMounts.push({ prefix, handler });
  }

  /** Called when an instance is unlinked or revoked: the connect service disconnects its accounts. */
  onUnlink(hook: (instance: FakeInstance) => void): void {
    this.unlinkHooks.push(hook);
  }

  private newInstance(id: string, kind: FakeInstance['kind'], serverId: string | null, accountName: string, services: readonly CloudServiceName[]): FakeInstance {
    return {
      id,
      kind,
      serverId,
      status: 'active',
      name: kind === 'hosted' ? 'Otterflo' : 'Otterflo server',
      host: null,
      webUrl: null,
      apiUrl: null,
      version: null,
      account: { name: accountName },
      plan: kind === 'hosted' ? null : { id: 'team', name: 'Team', features: [] },
      services: allServices(services),
      workspaces: new Map(),
      events: [],
      seq: 0,
      floor: 0,
      acked: 0,
      providerEventTypes: new Set(),
      usage: { pluginCalls: 0, inputTokens: 0, outputTokens: 0, allowanceUsed: 0, allowanceLimit: 5_000_000, gitBytes: 0, storageBytes: 0 },
      linkedAt: kind === 'hosted' ? null : now(),
    };
  }

  private newKey(instanceId: string, rotatedFrom: string | null = null): string {
    const key = `ofck_test_link_${alnum(24)}`;
    this.keys.set(key, { instanceId, createdAt: now(), revoked: false, expiresAt: null, rotatedFrom, used: false });
    return key;
  }

  /** Test helper: a key for a new instance, as "Add a server with a key" on app.otterflo.com makes one. */
  issueKey(input: { services?: readonly CloudServiceName[]; account?: string; serverId?: string | null } = {}): { key: string; instance: FakeInstance } {
    const instance = this.newInstance(`ins_${ulid()}`, 'self_hosted', input.serverId ?? null, input.account ?? 'Acme', input.services ?? SERVICES);
    instance.linkedAt = null;
    this.instances.set(instance.id, instance);
    return { key: this.newKey(instance.id), instance };
  }

  /** The instance a key names, or undefined. */
  instanceOfKey(key: string): FakeInstance | undefined {
    const known = this.keys.get(key);
    return known ? this.instances.get(known.instanceId) : undefined;
  }

  /** Revoke on app.otterflo.com, Linked servers (or the cloud seeing a key leak): every key stops at once. */
  revoke(instanceId: string): void {
    const instance = this.instances.get(instanceId);
    if (!instance) return;
    instance.status = 'revoked';
    for (const key of this.keys.values()) if (key.instanceId === instanceId) key.revoked = true;
    for (const hook of this.unlinkHooks) hook(instance);
  }

  /**
   * A `provider.event`, queued only when the instance listens for its type (the cloud's rule,
   * contracts/cloud-services.md, "Events from the cloud"); null when it doesn't.
   */
  emitProviderEvent(instanceId: string, workspaceId: string | null, data: Json & { type: string }): FakeEvent | null {
    const instance = this.instances.get(instanceId);
    if (!instance || !instance.providerEventTypes.has(data.type)) return null;
    return this.emit(instanceId, 'provider.event', workspaceId, data);
  }

  /** Queues an event for an instance and wakes its long poll. */
  emit(instanceId: string, type: string, workspaceId: string | null, data: Json): FakeEvent {
    const instance = this.instances.get(instanceId);
    if (!instance) throw new Error(`No fake instance ${instanceId}`);
    instance.seq += 1;
    const event: FakeEvent = { id: `evt_${ulid()}`, seq: instance.seq, type, workspaceId, at: now(), data };
    instance.events.push(event);
    if (instance.events.length > KEPT_EVENTS_MAX) instance.events.splice(0, instance.events.length - KEPT_EVENTS_MAX);
    for (const wake of this.waiters.get(instanceId) ?? []) wake();
    return event;
  }

  // --- the link page (contracts/cloud-services.md, "Sign-in and return", step 2) -----------------

  /**
   * The person says yes (or no) on the link page: a new instance and a one-time code, and where
   * the browser goes back to. Every link makes a new instance, even for the same server.
   */
  approveLink(params: URLSearchParams, choice: { deny?: boolean; error?: string; account?: string } = {}): string {
    const state = params.get('state') ?? '';
    const back = new URL(params.get('return') ?? '');
    back.searchParams.set('state', state);
    const error = choice.deny ? 'access_denied' : choice.error;
    if (error) {
      back.searchParams.set('error', error);
      return back.toString();
    }
    const requested = (params.get('services') ?? SERVICES.join(',')).split(',').filter(isService);
    const instance = this.newInstance(`ins_${ulid()}`, 'self_hosted', params.get('server'), choice.account ?? 'Acme', requested);
    instance.name = params.get('name') ?? instance.name;
    instance.host = params.get('host');
    instance.version = params.get('version');
    this.instances.set(instance.id, instance);
    const code = randomBytes(24).toString('base64url');
    this.linkCodes.set(code, {
      instanceId: instance.id,
      key: this.newKey(instance.id),
      challenge: params.get('challenge') ?? '',
      serverId: params.get('server') ?? '',
      used: false,
      expiresAt: Date.now() + 10 * 60_000,
    });
    back.searchParams.set('code', code);
    return back.toString();
  }

  /** The account's plan changes on app.otterflo.com (an upgrade, a downgrade at period end): `instance.updated` with it. */
  setPlan(instanceId: string, plan: { id: string; name: string; features: string[] }): void {
    const instance = this.instances.get(instanceId);
    if (!instance || instance.kind === 'hosted') return;
    instance.plan = plan;
    this.emit(instanceId, 'instance.updated', null, { services: SERVICES.filter((service) => instance.services[service].approved), plan: instance.plan });
  }

  /** The account approves more services for an instance on app.otterflo.com: `instance.updated`. */
  approveServices(instanceId: string, services: readonly CloudServiceName[]): void {
    const instance = this.instances.get(instanceId);
    if (!instance) return;
    for (const service of services) instance.services[service] = { approved: true, state: 'ok' };
    this.emit(instanceId, 'instance.updated', null, { services: SERVICES.filter((service) => instance.services[service].approved), plan: instance.plan });
  }

  // --- the transport --------------------------------------------------------------------------

  readonly transport = async (request: TransportRequest): Promise<TransportResponse> => {
    if (this.down) throw new Error('The fake cloud is down.');
    const url = new URL(request.url);
    const headers = Object.fromEntries(Object.entries(request.headers).map(([name, value]) => [name.toLowerCase(), value]));
    this.requests.push({
      method: request.method,
      path: url.pathname,
      workspaceId: headers[CLOUD_HEADERS.workspace] ?? null,
      server: headers[CLOUD_HEADERS.server] ?? null,
      version: headers[CLOUD_HEADERS.version] ?? null,
      idempotencyKey: headers[CLOUD_HEADERS.idempotencyKey] ?? null,
    });
    const requestId = `req_${ulid()}`;
    let answer: FakeAnswer;
    try {
      answer = await this.route(request, url, headers);
    } catch (error) {
      answer =
        error instanceof FakeError
          ? { status: error.status, body: { error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) } } }
          : { status: 500, body: { error: { code: 'internal', message: String(error) } } };
    }
    const text = answer.text ?? (answer.body === undefined ? '' : JSON.stringify(answer.body));
    return {
      status: answer.status,
      headers: { 'content-type': 'application/json', [CLOUD_HEADERS.requestId]: requestId, ...(answer.headers ?? {}) },
      text,
      ...(request.maxBytes !== undefined ? { bytes: Buffer.from(text).subarray(0, request.maxBytes + 1) } : {}),
    };
  };

  private async route(request: TransportRequest, url: URL, headers: Record<string, string>): Promise<FakeAnswer> {
    const path = url.pathname;
    const method = request.method.toUpperCase();
    const body = this.json(request.body);

    if (method === 'POST' && path === '/v1/instance/link-codes/exchange') return this.exchange(body);

    // Public routes: an upload's own address, which takes no key.
    for (const mount of this.publicMounts) {
      if (!path.startsWith(mount.prefix)) continue;
      const answer = await mount.handler({ method, path, raw: request.body, headers });
      if (answer) return answer;
    }

    const instance = this.authenticate(headers);
    const workspaceId = headers[CLOUD_HEADERS.workspace] ?? null;
    const idem = headers[CLOUD_HEADERS.idempotencyKey];
    // As the connect service: a call (`POST /v1/calls`) repeats its first answer within the day for the same key and
    // input, and the key with another call is `409`. Nothing else replays: a repeated session, key, upload, model token
    // or rotation makes a new one.
    const cacheKey = idem && method === 'POST' && path === '/v1/calls' ? `${instance.id}:${workspaceId ?? ''}:${idem}` : null;
    const inputHash = cacheKey ? createHash('sha256').update(JSON.stringify(body)).digest('hex') : '';
    const kept = cacheKey ? this.idempotent.get(cacheKey) : undefined;
    if (kept) {
      if (kept.hash !== inputHash) throw new FakeError(409, 'conflict', 'This Idempotency-Key was used for another call.');
      return kept.answer.body && typeof kept.answer.body === 'object' ? { ...kept.answer, body: { ...(kept.answer.body as Json), replayed: true } } : kept.answer;
    }
    const answer = await this.instanceRoute(instance, method, path, url.searchParams, body, request, headers, workspaceId);
    if (cacheKey && answer.status < 500) this.idempotent.set(cacheKey, { hash: inputHash, answer });
    return answer;
  }

  private json(body: string | Uint8Array | undefined): Json {
    if (typeof body !== 'string' || !body) return {};
    try {
      const parsed = JSON.parse(body) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Json) : {};
    } catch {
      return {};
    }
  }

  /** Who is calling: an instance key bound to its server, or the service token (hosted). */
  private authenticate(headers: Record<string, string>): FakeInstance {
    const header = headers.authorization ?? '';
    const token = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, '').trim() : '';
    if (!token) throw new FakeError(401, 'unauthorized', 'Send an Otterflo Cloud key.');
    const server = headers[CLOUD_HEADERS.server] ?? null;
    if (this.options.serviceToken && token === this.options.serviceToken) return this.instances.get(HOSTED_INSTANCE_ID)!;
    if (token === FAKE_REFUSED_KEY) throw new FakeError(401, 'unauthorized', 'This key isn’t valid.');
    let key = this.keys.get(token);
    if (!key) {
      const match = FAKE_KEY_PATTERN.exec(token);
      if (!match) throw new FakeError(401, 'unauthorized', 'This key isn’t valid.');
      // A pasted fake key: its instance is made on first use.
      const instance = this.newInstance(`ins_${ulid()}`, 'self_hosted', null, `Fake ${match[1]}`, SERVICES);
      instance.linkedAt = null;
      this.instances.set(instance.id, instance);
      key = { instanceId: instance.id, createdAt: now(), revoked: false, expiresAt: null, rotatedFrom: null, used: false };
      this.keys.set(token, key);
    }
    const instance = this.instances.get(key.instanceId)!;
    if (instance.status !== 'active') {
      throw new FakeError(401, 'instance_revoked', instance.status === 'unlinked' ? 'This server was unlinked from Otterflo Cloud.' : 'This server’s link to Otterflo Cloud was revoked. A server admin can link it again.');
    }
    if (key.revoked || (key.expiresAt !== null && key.expiresAt <= Date.now())) throw new FakeError(401, 'unauthorized', 'This key was replaced or revoked.');
    if (!server) throw new FakeError(400, 'invalid', 'Send otterflo-server with the server’s id.');
    if (instance.serverId === null) {
      instance.serverId = server;
      instance.linkedAt ??= now();
    }
    if (instance.serverId !== server) throw new FakeError(403, 'server_mismatch', 'This key belongs to another Otterflo server.');
    if (!key.used) {
      key.used = true;
      // A rotated key's first use ends the key it replaced.
      if (key.rotatedFrom) {
        const old = this.keys.get(key.rotatedFrom);
        if (old) old.revoked = true;
      }
    }
    return instance;
  }

  private exchange(body: Json): FakeAnswer {
    const code = typeof body.code === 'string' ? this.linkCodes.get(body.code) : undefined;
    const verifier = typeof body.verifier === 'string' ? body.verifier : '';
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    if (!code || code.used || code.expiresAt <= Date.now() || code.challenge !== challenge || code.serverId !== body.serverId) {
      throw new FakeError(400, 'invalid_grant', 'This link code is not valid. Link the server again.');
    }
    code.used = true;
    const instance = this.instances.get(code.instanceId)!;
    return {
      status: 200,
      body: {
        instanceId: instance.id,
        key: code.key,
        account: instance.account,
        plan: instance.plan,
        services: SERVICES.filter((service) => instance.services[service].approved),
        eventsSecret: `ofce_${randomBytes(32).toString('base64url')}`,
      },
    };
  }

  view(instance: FakeInstance, token: string | null): Json {
    const key = token ? this.keys.get(token) : undefined;
    return {
      id: instance.id,
      kind: instance.kind,
      name: instance.name,
      host: instance.host,
      webUrl: instance.webUrl,
      apiUrl: instance.apiUrl,
      version: instance.version,
      serverId: instance.serverId,
      status: instance.status,
      account: instance.account,
      plan: instance.plan,
      services: instance.services,
      key: key && token ? { last4: keyLast4(token), createdAt: key.createdAt, expiresAt: key.expiresAt ? new Date(key.expiresAt).toISOString() : null } : null,
      linkedAt: instance.linkedAt,
    };
  }

  private async instanceRoute(
    instance: FakeInstance,
    method: string,
    path: string,
    query: URLSearchParams,
    body: Json,
    request: TransportRequest,
    headers: Record<string, string>,
    workspaceId: string | null,
  ): Promise<FakeAnswer> {
    const token = (headers.authorization ?? '').replace(/^bearer\s+/i, '').trim();
    // The provider events this server listens for: only these are queued (none by default). The `plugins` service's
    // route; at most 50 types, each one a server may listen for (anything else is `400`, and nothing changes).
    if (path === '/v1/instance/provider-events') {
      if (!instance.services.plugins.approved) throw new FakeError(403, 'service_off', 'This key isn’t approved for plugins.');
      if (method === 'PUT') {
        const types = Array.isArray(body.types) ? body.types : null;
        if (!types || types.length > 50 || types.some((type) => typeof type !== 'string')) {
          throw new FakeError(400, 'invalid', 'types: a list of at most 50 event types, such as email.received.');
        }
        const unknown = [...new Set(types as string[])].filter((type) => !LISTENABLE_PROVIDER_EVENT_TYPES.includes(type)).sort();
        if (unknown.length) {
          throw new FakeError(400, 'invalid', `These aren't event types a server can listen for: ${unknown.join(', ')}.`, { unknown, types: LISTENABLE_PROVIDER_EVENT_TYPES });
        }
        instance.providerEventTypes = new Set(types as string[]);
      } else if (method !== 'GET') {
        throw new FakeError(404, 'not_found', 'Not found.');
      }
      return { status: 200, body: { types: [...instance.providerEventTypes].sort() } };
    }
    if (path === '/v1/instance') {
      if (method === 'GET') return { status: 200, body: this.view(instance, token) };
      if (method === 'PUT') {
        for (const field of ['name', 'webUrl', 'apiUrl', 'version'] as const) {
          if (typeof body[field] !== 'string' || !(body[field] as string).trim()) throw new FakeError(400, 'invalid', `${field}: is required.`);
        }
        instance.name = String(body.name);
        instance.webUrl = String(body.webUrl);
        instance.apiUrl = String(body.apiUrl);
        instance.version = String(body.version);
        instance.host = new URL(instance.webUrl).host;
        return { status: 200, body: this.view(instance, token) };
      }
      if (method === 'DELETE') {
        if (instance.kind === 'hosted') throw new FakeError(409, 'conflict', 'Hosted Otterflo can’t unlink.');
        instance.status = 'unlinked';
        for (const key of this.keys.values()) if (key.instanceId === instance.id) key.revoked = true;
        for (const hook of this.unlinkHooks) hook(instance);
        return { status: 204 };
      }
    }
    if (path === '/v1/instance/keys' && method === 'POST') {
      if (instance.kind === 'hosted') throw new FakeError(409, 'conflict', 'The service token isn’t rotated here.');
      const expiresAt = Date.now() + 24 * 3_600_000;
      // At most two live keys: the one that asked and the new one.
      for (const [other, key] of this.keys) if (key.instanceId === instance.id && other !== token) key.revoked = true;
      const current = this.keys.get(token);
      if (current) current.expiresAt = expiresAt;
      const fresh = this.newKey(instance.id, token);
      return { status: 200, body: { key: fresh, last4: keyLast4(fresh), createdAt: now(), previousKeyExpiresAt: new Date(expiresAt).toISOString() } };
    }
    const workspace = /^\/v1\/instance\/workspaces\/([0-9a-f-]{36})$/.exec(path);
    if (workspace) {
      const id = workspace[1]!;
      if (method === 'PUT') {
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        const slug = typeof body.slug === 'string' ? body.slug.trim() : '';
        if (!name || !slug) throw new FakeError(400, 'invalid', 'name and slug are required.');
        // Hosted's owner; ignored from a self-hosted server.
        const ownerUserId = instance.kind === 'hosted' && typeof body.ownerUserId === 'string' ? body.ownerUserId : (instance.workspaces.get(id)?.ownerUserId ?? null);
        instance.workspaces.set(id, instance.kind === 'hosted' ? { name, slug, ownerUserId } : { name, slug });
        return { status: 200, body: { workspaceId: id, name, slug, createdAt: now(), updatedAt: now() } };
      }
      if (method === 'DELETE') {
        instance.workspaces.delete(id);
        return { status: 204 };
      }
    }
    if (path === '/v1/instance/events' && method === 'GET') return this.poll(instance, query, request.signal);
    if (path === '/v1/instance/usage' && method === 'GET') {
      const month = query.get('month') ?? new Date().toISOString().slice(0, 7);
      return {
        status: 200,
        body: {
          month,
          plugins: { calls: instance.usage.pluginCalls },
          models: { inputTokens: instance.usage.inputTokens, outputTokens: instance.usage.outputTokens, allowance: { used: instance.usage.allowanceUsed, limit: instance.usage.allowanceLimit } },
          github: { gitBytes: instance.usage.gitBytes },
          storage: { bytes: instance.usage.storageBytes },
        },
      };
    }
    if (path === '/v1/storage/credentials' && method === 'POST') {
      if (!instance.services.storage.approved) throw new FakeError(403, 'service_off', 'This key isn’t approved for storage.');
      const seeded = this.options.seed?.storage;
      return {
        status: 200,
        body: {
          endpoint: seeded?.endpoint ?? 'https://storage.fake.invalid',
          bucket: seeded?.bucket ?? instance.id,
          region: seeded?.region ?? 'auto',
          accessKeyId: seeded?.accessKeyId ?? `FAKE${alnum(16).toUpperCase()}`,
          secretAccessKey: seeded?.secretAccessKey ?? alnum(40),
          sessionToken: seeded ? (seeded.sessionToken ?? null) : alnum(64),
          expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        },
      };
    }

    for (const mount of this.mounts) {
      if (!mount.prefixes.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))) continue;
      if (mount.service && !instance.services[mount.service].approved) throw new FakeError(403, 'service_off', `This key isn’t approved for ${mount.service}.`);
      if (mount.workspace) {
        if (!workspaceId) throw new FakeError(400, 'invalid', 'Send otterflo-workspace.');
        if (!instance.workspaces.has(workspaceId)) throw new FakeError(404, 'not_found', 'This workspace isn’t registered with Otterflo Cloud.', { workspace: 'not_registered' });
      }
      const wait = /wait=(\d+)/.exec(headers[CLOUD_HEADERS.prefer] ?? '');
      const answer = await mount.handler({ instance, method, path, query, body, raw: request.body, headers, workspaceId, waitSeconds: wait ? Number(wait[1]) : 0 });
      if (answer) return answer;
    }
    throw new FakeError(404, 'not_found', 'Nothing here.');
  }

  /** `GET /v1/instance/events?after=&wait=&limit=`: `after` acknowledges what came before. */
  private async poll(instance: FakeInstance, query: URLSearchParams, signal?: AbortSignal): Promise<FakeAnswer> {
    const after = Math.max(0, Number(query.get('after') ?? 0) || 0);
    const wait = Math.min(Math.max(Number(query.get('wait') ?? 0) || 0, 0), MAX_WAIT_SECONDS);
    const limit = Math.min(Math.max(Number(query.get('limit') ?? 100) || 100, 1), 100);
    instance.acked = Math.max(instance.acked, Math.min(after, instance.seq));
    if (after > instance.seq || after < instance.floor) return { status: 200, body: { events: [], next: instance.seq, resync: true } };
    const ready = () => instance.events.filter((event) => event.seq > after).slice(0, limit);
    if (!ready().length && wait > 0) {
      await new Promise<void>((resolve) => {
        const set = this.waiters.get(instance.id) ?? new Set<() => void>();
        this.waiters.set(instance.id, set);
        const done = () => {
          clearTimeout(timer);
          set.delete(done);
          signal?.removeEventListener('abort', done);
          resolve();
        };
        const timer = setTimeout(done, wait * 1000);
        timer.unref?.();
        set.add(done);
        signal?.addEventListener('abort', done);
      });
    }
    const events = ready();
    return { status: 200, body: { events, next: events.length ? events.at(-1)!.seq : after, resync: false } };
  }

  /** A UUID for tests that need a second server. */
  static otherServer(): string {
    return randomUUID();
  }
}
