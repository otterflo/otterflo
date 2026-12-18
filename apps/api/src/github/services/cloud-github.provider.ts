import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { CloudError } from '../../cloud/lib/cloud-wire.js';
import { type ServiceBlock, CloudService } from '../../cloud/services/cloud.service.js';
import {
  type CloudInstallation,
  type CloudPersonSession,
  cloudProviderError,
  GITHUB_SETUP_PATH,
  GITHUB_UPSTREAM_HEADER,
  type InstallSession,
  installErrorMessage,
} from '../lib/cloud-github.js';
import { FakeCloudGithub, type FakeCloudGithubSeed } from '../lib/fake-cloud-github.js';
import type { RequestedBy } from '../../plugins/lib/connect-client.js';
import { type GithubLink, type GithubProvider, type GitUpstream, type LinkInfo, ProviderError, type UpstreamRun, type WebhookDelivery } from '../lib/github-provider.js';
import { GITHUB_API_VERSION, GITHUB_JSON, GithubRest, type RestAnswer, type RestRequest } from '../lib/github-rest.js';
import { type PersonCredential, PersonSignInEnded, ProviderCalls, type RawGithubAnswer, type RawGithubRequest } from '../lib/github-calls.js';
import type { PersonActor } from '../lib/github-actor.js';

/** The header that sends a pass-through call as a person's own sign-in, by their connection's id. */
export const AS_PERSON_HEADER = 'otterflo-as-person';
/** The repo a GraphQL call's token is for. */
export const REPO_HEADER = 'otterflo-repo';

/**
 * The cloud provider's GithubCalls: the pass-through, as the App, or with `Otterflo-As-Person:
 * <connection id>`, where the cloud sends the person's own token (refreshed there; it never leaves
 * the connect service). The cloud's `403 person_revoked` ends the person's link here.
 */
class CloudCalls extends ProviderCalls {
  constructor(private readonly provider: CloudGithubProvider) {
    super();
  }

  protected async sendAsApp(link: GithubLink, request: RawGithubRequest): Promise<RawGithubAnswer> {
    try {
      return await this.provider.passThrough(link, restOf(request), request.graphql && request.repo ? { [REPO_HEADER]: request.repo } : {});
    } catch (error) {
      throw cloudProviderError(error);
    }
  }

  protected async sendAsPerson(link: GithubLink, _actor: PersonActor, credential: PersonCredential, request: RawGithubRequest): Promise<RawGithubAnswer> {
    if (credential.kind !== 'cloud') throw new ProviderError(500, 'A call as a person through Otterflo Cloud needs their connection.');
    const headers: Record<string, string> = { [AS_PERSON_HEADER]: credential.connectionId };
    if (request.graphql && request.repo) headers[REPO_HEADER] = request.repo;
    try {
      return await this.provider.passThrough(link, restOf(request), headers);
    } catch (error) {
      if (error instanceof CloudError && error.code === 'person_revoked') throw new PersonSignInEnded(error.details?.reason === 'expired' ? 'expired' : 'revoked');
      throw cloudProviderError(error);
    }
  }
}

const restOf = (request: RawGithubRequest): RestRequest => ({
  method: request.method,
  path: request.path,
  permissions: request.permissions,
  ...(request.repo ? { repo: request.repo } : {}),
  ...(request.etag ? { ifNoneMatch: request.etag } : {}),
  ...(request.body !== undefined ? { body: request.body } : {}),
});

/**
 * The cloud provider (contracts/cloud-services.md, "GitHub: the `cloud` provider"): Otterflo's
 * GitHub App, held by Otterflo Cloud, so this server registers none. It acts as the App
 * (`otterflo[bot]`). Its REST calls are GithubRest's, the direct provider's own, sent through the
 * cloud's pass-through (`/v1/github/installations/:id/api/<GitHub path>`) with the server's key;
 * linking goes through install sessions, git through the cloud's git proxy with a git token per
 * run, repo and branch, and GitHub's webhooks come as `github.delivery` events from the reader
 * (GithubCloudEventsService). On while the server is linked with `github` on.
 */
@Injectable()
export class CloudGithubProvider extends GithubRest implements GithubProvider {
  readonly id = 'cloud' as const;
  readonly actsAs = 'app' as const;
  /** The fake GitHub service, when `OTTERFLO_CLOUD=fake`: tests and development seed and drive it. */
  readonly fake: FakeCloudGithub | null;
  /** Calls as a person (`Otterflo-As-Person`) or the App, through the pass-through (contracts/github-accounts.md). */
  readonly calls: ProviderCalls = new CloudCalls(this);

  constructor(
    private readonly cloud: CloudService,
    @InjectEnv() private readonly env: Env,
  ) {
    super();
    if (cloud.fake) {
      this.fake = new FakeCloudGithub(cloud.fake, {
        pageUrl: `${env.API_PUBLIC_URL}/v1/github/cloud/fake/install`,
        peoplePageUrl: `${env.API_PUBLIC_URL}/v1/github/cloud/fake/people`,
        githubUrl: env.GITHUB_URL,
        seed: (cloud.seed().cloud?.github ?? {}) as FakeCloudGithubSeed,
      });
      this.fake.attach();
    } else {
      this.fake = null;
    }
  }

