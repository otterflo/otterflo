// Otterflo Cloud's GitHub service in memory, mounted on the fake cloud (`OTTERFLO_CLOUD=fake`;
// refused in production): install sessions and their fake install page, installations bound to
// one workspace across the cloud, the REST pass-through answering in GitHub's own shapes (with
// `Otterflo-Upstream: github`) from a fake GitHub (FakeGithubProvider's store, seeded as
// GITHUB_FAKE_SEED is), git tokens, and deliveries queued as `github.delivery` events. The real
// clients send it the same requests they send the cloud. No test calls GitHub or Otterflo Cloud.
import { createHash, randomBytes } from 'node:crypto';
import type { Env } from '../../config/lib/env.js';
import type { FakeAnswer, FakeCloud, FakeInstance, FakeRequest } from '../../cloud/lib/fake-cloud.js';
import { FakeError } from '../../cloud/lib/fake-cloud.js';
import { FakeGithubProvider, type FakeMergeMethod, type FakeSeed } from '../services/fake-github.provider.js';
import {
  type CloudPersonConnection,
  type CloudPersonSession,
  GITHUB_PERSON_CALLBACK_PATH,
  GITHUB_SETUP_PATH,
  GITHUB_UPSTREAM_HEADER,
  type InstallSession,
  type InstallSessionError,
  type PersonSessionError,
} from './cloud-github.js';
import type { GithubRequest, RawGithubRequest } from './github-calls.js';
import { fakePulls, handle as handleFakeRoute } from './fake-github-api.js';
import { basicTokenAuthorization, type GithubLink, ProviderError } from './github-provider.js';
import { fakeRequestedBy } from '../../plugins/lib/fake-connect-client.js';
import { REPO_PULL_REQUEST_COUNTS, REPO_PULL_REQUESTS, searchesStayIn } from '../../pull-requests/lib/pull-list-operation.js';

type Json = Record<string, unknown>;

/** `OTTERFLO_CLOUD_FAKE_SEED`'s `cloud.github`: GITHUB_FAKE_SEED's shape. */
export type FakeCloudGithubSeed = FakeSeed;

interface FakeSession extends InstallSession {
  instanceId: string;
  workspaceId: string;
  state: string;
  returnUrl: string;
  /** Who asked, as the cloud's confirmation page names them. */
  requestedBy?: { name?: string; email?: string };
}

/** A person session at the fake cloud (contracts/github-accounts.md, "Otterflo Cloud's side"). */
interface FakePersonSession extends Omit<CloudPersonSession, 'connection'> {
  instanceId: string;
  serverUserId: string;
  state: string;
  returnUrl: string;
  requestedBy?: { name?: string; email?: string };
  connectionId: string | null;
  expiresAt: string;
}

/** A person's connection at the fake cloud, with the tokens the real one keeps sealed: never in an answer. */
interface FakePersonConnection extends CloudPersonConnection {
  instanceId: string;
  accessToken: string;
  refreshToken: string | null;
  accessExpiresAt: number | null;
}

interface Binding {
  instanceId: string;
  workspaceId: string;
  boundAt: string;
}

/** A git token the fake minted: tests read what each was for. */
export interface FakeGitToken {
  instanceId: string;
  workspaceId: string;
  installationId: string;
  repo: string;
  access: 'read' | 'write';
  runId: string | null;
  branch: string | null;
  upstreamUrl: string;
}

/** Where the fake's git tokens point when a repo has no `gitUrl` of its own: nowhere a runner can reach. */
export const FAKE_GIT_PROXY_URL = 'https://git.otterflo.fake.invalid';

const ulid = (): string => [...randomBytes(26)].map((byte) => '0123456789abcdefghjkmnpqrstvwxyz'[byte % 32]).join('');
const GITHUB_ID = /^[1-9][0-9]{0,18}$/;
const SESSION_MS = 30 * 60_000;

/**
 * The GraphQL operations the fake cloud passes through, by name: the SHA-256 of their text, and the
 * permissions an installation may not have accepted yet (`optional`), as the real list has them.
 */
const FAKE_GRAPHQL_ALLOWLIST = new Map(
  [REPO_PULL_REQUESTS, REPO_PULL_REQUEST_COUNTS].map((operation) => [
    operation.name,
    { sha256: createHash('sha256').update(operation.query, 'utf8').digest('hex'), permissions: Object.keys(operation.permissions), optional: operation.optional ?? [] },
  ]),
);

/** GitHub's headers a GraphQL answer keeps through the pass-through (the real one's `RESPONSE_HEADERS`). */
const GRAPHQL_HEADERS = ['content-type', 'retry-after', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'x-ratelimit-used', 'x-ratelimit-resource'];

/** The header naming a GraphQL call's repo (services/cloud-github.provider.ts' `REPO_HEADER`). */
const REPO_HEADER = 'otterflo-repo';
/** A delivery over this goes as `payloadUrl` (the cloud's 256 KB). */
const INLINE_MAX_BYTES = 256 * 1024;
/** A pull request's number in a pass-through path, as the cloud reads it. */
const PULL_NUMBER = /^[1-9][0-9]{0,9}$/;

/**
 * What a merge's JSON body may hold through the cloud's pass-through (contracts/cloud-services.md,
 * "The three seams" (b)): what the product sends, `sha` (required, 40 lower-case hex), `merge_method`
 * and `commit_message`, and nothing else.
 */
const MERGE_FIELDS: Record<string, (value: unknown) => boolean> = {
  sha: (value) => typeof value === 'string' && /^[0-9a-f]{40}$/.test(value),
  merge_method: (value) => value === 'merge' || value === 'squash' || value === 'rebase',
  commit_message: (value) => typeof value === 'string' && value.length <= 65_536,
};
const MERGE_BODY_HINT = 'Send the GitHub call’s body as a JSON object with sha, and optionally merge_method and commit_message: nothing else.';

/** A merge's body when it fits MERGE_FIELDS, else null (the cloud's `400`). */
function mergeBody(raw: string | Uint8Array | undefined): { sha: string; merge_method?: FakeMergeMethod; commit_message?: string } | null {
  let value: unknown;
  try {
    value = JSON.parse(typeof raw === 'string' ? raw : Buffer.from(raw ?? '').toString('utf8'));
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  for (const [key, field] of Object.entries(body)) if (!Object.hasOwn(MERGE_FIELDS, key) || !MERGE_FIELDS[key]!(field)) return null;
  return Object.hasOwn(body, 'sha') ? (body as { sha: string; merge_method?: FakeMergeMethod; commit_message?: string }) : null;
}

export class FakeCloudGithub {
  /** GitHub itself, in memory: seed installations, repos, branches, pull requests and checks on it. */
  readonly github: FakeGithubProvider;
  readonly sessions = new Map<string, FakeSession>();
  readonly bindings = new Map<string, Binding>();
  readonly gitTokens: FakeGitToken[] = [];
  /** Every pass-through call, `<method> <GitHub path>`, for tests that count them. */
  readonly calls: string[] = [];
  /** People's sign-ins: sessions and connections (contracts/github-accounts.md, "Otterflo Cloud's side"). */
  readonly personSessions = new Map<string, FakePersonSession>();
  readonly personConnections = new Map<string, FakePersonConnection>();
  /** Pass-through calls as a person, `<method> <GitHub path> <connection id>`. */
  readonly personCalls: string[] = [];
  private readonly payloads = new Map<string, { instanceId: string; json: string }>();

  constructor(
    private readonly cloud: FakeCloud,
    private readonly options: { pageUrl: string; peoplePageUrl?: string; githubUrl: string; seed?: FakeCloudGithubSeed },
  ) {
    this.github = new FakeGithubProvider({ GITHUB_PROVIDER: 'fake', GITHUB_URL: options.githubUrl } as Env);
    if (options.seed) this.github.seed(options.seed);
  }

  /** Mounts the GitHub service's routes on the fake cloud. */
  attach(): void {
    // Not workspace routes: the floor's list and a large delivery's payload.
    this.cloud.mount(['/v1/github/installations', '/v1/github/deliveries', '/v1/github/people'], (request) => this.instanceRoutes(request), { service: 'github', workspace: false });
    this.cloud.mount(['/v1/github'], (request) => this.workspaceRoutes(request), { service: 'github', workspace: true });
    // Unlinked or revoked: the instance's installations are free again.
    this.cloud.onUnlink((instance) => {
      for (const [id, binding] of this.bindings) if (binding.instanceId === instance.id) this.bindings.delete(id);
      for (const [id, connection] of this.personConnections) if (connection.instanceId === instance.id) this.personConnections.delete(id);
    });
  }

  /** Forgets sessions, bindings, tokens and calls (GitHub's store stays): between test files. */
  reset(): void {
    this.sessions.clear();
    this.bindings.clear();
    this.gitTokens.length = 0;
    this.calls.length = 0;
    this.payloads.clear();
    this.personSessions.clear();
    this.personConnections.clear();
    this.personCalls.length = 0;
  }

  // --- people's GitHub sign-ins ---------------------------------------------------------------

  /**
   * The cloud's confirmation page and GitHub's, played: the person continues and signs in to GitHub
   * as `login` (the fake GitHub makes them), or says no (`deny`), or fails (`error`). The connection
   * is saved for (instance, server user), and the browser goes back to the server's callback with
   * `state` and `github_session`, as the cloud sends it.
   */
  async personSignIn(sessionId: string, choice: { login?: string; deny?: boolean; error?: PersonSessionError } = {}): Promise<string> {
    const session = this.personSessions.get(sessionId);
    if (!session || session.status !== 'pending') throw new Error('This link has ended. Go back to Otterflo and start again.');
    const back = (error?: PersonSessionError) => {
      const url = new URL(session.returnUrl);
      url.searchParams.set('state', session.state);
      url.searchParams.set('github_session', session.id);
      if (error) url.searchParams.set('error', error);
      return url.toString();
    };
    const fail = (error: PersonSessionError) => {
      session.status = error === 'expired' ? 'expired' : 'failed';
      session.error = error;
      return back(error);
    };
    if (Date.parse(session.expiresAt) <= Date.now()) return fail('expired');
    if (choice.deny) return fail('denied');
    if (choice.error) return fail(choice.error);
    const people = this.github.people;
    const verifier = randomBytes(32).toString('base64url');
    const redirectUri = 'https://cloud.otterflo.fake.invalid/v1/github/people/callback';
    const code = people.authorize({ login: choice.login ?? 'alexmorgan', challenge: createHash('sha256').update(verifier).digest('base64url'), redirectUri });
    const tokens = await people.exchange({ code, verifier, redirectUri });
    const user = await people.user(tokens.accessToken);
    const taken = [...this.personConnections.values()].find(
      (connection) => connection.instanceId === session.instanceId && connection.githubUserId === user.id && connection.serverUserId !== session.serverUserId,
    );
    if (taken) {
      await people.revoke(tokens.accessToken);
      return fail('github_account_in_use');
    }
    for (const [id, connection] of this.personConnections) {
      if (connection.instanceId === session.instanceId && connection.serverUserId === session.serverUserId) {
        await people.revoke(connection.accessToken);
        this.personConnections.delete(id);
      }
    }
    const id = `gpc_${ulid()}`;
    this.personConnections.set(id, {
      id,
      instanceId: session.instanceId,
      serverUserId: session.serverUserId,
      githubUserId: user.id,
      login: user.login,
      name: user.name,
      avatarUrl: user.avatarUrl,
      status: 'active',
      connectedAt: new Date().toISOString(),
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      accessExpiresAt: tokens.accessExpiresAt ? tokens.accessExpiresAt.getTime() : null,
    });
    session.status = 'connected';
    session.connectionId = id;
    return back();
  }

  /**
   * GitHub's `github_app_authorization` `revoked` for a person (they removed the App): each of
   * their connections is revoked, and each instance that had one is told (`github.person_revoked`).
   */
  revokePerson(githubUserId: string): string[] {
    const revoked: string[] = [];
    for (const connection of this.personConnections.values()) {
      if (connection.githubUserId !== githubUserId || connection.status !== 'active') continue;
      connection.status = 'revoked';
      revoked.push(connection.id);
      this.cloud.emit(connection.instanceId, 'github.person_revoked', null, { connectionId: connection.id });
    }
    return revoked;
  }

  /**
   * The fake install page (GitHub's, then the cloud's Setup URL): the person installs the App on
   * `installation` (the first the fake GitHub knows, unless said), or says no (`deny`), or GitHub
   * fails (`error`). The installation is bound to the session's workspace, and the browser goes
   * back to the server's setup route, as the cloud sends it.
   */
  install(sessionId: string, choice: { installation?: string; deny?: boolean; error?: string } = {}): string {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error('No such install session.');
    const back = (params: Record<string, string>) => {
      const url = new URL(session.returnUrl);
      for (const [name, value] of Object.entries({ ...params, state: session.state, cloud_session: session.id })) url.searchParams.set(name, value);
      return url.toString();
    };
    const fail = (error: InstallSessionError) => {
      session.status = error === 'expired' ? 'expired' : 'failed';
      session.error = error;
      return back({ error });
    };
    if (session.status === 'bound' && session.installation) return back({ installation_id: session.installation.installationId, setup_action: session.setupAction ?? 'install' });
    if (session.status !== 'pending') return back({ error: session.error ?? 'expired' });
    if (Date.parse(session.expiresAt) <= Date.now()) return fail('expired');
    if (choice.deny) return fail('not_your_installation');
    if (choice.error) return fail(choice.error as InstallSessionError);
    const installationId = choice.installation ?? [...this.github.installations.keys()][0];
    const info = installationId ? this.github.installations.get(installationId) : undefined;
    if (!info) return fail('installation_not_found');
    session.installation = { installationId: info.installationId, account: info.account, repositorySelection: info.repositorySelection, suspended: info.suspended };
    session.setupAction = 'install';
    const bound = this.bindings.get(info.installationId);
    if (bound && (bound.instanceId !== session.instanceId || bound.workspaceId !== session.workspaceId)) return fail('installation_in_use');
    this.bindings.set(info.installationId, { instanceId: session.instanceId, workspaceId: session.workspaceId, boundAt: bound?.boundAt ?? new Date().toISOString() });
    session.status = 'bound';
    session.verifiedPerson = true;
    return back({ installation_id: info.installationId, setup_action: 'install' });
  }

  /**
   * GitHub delivers a webhook to the cloud: it is routed by installation to its (instance,
   * workspace) and queued as `github.delivery`. A payload over 256 KB (or `large`) goes as
   * `payloadUrl`. Returns null for an installation bound nowhere (the cloud drops it).
   */
  deliver(input: { installationId: string; event: string; payload: Json; deliveryId?: string; large?: boolean }): { deliveryId: string; eventId: string } | null {
    const binding = this.bindings.get(input.installationId);
    if (!binding) return null;
    const deliveryId = input.deliveryId ?? `fake-delivery-${ulid()}`;
    const json = JSON.stringify(input.payload);
    const large = input.large || Buffer.byteLength(json) > INLINE_MAX_BYTES;
    if (large) this.payloads.set(deliveryId, { instanceId: binding.instanceId, json });
    const event = this.cloud.emit(binding.instanceId, 'github.delivery', binding.workspaceId, {
      installationId: input.installationId,
      deliveryId,
      event: input.event,
      ...(large ? { payloadUrl: `/v1/github/deliveries/${encodeURIComponent(deliveryId)}/payload` } : { payload: input.payload }),
    });
    return { deliveryId, eventId: event.id };
  }

  // --- the routes -------------------------------------------------------------------------------

  private async instanceRoutes(request: FakeRequest): Promise<FakeAnswer | null> {
    const { method, path, instance } = request;
    if (path === '/v1/github/people' || path.startsWith('/v1/github/people/')) return this.peopleRoutes(request);
    if (method === 'GET' && path === '/v1/github/installations') {
      const installations = [...this.bindings].filter(([, binding]) => binding.instanceId === instance.id).map(([id, binding]) => this.installationView(id, binding));
      return { status: 200, body: { installations } };
    }
    const payload = /^\/v1\/github\/deliveries\/([^/]+)\/payload$/.exec(path);
    if (method === 'GET' && payload) {
      const kept = this.payloads.get(decodeURIComponent(payload[1]!));
      if (!kept || kept.instanceId !== instance.id) throw new FakeError(404, 'not_found', 'No such delivery payload.');
      return { status: 200, text: kept.json };
    }
    return null;
  }

  private async workspaceRoutes(request: FakeRequest): Promise<FakeAnswer | null> {
    const { method, path, instance } = request;
    const workspaceId = request.workspaceId!;
    if (method === 'POST' && path === '/v1/github/install-sessions') return this.createSession(instance, workspaceId, request.body);
    const session = /^\/v1\/github\/install-sessions\/([^/]+)$/.exec(path);
    if (method === 'GET' && session) {
      const found = this.sessions.get(decodeURIComponent(session[1]!));
      if (!found || found.instanceId !== instance.id || found.workspaceId !== workspaceId) throw new FakeError(404, 'not_found', 'No such install session.');
      const expired = found.status === 'pending' && Date.parse(found.expiresAt) <= Date.now();
      const { instanceId: _instance, workspaceId: _workspace, state: _state, returnUrl: _return, requestedBy: _asked, ...view } = found;
      return { status: 200, body: { ...view, status: expired ? 'expired' : found.status, error: expired ? 'expired' : found.error } };
    }
    const installation = /^\/v1\/github\/installations\/([^/]+)(\/.*)?$/.exec(path);
    if (!installation) return null;
    const installationId = installation[1]!;
    const rest = installation[2] ?? '';
    const binding = GITHUB_ID.test(installationId) ? this.bindings.get(installationId) : undefined;
    const mine = binding && binding.instanceId === instance.id && binding.workspaceId === workspaceId;
    if (!mine) throw new FakeError(404, 'not_found', 'This GitHub installation isn’t linked to this workspace.');
    if (rest === '' && method === 'GET') return { status: 200, body: this.installationView(installationId, binding) };
    if (rest === '' && method === 'DELETE') {
      this.bindings.delete(installationId);
      return { status: 204 };
    }
    if (rest === '/git-tokens' && method === 'POST') return this.gitToken(instance, workspaceId, installationId, request.body);
    if (rest.startsWith('/api/')) return this.passThrough(installationId, workspaceId, request, rest.slice('/api'.length));
    return null;
  }

  private async peopleRoutes(request: FakeRequest): Promise<FakeAnswer | null> {
    const { method, path, instance } = request;
    if (method === 'POST' && path === '/v1/github/people/sessions') return this.createPersonSession(instance, request.body);
    const session = /^\/v1\/github\/people\/sessions\/([^/]+)$/.exec(path);
    if (method === 'GET' && session) {
      const found = this.personSessions.get(decodeURIComponent(session[1]!));
      if (!found || found.instanceId !== instance.id) throw new FakeError(404, 'not_found', 'No such person session.');
      const expired = found.status === 'pending' && Date.parse(found.expiresAt) <= Date.now();
      const connection = found.connectionId ? this.personConnections.get(found.connectionId) : undefined;
      const view: CloudPersonSession = {
        id: found.id,
        status: expired ? 'expired' : found.status,
        error: expired ? 'expired' : found.error,
        connection: connection ? this.connectionView(connection) : null,
      };
      return { status: 200, body: view };
    }
    const connection = /^\/v1\/github\/people\/(gpc_[^/]+)$/.exec(path);
    if (connection) {
      const found = this.personConnections.get(decodeURIComponent(connection[1]!));
      if (!found || found.instanceId !== instance.id) throw new FakeError(404, 'not_found', 'No such GitHub connection.');
      if (method === 'GET') return { status: 200, body: this.connectionView(found) };
      if (method === 'DELETE') {
        // The token alone is revoked, never the person's grant of the App.
        await this.github.people.revoke(found.accessToken);
        this.personConnections.delete(found.id);
        return { status: 204 };
      }
    }
    return null;
  }

  private createPersonSession(instance: FakeInstance, body: Json): FakeAnswer {
    const serverUserId = typeof body.serverUserId === 'string' ? body.serverUserId : '';
    const state = typeof body.state === 'string' ? body.state : '';
    const returnUrl = typeof body.returnUrl === 'string' ? body.returnUrl : '';
    if (!serverUserId || serverUserId.length > 200) throw new FakeError(400, 'invalid', 'serverUserId is required.');
    if (!state || state.length > 1024) throw new FakeError(400, 'invalid', 'state is required.');
    const requestedBy = fakeRequestedBy(body.requestedBy);
    let url: URL;
    try {
      url = new URL(returnUrl);
    } catch {
      throw new FakeError(400, 'invalid', 'returnUrl isn’t a URL.');
    }
    if (url.search || url.hash || !url.pathname.endsWith(GITHUB_PERSON_CALLBACK_PATH)) throw new FakeError(400, 'invalid', `returnUrl must be the server’s ${GITHUB_PERSON_CALLBACK_PATH}.`);
    if (instance.kind === 'self_hosted') {
      const apiUrl = instance.apiUrl?.replace(/\/+$/, '') ?? null;
      if (!apiUrl || `${url.origin}${url.pathname.slice(0, -GITHUB_PERSON_CALLBACK_PATH.length)}` !== apiUrl) {
        throw new FakeError(400, 'invalid', 'returnUrl must be under the API_PUBLIC_URL this server registered.', { apiUrl });
      }
    } else if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new FakeError(400, 'invalid', 'returnUrl must be an https address.');
    }
    const id = `gps_${ulid()}`;
    const expiresAt = new Date(Date.now() + SESSION_MS).toISOString();
    this.personSessions.set(id, {
      id,
      status: 'pending',
      error: null,
      instanceId: instance.id,
      serverUserId,
      state,
      returnUrl,
      ...(requestedBy ? { requestedBy } : {}),
      connectionId: null,
      expiresAt,
    });
    const page = this.options.peoplePageUrl ?? this.options.pageUrl.replace(/\/install$/, '/people');
    return { status: 201, body: { id, url: `${page}/${id}`, expiresAt } };
  }

  private connectionView(connection: FakePersonConnection): CloudPersonConnection {
    return {
      id: connection.id,
      serverUserId: connection.serverUserId,
      githubUserId: connection.githubUserId,
      login: connection.login,
      name: connection.name,
      avatarUrl: connection.avatarUrl,
      status: connection.status,
      connectedAt: connection.connectedAt,
    };
  }

  /**
   * A pass-through call with `Otterflo-As-Person`: the connection must be this instance's (404) and
   * active, its token refreshed when it is about to end; GitHub's `401` revokes it. Either ending
   * answers the cloud's `403 person_revoked`. GitHub's answer comes back as it is, `X-GitHub-SSO` too.
   */
  private async personPassThrough(installationId: string, workspaceId: string, request: FakeRequest, rest: string, connectionId: string): Promise<FakeAnswer> {
    const connection = this.personConnections.get(connectionId);
    if (!connection || connection.instanceId !== request.instance.id) throw new FakeError(404, 'not_found', 'No such GitHub connection.');
    const ended = (reason: 'revoked' | 'expired') => {
      connection.status = reason;
      return new FakeError(403, 'person_revoked', 'This person’s GitHub sign-in ended. They connect GitHub again in Otterflo.', { reason });
    };
    if (connection.status !== 'active') throw ended(connection.status === 'expired' ? 'expired' : 'revoked');
    const people = this.github.people;
    if (connection.accessExpiresAt !== null && connection.accessExpiresAt - Date.now() < 5 * 60_000) {
      if (!connection.refreshToken) throw ended('expired');
      try {
        const tokens = await people.refresh(connection.refreshToken);
        connection.accessToken = tokens.accessToken;
        connection.refreshToken = tokens.refreshToken;
        connection.accessExpiresAt = tokens.accessExpiresAt ? tokens.accessExpiresAt.getTime() : null;
      } catch {
        throw ended('expired');
      }
    }
    const login = people.loginOf(connection.accessToken);
    if (!login) throw ended('revoked');
    this.personCalls.push(`${request.method} ${rest} ${connection.id}`);
    const raw: RawGithubRequest = {
      method: request.method as RawGithubRequest['method'],
      path: `${rest}${[...request.query.keys()].length ? `?${request.query.toString()}` : ''}`,
      ...(request.method !== 'GET' && request.raw !== undefined ? { body: request.body } : {}),
      permissions: {},
      repo: null,
    };
    const answer = await this.github.calls.route(
      { installationId, workspaceId },
      { kind: 'person', userId: connection.serverUserId, name: connection.name ?? login, login, linkId: connection.id },
      raw,
    );
    if (answer.status === 401) throw ended('revoked');
    const headers: Record<string, string> = { [GITHUB_UPSTREAM_HEADER]: 'github' };
    const sso = answer.headers.get('x-github-sso');
    if (sso) headers['x-github-sso'] = sso;
    return { status: answer.status, text: answer.text, headers };
  }

  private createSession(instance: FakeInstance, workspaceId: string, body: Json): FakeAnswer {
    const state = typeof body.state === 'string' ? body.state : '';
    const returnUrl = typeof body.returnUrl === 'string' ? body.returnUrl : '';
    if (!state || state.length > 1024) throw new FakeError(400, 'invalid', 'state is required.');
    // As the cloud checks it: strict, for its confirmation page.
    const requestedBy = fakeRequestedBy(body.requestedBy);
    let url: URL;
    try {
      url = new URL(returnUrl);
    } catch {
      throw new FakeError(400, 'invalid', 'returnUrl isn’t a URL.');
    }
    if (url.search || url.hash || !url.pathname.endsWith(GITHUB_SETUP_PATH)) throw new FakeError(400, 'invalid', `returnUrl must be the server’s ${GITHUB_SETUP_PATH}.`);
    // A linked server's return is its own registered API address (`PUT /v1/instance` first); hosted's any https one.
    if (instance.kind === 'self_hosted') {
      const apiUrl = instance.apiUrl?.replace(/\/+$/, '') ?? null;
      if (!apiUrl) throw new FakeError(409, 'conflict', 'Register this server’s addresses first (PUT /v1/instance).');
      if (`${url.origin}${url.pathname.slice(0, -GITHUB_SETUP_PATH.length)}` !== apiUrl) {
        throw new FakeError(400, 'invalid', 'returnUrl must be under the API_PUBLIC_URL this server registered.', { apiUrl });
      }
    }
    const id = `gis_${ulid()}`;
    const expiresAt = new Date(Date.now() + SESSION_MS).toISOString();
    this.sessions.set(id, { id, status: 'pending', setupAction: null, installation: null, verifiedPerson: false, error: null, expiresAt, instanceId: instance.id, workspaceId, state, returnUrl, ...(requestedBy ? { requestedBy } : {}) });
    return { status: 201, body: { id, url: `${this.options.pageUrl}/${id}`, expiresAt } };
  }

  private installationView(installationId: string, binding: Binding): Json {
    const info = this.github.installations.get(installationId);
    return {
      installationId,
      workspaceId: binding.workspaceId,
      account: info?.account ?? { login: 'unknown', type: 'Organization' },
      repositorySelection: info?.repositorySelection ?? 'selected',
      suspended: info?.suspended ?? false,
      boundAt: binding.boundAt,
    };
  }

  private gitToken(instance: FakeInstance, workspaceId: string, installationId: string, body: Json): FakeAnswer {
    const repo = typeof body.repo === 'string' ? body.repo : '';
    const access = body.access === 'read' || body.access === 'write' ? body.access : null;
    const runId = typeof body.runId === 'string' && body.runId ? body.runId : null;
    const branch = typeof body.branch === 'string' && body.branch ? body.branch : null;
    if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repo) || !access) throw new FakeError(400, 'invalid', 'repo and access are required.');
    if (access === 'write' && (!runId || !branch)) throw new FakeError(400, 'invalid', 'A write token needs the run’s id and branch.');
    const found = this.github.repos.get(repo.toLowerCase());
    if (!found || found.installationId !== installationId) throw new FakeError(404, 'not_found', `${repo} isn’t one of the repositories Otterflo’s App can see.`, { reason: 'repository_not_reachable' });
    if (access === 'write' && branch === found.defaultBranch) {
      throw new FakeError(400, 'invalid', `${branch} is ${found.repo}’s default branch: a run pushes only its own branch.`, { reason: 'default_branch' });
    }
    const expiresAt = new Date(Date.now() + 3_600_000).toISOString();
    const hosted = instance.kind === 'hosted';
    const upstreamUrl = found.gitUrl ?? (hosted ? `${this.options.githubUrl}/${found.repo}.git` : `${FAKE_GIT_PROXY_URL}/${installationId}/${found.repo}.git`);
    const secret = randomBytes(24).toString('base64url');
    const authorization = hosted ? basicTokenAuthorization(`ghs_fake${secret}`) : `Bearer ofcg_${secret}`;
    this.gitTokens.push({ instanceId: instance.id, workspaceId, installationId, repo: found.repo, access, runId, branch, upstreamUrl });
    return { status: 201, body: { upstreamUrl, authorization, expiresAt } };
  }

  // --- the REST pass-through, in GitHub's shapes ------------------------------------------------

  private async passThrough(installationId: string, workspaceId: string, request: FakeRequest, rest: string): Promise<FakeAnswer> {
    const asPerson = request.headers['otterflo-as-person'];
    if (asPerson) return this.personPassThrough(installationId, workspaceId, request, rest, asPerson);
    const link: GithubLink = { installationId, workspaceId };
    const github = (status: number, body: unknown, text?: string): FakeAnswer => {
      const out = text ?? (body === undefined ? '' : JSON.stringify(body));
      const etag = `W/"${createHash('sha1').update(out).digest('hex')}"`;
      const headers = { [GITHUB_UPSTREAM_HEADER]: 'github', etag, 'x-ratelimit-remaining': '4999', 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600) };
      if (request.method === 'GET' && status === 200 && request.headers['if-none-match'] === etag) return { status: 304, text: '', headers };
      return { status, text: out, headers };
    };
    const missing = () => github(404, { message: 'Not Found', documentation_url: 'https://docs.github.com/rest' });
    const pathPart = rest;
    const query = request.query;
    const method = request.method;
    this.calls.push(`${method} ${pathPart}`);
    if (method === 'POST' && pathPart === '/graphql') return this.graphqlPassThrough(link, request);
    try {
      if (method === 'GET' && pathPart === '/installation/repositories') {
        const repos = await this.github.repositories(link, 1000);
        const perPage = Number(query.get('per_page') ?? 30) || 30;
        const page = Number(query.get('page') ?? 1) || 1;
        return github(200, { total_count: repos.length, repositories: repos.slice((page - 1) * perPage, page * perPage).map((repo) => this.repoJson(repo.repo)) });
      }
      const match = /^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/.exec(pathPart);
      if (!match) return this.notAllowlisted();
      const repo = `${decodeURIComponent(match[1]!)}/${decodeURIComponent(match[2]!)}`;
      const sub = match[3] ?? '';
      const parts = sub.split('/').filter(Boolean).map(decodeURIComponent);
      const accept = request.headers.accept ?? '';
      if (method === 'GET' && sub === '') return github(200, this.repoJson((await this.github.repository(link, repo)).repo));
      if (method === 'GET' && parts[0] === 'branches' && parts.length === 1) {
        const branches = await this.github.branches(link, repo, 1000);
        const perPage = Number(query.get('per_page') ?? 30) || 30;
        const page = Number(query.get('page') ?? 1) || 1;
        return github(200, branches.slice((page - 1) * perPage, page * perPage).map((branch) => ({ name: branch.name, commit: { sha: branch.sha } })));
      }
      if (method === 'GET' && parts[0] === 'branches') {
        const name = parts.slice(1).join('/');
        const found = (await this.github.branches(link, repo, 1000)).find((branch) => branch.name === name);
        return found ? github(200, { name, commit: { sha: found.sha } }) : missing();
      }
      if (method === 'GET' && sub === '/pulls') {
        const state = (query.get('state') ?? 'open') as 'open' | 'closed' | 'all';
        const head = query.get('head');
        const pulls = (await this.github.listPulls(link, repo, state, 100)).filter((pull) => !head || `${repo.split('/')[0]}:${pull.headRef}` === head);
        return github(200, pulls.map((pull) => this.pullJson(pull)));
      }
      if (method === 'POST' && sub === '/pulls') {
        const body = request.body as { title?: string; head?: string; base?: string; body?: string; draft?: boolean };
        const pull = await this.github.openPull(link, repo, { title: String(body.title ?? ''), head: String(body.head ?? ''), base: String(body.base ?? ''), body: String(body.body ?? ''), draft: !!body.draft }, { userId: '' });
        return github(201, this.pullJson({ ...pull, author: 'otterflo[bot]', createdAt: null, updatedAt: null }));
      }
      // A merge card's pull request: read fresh, and merged on the person's Merge. Neither takes a query.
      const pullNumber = parts[0] === 'pulls' && PULL_NUMBER.test(parts[1] ?? '') ? Number(parts[1]) : null;
      if (method === 'GET' && pullNumber && parts.length === 2) {
        if ([...query.keys()].length) return this.notAllowlisted();
        const pull = await this.github.pull(link, repo, pullNumber);
        const size = pull.additions !== null && pull.deletions !== null && pull.changedFiles !== null ? { additions: pull.additions, deletions: pull.deletions, changed_files: pull.changedFiles } : {};
        const json = this.pullJson({ ...pull, createdAt: null, updatedAt: pull.updatedAt ?? null });
        const repos = { head: { ...(json.head as Json), repo: pull.headRepo ? { full_name: pull.headRepo } : null }, base: { ...(json.base as Json), repo: pull.baseRepo ? { full_name: pull.baseRepo } : null } };
        return github(200, { ...json, ...repos, mergeable_state: pull.mergeableState ?? 'unknown', ...size });
      }
      if (method === 'PUT' && pullNumber && parts.length === 3 && parts[2] === 'merge') {
        if ([...query.keys()].length) return this.notAllowlisted();
        const body = mergeBody(request.raw);
        if (!body) throw new FakeError(400, 'invalid', MERGE_BODY_HINT);
        const merged = await this.github.mergeAnswer(link, repo, pullNumber, { sha: body.sha, message: body.commit_message ?? '', method: body.merge_method ?? 'merge' }, { userId: '' });
        return github(merged.status, merged.body);
      }
      if (method === 'GET' && parts[0] === 'commits' && parts.length === 3 && parts[2] === 'check-runs') {
        const checks = (await this.github.checks(link, repo, parts[1]!)).filter((check) => check.source !== 'status');
        const perPage = Number(query.get('per_page') ?? 30) || 30;
        const page = Number(query.get('page') ?? 1) || 1;
        return github(200, {
          total_count: checks.length,
          check_runs: checks.slice((page - 1) * perPage, page * perPage).map((check, index) => ({
            id: check.jobId ? Number(check.jobId) : 9_000 + index,
            name: check.name,
            status: check.status,
            conclusion: check.conclusion,
            html_url: check.url,
            completed_at: check.completedAt ?? null,
            output: { title: check.summary ?? null, summary: null },
            app: { slug: check.jobId ? 'github-actions' : 'fake-ci' },
          })),
        });
      }
      // The combined status (contracts/cloud-services.md, (b) REST): the fake's statuses are its checks seeded as `source: "status"`.
      if (method === 'GET' && parts[0] === 'commits' && parts.length === 3 && parts[2] === 'status') {
        const statuses = (await this.github.checks(link, repo, parts[1]!)).filter((check) => check.source === 'status');
        const perPage = Number(query.get('per_page') ?? 30) || 30;
        const page = Number(query.get('page') ?? 1) || 1;
        return github(200, {
          state: 'pending',
          total_count: statuses.length,
          statuses: statuses.slice((page - 1) * perPage, page * perPage).map((check) => ({
            context: check.name,
            state: check.status !== 'completed' ? 'pending' : check.conclusion === 'success' ? 'success' : 'failure',
            target_url: check.url,
            description: check.summary ?? null,
            updated_at: check.completedAt ?? null,
          })),
        });
      }
      // A job's log: the cloud follows GitHub's redirect and answers the log's end as text.
      if (method === 'GET' && parts[0] === 'actions' && parts[1] === 'jobs' && parts.length === 4 && parts[3] === 'logs' && /^[1-9][0-9]{0,18}$/.test(parts[2]!)) {
        if ([...query.keys()].length) return this.notAllowlisted();
        const log = await this.github.jobLog(link, repo, parts[2]!);
        if (!log) return missing();
        const answer = github(200, undefined, log.text);
        return { ...answer, headers: { ...answer.headers, 'content-type': 'text/plain; charset=utf-8', 'otterflo-log-truncated': String(log.truncated) } };
      }
      if (method === 'GET' && parts[0] === 'commits' && parts.length === 2) {
        const sha = await this.github.commitOf(link, repo, parts[1]!);
        return accept.includes('application/vnd.github.sha') ? github(200, undefined, sha) : github(200, { sha });
      }
      if (method === 'GET' && sub === '/commits') {
        const sha = query.get('sha') ?? (await this.github.repository(link, repo)).defaultBranch;
        const commit = await this.github.lastCommit(link, repo, await this.github.commitOf(link, repo, sha));
        return github(200, commit ? [{ sha: commit.sha, commit: { message: commit.message, author: { name: commit.author, date: commit.date } } }] : []);
      }
      if (method === 'GET' && parts[0] === 'contents') {
        const ref = query.get('ref') ?? (await this.github.repository(link, repo)).defaultBranch;
        const sha = await this.github.commitOf(link, repo, ref);
        const path = parts.slice(1).join('/');
        try {
          const read = await this.github.file(link, repo, sha, path, 100 * 1024 * 1024);
          const name = path.split('/').pop() ?? path;
          return github(200, { type: 'file', name, path, size: read.size, encoding: 'base64', content: read.bytes.toString('base64') });
        } catch (error) {
          if (!(error instanceof ProviderError) || !/is a folder/.test(error.message)) {
            if (path) throw error;
          }
        }
        const entries = await this.github.folder(link, repo, sha, path);
        return github(200, entries.map((entry) => ({ type: entry.kind === 'folder' ? 'dir' : 'file', name: entry.name, path: entry.path, size: entry.size ?? 0 })));
      }
      if (method === 'GET' && parts[0] === 'compare' && parts.length === 2) {
        const at = parts[1]!.indexOf('...');
        if (at <= 0) return this.notAllowlisted();
        const compared = await this.github.compare(link, repo, parts[1]!.slice(0, at), parts[1]!.slice(at + 3));
        return github(200, { ahead_by: compared.aheadBy, behind_by: compared.behindBy, files: compared.files.map((file) => ({ filename: file.path, status: file.status, patch: file.patch ?? undefined })) });
      }
      if (method === 'POST' && parts[0] === 'issues' && parts.length === 3 && parts[2] === 'comments') {
        const body = request.body as { body?: string };
        await this.github.comment(link, repo, Number(parts[1]), String(body.body ?? ''), { userId: '' });
        return github(201, { id: this.github.comments.length, body: body.body ?? '' });
      }
      // The pull request page's routes (lib/fake-github-api.ts): as the App, as the real pass-through allows them.
      const routed = handleFakeRoute(this.github, { kind: 'app', userId: null, name: 'Otterflo', attribution: null, runId: null }, {
        method: method as GithubRequest['method'],
        path: pathPart,
        ...([...query.keys()].length ? { query: Object.fromEntries(query) } : {}),
        ...(method !== 'GET' ? { body: request.body } : {}),
        permissions: {},
      });
      if (routed) return github(routed.status, routed.body);
      return this.notAllowlisted();
    } catch (error) {
      if (error instanceof ProviderError && error.status === 404) return missing();
      if (error instanceof ProviderError && error.status === 422) return github(422, { message: 'Validation Failed' });
      if (error instanceof ProviderError && (error.status === 0 || error.status >= 500)) throw new FakeError(503, 'unavailable', 'GitHub can’t be reached right now. Try again later.', { reason: 'github_unavailable' });
      throw error;
    }
  }

  /**
   * GraphQL through the pass-through, as the real cloud's list allows it (contracts/pull-request-review.md,
   * "Otterflo Cloud's pass-through"): an operation by its name and the SHA-256 of its text, for the
   * repo `Otterflo-Repo` names, the App's token narrowed to it. The fake's list holds the repo page's
   * `RepoPullRequests` and `RepoPullRequestCounts` (contracts/github.md, "The repo page"), whose
   * searches must stay in that repo. An installation that hasn't accepted Checks or Commit statuses
   * (`setListModes`) gets its token without them; one without another permission, the cloud's `403
   * missing_capability`. GitHub's own refusals (its limits) come back with their headers.
   */
  private async graphqlPassThrough(link: GithubLink, request: FakeRequest): Promise<FakeAnswer> {
    const body = (request.body ?? {}) as { operationName?: unknown; query?: unknown; variables?: unknown };
    const query = typeof body.query === 'string' ? body.query : '';
    const name = typeof body.operationName === 'string' ? body.operationName : (/^\s*(?:query|mutation)\s+(\w+)/.exec(query)?.[1] ?? '');
    const repo = request.headers[REPO_HEADER];
    const variables = body.variables && typeof body.variables === 'object' ? (body.variables as Record<string, unknown>) : {};
    const allowed = FAKE_GRAPHQL_ALLOWLIST.get(name);
    if (!allowed || allowed.sha256 !== createHash('sha256').update(query, 'utf8').digest('hex') || !repo || !searchesStayIn(name, variables, repo)) this.notAllowlisted();
    const found = await this.github.repository(link, repo).catch(() => null);
    if (!found) throw new FakeError(404, 'not_found', `${repo} isn't one of the installation's repos.`, { reason: 'repository_not_reachable' });
    // The token: minted without the optional permissions the installation hasn't accepted; not at all without another.
    const notAccepted = fakePulls(this.github).notAccepted;
    if (allowed.permissions.some((permission) => notAccepted.has(permission) && !(allowed.optional as readonly string[]).includes(permission))) {
      throw new FakeError(
        403,
        'missing_capability',
        'Otterflo’s GitHub App hasn’t been granted what this call needs on this account yet. An owner of the account accepts the App’s new permissions on GitHub.',
        { reason: 'permission_not_granted' },
      );
    }
    const raw: RawGithubRequest = { method: 'POST', path: '/graphql', body: { query, variables }, permissions: {}, repo: found.repo, graphql: name };
    const answer = await this.github.calls.route(link, { kind: 'app', userId: null, name: 'Otterflo', attribution: null, runId: null }, raw);
    const headers: Record<string, string> = { [GITHUB_UPSTREAM_HEADER]: 'github' };
    for (const header of GRAPHQL_HEADERS) {
      const value = answer.headers.get(header);
      if (value !== null) headers[header] = value;
    }
    return { status: answer.status, text: answer.text, headers };
  }

  private notAllowlisted(): never {
    throw new FakeError(404, 'not_found', 'Otterflo Cloud doesn’t pass this GitHub call through.', { reason: 'not_allowlisted' });
  }

  private repoJson(name: string): Json {
    const repo = this.github.repos.get(name.toLowerCase())!;
    return {
      id: Number(repo.id),
      full_name: repo.repo,
      private: repo.private,
      default_branch: repo.defaultBranch,
      description: repo.description ?? null,
      language: repo.language ?? null,
      pushed_at: repo.pushedAt ?? null,
    };
  }

  private pullJson(pull: {
    number: number;
    url: string;
    title: string;
    state: 'open' | 'closed';
    draft: boolean;
    merged: boolean;
    mergedAt: string | null;
    headRef: string;
    headSha: string;
    baseRef: string;
    author: string | null;
    createdAt: string | null;
    updatedAt: string | null;
    headRepo?: string | null;
    baseRepo?: string | null;
  }): Json {
    return {
      number: pull.number,
      html_url: pull.url,
      title: pull.title,
      state: pull.state,
      draft: pull.draft,
      merged: pull.merged,
      merged_at: pull.mergedAt,
      head: { ref: pull.headRef, sha: pull.headSha, ...(pull.headRepo ? { repo: { full_name: pull.headRepo } } : {}) },
      base: { ref: pull.baseRef, ...(pull.baseRepo ? { repo: { full_name: pull.baseRepo } } : {}) },
      user: pull.author ? { login: pull.author } : null,
      created_at: pull.createdAt,
      updated_at: pull.updatedAt,
    };
  }
}