  async isConfigured(): Promise<boolean> {
    if (this.cloud.mode === 'off') return false;
    const row = await this.cloud.link();
    if (!row || row.status === 'revoked' || row.status === 'key_refused') return false;
    const github = row.services.github;
    return !!github?.on && !!github.approved;
  }

  /**
   * Why GitHub through the cloud can't serve now, in the plugins catalog's words: null when it can
   * (a plan limit stops only REST calls, never git), else `github_not_set_up` (not linked),
   * `service_off` or `cloud_unreachable`.
   */
  async reason(): Promise<'github_not_set_up' | 'service_off' | 'cloud_unreachable' | 'plan_limit' | null> {
    if (await this.isConfigured()) {
      const block: ServiceBlock | null = await this.cloud.block('github');
      return block === 'cloud_unreachable' || block === 'plan_limit' ? block : null;
    }
    if (this.cloud.mode === 'off') return 'github_not_set_up';
    const row = await this.cloud.link();
    return row && row.status !== 'revoked' && row.status !== 'key_refused' ? 'service_off' : 'github_not_set_up';
  }

  // --- linking --------------------------------------------------------------------------------

  /**
   * An install session: Otterflo Cloud's confirmation page (naming this server, the workspace and who asked), then GitHub's
   * install page for Otterflo's App; the cloud sends the browser back to this server's setup route.
   */
  async installUrl(input: { state: string; workspaceId: string; requestedBy?: RequestedBy }): Promise<string> {
    try {
      const { body } = await this.cloud.client.request<{ id: string; url: string; expiresAt: string }>({
        method: 'POST',
        path: '/v1/github/install-sessions',
        workspaceId: input.workspaceId,
        body: {
          state: input.state,
          returnUrl: `${this.env.API_PUBLIC_URL.replace(/\/+$/, '')}${GITHUB_SETUP_PATH}`,
          ...(input.requestedBy && Object.keys(input.requestedBy).length ? { requestedBy: input.requestedBy } : {}),
        },
        idempotencyKey: `of-github-install-${randomUUID()}`,
      });
      return body.url;
    } catch (error) {
      throw cloudProviderError(error);
    }
  }

  /** The install session the cloud sent the browser back with: bound to this workspace, for this installation. */
  async confirmLink(input: { installationId: string; workspaceId: string; cloudSession?: string }): Promise<LinkInfo & { verifiedPerson: boolean }> {
    if (!input.cloudSession) throw new ProviderError(400, "Otterflo Cloud didn't say which install this was. Start again from Otterflo.");
    const session = await this.session(input.workspaceId, input.cloudSession);
    if (session.status !== 'bound' || !session.installation) throw new ProviderError(400, installErrorMessage(session.error, session.installation?.account.login ?? null));
    if (session.installation.installationId !== input.installationId) throw new ProviderError(400, "GitHub's installation and Otterflo Cloud's don't match. Start again from Otterflo.");
    return {
      installationId: session.installation.installationId,
      account: session.installation.account,
      repositorySelection: session.installation.repositorySelection,
      suspended: session.installation.suspended,
      verifiedPerson: session.verifiedPerson,
    };
  }

  /** `GET /v1/github/install-sessions/:id`. */
  async session(workspaceId: string, id: string): Promise<InstallSession> {
    try {
      return (await this.cloud.client.request<InstallSession>({ method: 'GET', path: `/v1/github/install-sessions/${encodeURIComponent(id)}`, workspaceId })).body;
    } catch (error) {
      if (error instanceof CloudError && error.status === 404 && !error.details?.workspace) throw new ProviderError(400, 'This install expired. Start again from Otterflo.');
      throw cloudProviderError(error);
    }
  }

  /** The workspace let go of its link: the installation is unbound, so another workspace may install it (`DELETE …/installations/:id`). */
  async forget(link: GithubLink): Promise<void> {
    try {
      await this.cloud.client.request({
        method: 'DELETE',
        path: `/v1/github/installations/${encodeURIComponent(link.installationId)}`,
        workspaceId: link.workspaceId,
        idempotencyKey: `of-github-release-${randomUUID()}`,
      });
    } catch (error) {
      if (error instanceof CloudError && error.status === 404 && !error.details?.workspace) return;
      throw cloudProviderError(error);
    }
  }

  /** Every installation bound to this server's workspaces (`GET /v1/github/installations`): the floor's sync. */
  async installations(): Promise<CloudInstallation[]> {
    try {
      const { body } = await this.cloud.client.request<{ installations?: CloudInstallation[] }>({ method: 'GET', path: '/v1/github/installations' });
      return Array.isArray(body.installations) ? body.installations : [];
    } catch (error) {
      throw cloudProviderError(error);
    }
  }

  // --- (a) git ----------------------------------------------------------------------------------

  /**
   * A git token from the cloud for one repo (`POST …/git-tokens`): the cloud's git proxy and
   * `Bearer ofcg_…` (hosted: GitHub itself with an installation token). A write names the run and
   * the one branch it may push; a mirror's read names neither.
   */
  async gitUpstream(link: GithubLink, repo: string, access: 'read' | 'write', _actingFor: unknown, run?: UpstreamRun): Promise<GitUpstream> {
    if (access === 'write' && !run) throw new ProviderError(400, 'A push through Otterflo Cloud names its run and branch.');
    try {
      const { body } = await this.cloud.client.request<{ upstreamUrl: string; authorization: string; expiresAt: string }>({
        method: 'POST',
        path: `/v1/github/installations/${encodeURIComponent(link.installationId)}/git-tokens`,
        workspaceId: link.workspaceId,
        body: { repo, access, ...(run ? { runId: run.runId, branch: run.branch } : {}) },
        idempotencyKey: `of-git-token-${randomUUID()}`,
      });
      return { url: body.upstreamUrl, authorization: body.authorization, expiresAt: body.expiresAt };
    } catch (error) {
      throw cloudProviderError(error);
    }
  }

  // --- (b) REST, through the pass-through ---------------------------------------------------------

  protected async send(link: GithubLink, request: RestRequest): Promise<RestAnswer> {
    try {
      return await this.passThrough(link, request);
    } catch (error) {
      throw cloudProviderError(error);
    }
  }

  /**
   * One call through the pass-through, any status GitHub answered; the cloud's own refusals throw
   * CloudError as they came. `headers`: `Otterflo-As-Person` for a person's call, `Otterflo-Repo`
   * for a GraphQL call's repo.
   */
  async passThrough(link: GithubLink, request: RestRequest, extra: Record<string, string> = {}): Promise<RestAnswer> {
    const headers: Record<string, string> = { accept: request.accept ?? GITHUB_JSON, 'x-github-api-version': GITHUB_API_VERSION, ...extra };
    if (request.ifNoneMatch) headers['if-none-match'] = request.ifNoneMatch;
    const answer = await this.cloud.client.passThrough({
      method: request.method,
      path: `/v1/github/installations/${encodeURIComponent(link.installationId)}/api${request.path}`,
      workspaceId: link.workspaceId,
      headers,
      ...(request.body !== undefined ? { body: request.body } : {}),
      ...(request.method !== 'GET' ? { idempotencyKey: `of-github-api-${randomUUID()}` } : {}),
      upstreamHeader: GITHUB_UPSTREAM_HEADER,
      ...(request.maxBytes !== undefined ? { maxBytes: request.maxBytes } : {}),
      ...(request.timeoutMs !== undefined ? { timeoutMs: request.timeoutMs } : {}),
    });
    return {
      status: answer.status,
      headers: { get: (name: string) => answer.headers[name.toLowerCase()] ?? null },
      text: answer.text,
      ...(answer.bytes ? { bytes: Buffer.from(answer.bytes) } : {}),
    };
  }

  // --- people's own GitHub sign-ins (contracts/github-accounts.md, "Hosted and Otterflo Cloud servers") ---

  /** A person session: the cloud's confirmation page, then GitHub's, then back to `returnUrl` (`POST /v1/github/people/sessions`). */
  async createPersonSession(input: { serverUserId: string; state: string; returnUrl: string; requestedBy: { name?: string; email?: string } }): Promise<{ id: string; url: string; expiresAt: string }> {
    try {
      const { body } = await this.cloud.client.request<{ id: string; url: string; expiresAt: string }>({
        method: 'POST',
        path: '/v1/github/people/sessions',
        body: {
          serverUserId: input.serverUserId,
          state: input.state,
          returnUrl: input.returnUrl,
          ...(Object.keys(input.requestedBy).length ? { requestedBy: input.requestedBy } : {}),
        },
        idempotencyKey: `of-github-person-${randomUUID()}`,
      });
      return body;
    } catch (error) {
      throw cloudProviderError(error);
    }
  }

  /** `GET /v1/github/people/sessions/:id`. */
  async personSession(id: string): Promise<CloudPersonSession> {
    try {
      return (await this.cloud.client.request<CloudPersonSession>({ method: 'GET', path: `/v1/github/people/sessions/${encodeURIComponent(id)}` })).body;
    } catch (error) {
      throw cloudProviderError(error);
    }
  }

  /** `DELETE /v1/github/people/:id`: revoked at GitHub and deleted there. One that is gone already is fine. */
  async deletePersonConnection(id: string): Promise<void> {
    try {
      await this.cloud.client.request({ method: 'DELETE', path: `/v1/github/people/${encodeURIComponent(id)}`, idempotencyKey: `of-github-person-delete-${randomUUID()}` });
    } catch (error) {
      if (error instanceof CloudError && error.status === 404) return;
      throw cloudProviderError(error);
    }
  }

  // --- (c) webhooks -----------------------------------------------------------------------------

  /** GitHub delivers to the cloud, never here: deliveries come as `github.delivery` events. */
  readWebhook(): WebhookDelivery | null {
    return null;
  }
}
