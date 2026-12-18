import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, type Repository } from 'typeorm';
import { type Actor, displayName } from '../../auth/lib/actor.js';
import { CloudEventsService } from '../../cloud/services/cloud-events.service.js';
import { AppError, forbidden, invalid } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { Keyring, type Sealer } from '../../encryption/lib/keyring.js';
import { GITHUB_PERSON_CALLBACK_PATH } from '../../github/lib/cloud-github.js';
import { type ActorInput, type GithubActor, viaOtterflo } from '../../github/lib/github-actor.js';
import { githubAccountRequired, githubReconnect, type GithubUserProfile, type GithubUserTokens } from '../../github/lib/github-calls.js';
import { GITHUB_PROVIDER, type GithubProvider, ProviderError } from '../../github/lib/github-provider.js';
import { CloudGithubProvider } from '../../github/services/cloud-github.provider.js';
import { Member } from '../../members/entities/member.entity.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { primaryRole } from '../../workspaces/services/workspace-access.service.js';
import type { GithubConnectionDto, MyGithubAccountDto } from '../dto/github-accounts.dto.js';
import { GithubPersonLink } from '../entities/github-person-link.entity.js';
import { decide, type LinkState } from '../lib/actor-rules.js';
import { backTo, isReturnTo } from '../lib/return-to.js';
import {
  type CallbackError,
  callbackErrorOf,
  challengeOf,
  isState,
  newState,
  newVerifier,
  SIGN_IN_TTL_SECONDS,
  signInAad,
  signInKey,
  type SignInRecord,
} from '../lib/sign-in-state.js';
import { GithubPersonTokensService } from './github-person-tokens.service.js';

/** What the browser's return from GitHub (or Otterflo Cloud) carries. */
export interface CallbackQuery {
  code?: string;
  state?: string;
  error?: string;
  /** Otterflo Cloud's person session (`cloud`). */
  github_session?: string;
}

type Unavailable = Exclude<MyGithubAccountDto['reason'], null>;

const UNAVAILABLE: Record<Unavailable, string> = {
  github_not_set_up: "GitHub isn't set up on this server.",
  no_oauth_client: "GitHub sign-in needs the GitHub App's client ID and secret on this server (GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET).",
  service_off: "Otterflo Cloud's GitHub service is off for this server.",
  cloud_unreachable: "Otterflo Cloud can't be reached right now.",
};

/** A fake GitHub login for a person (the `fake` provider's sign-in): "Alex Morgan" is `alexmorgan`. */
const fakeLoginOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '').slice(0, 39) || 'person';

/**
 * People's own GitHub accounts (contracts/github-accounts.md): signing in through the GitHub App's
 * user authorization (`direct` here, `cloud` through Otterflo Cloud's connect service, `fake` in
 * memory), Disconnect, GitHub's revokes, and who each write a person makes on a pull request acts
 * as (`actorFor`, `canAct`). Agents never ask: their calls are the App's (`agentActor`). A person's
 * token never reaches a browser, a run, a log or an event.
 */
@Injectable()
export class GithubAccountsService implements OnModuleInit {
  private readonly logger = new Logger(GithubAccountsService.name);
  private readonly stateSealer: Sealer;
  private warnedNoExpiry = false;

  constructor(
    @InjectRepository(GithubPersonLink) private readonly links: Repository<GithubPersonLink>,
    @InjectRepository(Member) private readonly members: Repository<Member>,
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    @InjectEnv() private readonly env: Env,
    private readonly redis: RedisService,
    private readonly tokens: GithubPersonTokensService,
    private readonly cloudEvents: CloudEventsService,
    keyring: Keyring,
  ) {
    this.stateSealer = keyring.sealer('secret-value');
  }

  onModuleInit(): void {
    // A person removed the App on GitHub: Otterflo Cloud revoked their connections and says which (`cloud`).
    this.cloudEvents.on('github.person_revoked', async (event) => {
      const connectionId = typeof event.data.connectionId === 'string' ? event.data.connectionId : null;
      if (connectionId) await this.cloudConnectionRevoked(connectionId);
    });
  }

  // --- the person's account ------------------------------------------------------------------------

  /** `GET /v1/me/github`. */
  async account(actor: Actor): Promise<MyGithubAccountDto> {
    this.signedInPerson(actor);
    const reason = await this.unavailableReason();
    const link = await this.linkOf(actor.userId);
    return { available: reason === null, reason, provider: reason === 'github_not_set_up' ? null : this.provider.id, connection: link ? connectionView(link) : null };
  }

  /** Why people can't connect here now, or null. */
  async unavailableReason(): Promise<Unavailable | null> {
    if (this.provider instanceof CloudGithubProvider) {
      const reason = await this.provider.reason();
      // A plan's GitHub calls being used up stops calls, not signing in.
      return reason === 'plan_limit' ? null : reason;
    }
    if (!(await this.provider.isConfigured())) return 'github_not_set_up';
    return this.tokens.oauth() ? null : 'no_oauth_client';
  }

  /** `POST /v1/me/github/connect`: where the browser goes to connect (GitHub's page, or Otterflo Cloud's confirmation page). */
  async connect(actor: Actor, returnTo: unknown): Promise<{ url: string }> {
    this.signedInPerson(actor);
    if (!isReturnTo(returnTo)) throw invalid('returnTo must be a path of the web app, starting /w/.', { field: 'returnTo' });
    const reason = await this.unavailableReason();
    if (reason) throw new AppError('unavailable', UNAVAILABLE[reason], 503, { details: { reason } });
    const state = newState();
    const record: SignInRecord = { userId: actor.userId, provider: this.provider.id, returnTo, at: Date.now() };
    let url: string;
    if (this.provider instanceof CloudGithubProvider) {
      const session = await this.provider
        .createPersonSession({
          serverUserId: actor.userId,
          state,
          returnUrl: this.callbackUrl(),
          requestedBy: { ...(actor.name?.trim() ? { name: displayName(actor).slice(0, 200) } : {}), ...(actor.email ? { email: actor.email } : {}) },
        })
        .catch((error: unknown) => {
          throw error instanceof ProviderError && error.problem ? error.problem : new AppError('unavailable', UNAVAILABLE.cloud_unreachable, 503, { details: { reason: 'cloud_unreachable' } });
        });
      record.sessionId = session.id;
      url = session.url;
    } else {
      const oauth = this.tokens.oauth()!;
      const verifier = newVerifier();
      record.verifier = verifier;
      url = oauth.authorizeUrl({ state, challenge: challengeOf(verifier), redirectUri: this.callbackUrl(), login: fakeLoginOf(displayName(actor)) });
    }
    await this.redis.client.set(signInKey(state), this.stateSealer.seal(JSON.stringify(record), signInAad(state)), 'EX', SIGN_IN_TTL_SECONDS);
    return { url };
  }

  /**
   * `GET /v1/me/github/callback`: the browser back from GitHub (or Otterflo Cloud). The state is
   * read once and must be the signed-in person's; then the link is saved. Returns where the
   * browser goes: `<WEB_URL><returnTo>` with `github_account=connected` or `=error&code=`.
   */
  async callback(actor: Actor, query: CallbackQuery): Promise<string> {
    const record = isState(query.state) ? await this.takeSignIn(query.state) : null;
    if (!record || Date.now() - record.at > SIGN_IN_TTL_SECONDS * 1000) {
      return `${this.env.WEB_URL.replace(/\/+$/, '')}/?github_account=error&code=expired`;
    }
    const back = (outcome: 'connected' | CallbackError) =>
      backTo(this.env.WEB_URL, record.returnTo, outcome === 'connected' ? { github_account: 'connected' } : { github_account: 'error', code: outcome });
    if (record.userId !== actor.userId) {
      // Someone else's browser came back: the connection the cloud made for the person who started goes.
      if (this.provider instanceof CloudGithubProvider && record.sessionId && query.github_session === record.sessionId) await this.dropCloudSession(this.provider, record.sessionId);
      return back('wrong_person');
    }
    if (record.provider !== this.provider.id) return back('failed');
    try {
      const outcome = this.provider instanceof CloudGithubProvider ? await this.finishCloud(this.provider, actor, record, query) : await this.finishHere(actor, record, query);
      if (outcome !== 'connected') return back(outcome);
      await this.tokens.updated(actor.userId, 'connected');
      return back('connected');
    } catch (error) {
      if (error instanceof ProviderError) {
        this.logger.warn(`A GitHub sign-in for ${actor.userId} failed: ${error.message}`);
        return back(error.transient ? 'github_unavailable' : 'failed');
      }
      throw error;
    }
  }

  /** `DELETE /v1/me/github`: the token revoked (never the person's grant of the App) and the link gone. */
  async disconnect(actor: Actor): Promise<void> {
    this.signedInPerson(actor);
    await this.forget(actor.userId);
  }

  /**
   * A person deleted from the server: their links are revoked and deleted as on Disconnect. (A
   * person who only leaves a workspace keeps theirs: it is theirs, not the workspace's.)
   */
  async personDeleted(userId: string): Promise<void> {
    await this.forget(userId);
  }

  /**
   * GitHub's `github_app_authorization` `revoked` (contracts/github-accounts.md, "Disconnect,
   * revoke, and people leaving"): the person removed the App from their authorized apps, so their
   * link here needs reconnecting. The `direct` webhook hands it here; under `cloud`, Otterflo Cloud
   * says which connection (`github.person_revoked`).
   */
  async authorizationRevoked(githubUserId: string): Promise<void> {
    if (!/^[0-9]{1,20}$/.test(githubUserId) || this.provider.id === 'cloud') return;
    const found = await this.links.find({ where: { githubUserId, provider: this.provider.id, status: 'active' }, select: { id: true } });
    for (const link of found) await this.tokens.markEnded(link.id, 'revoked');
  }

  /** Otterflo Cloud revoked a person's connection (`github.person_revoked`). */
  async cloudConnectionRevoked(connectionId: string): Promise<void> {
    const found = await this.links.find({ where: { cloudConnectionId: connectionId, provider: 'cloud', status: 'active' }, select: { id: true } });
    for (const link of found) await this.tokens.markEnded(link.id, 'revoked');
  }

  /**
   * The workspace's members whose active link has one of `logins` (GitHub's case or any other),
   * keyed by the login as asked: the pull request page shows Otterflo names for them.
   */
  async peopleByLogin(workspaceId: string, logins: readonly string[]): Promise<Map<string, { userId: string; name: string }>> {
    const asked = new Map<string, string>();
    for (const login of logins) if (typeof login === 'string' && login) asked.set(login.toLowerCase(), login);
    const found = new Map<string, { userId: string; name: string }>();
    if (!asked.size) return found;
    const rows = (await this.links.query(
      `SELECT lower(l."login") AS "login", l."user_id" AS "user_id", u."name" AS "name", u."email" AS "email"
         FROM "github_person_links" l
         JOIN "workspace_members" m ON m."user_id" = l."user_id" AND m."workspace_id" = $1
         JOIN "users" u ON u."id" = l."user_id"
        WHERE l."provider" = $2 AND l."status" = 'active' AND lower(l."login") = ANY($3)`,
      [workspaceId, this.provider.id, [...asked.keys()]],
    )) as Array<{ login: string; user_id: string; name: string | null; email: string }>;
    for (const row of rows) found.set(asked.get(row.login) ?? row.login, { userId: row.user_id, name: row.name?.trim() || row.email });
    return found;
  }

  // --- who a write acts as ---------------------------------------------------------------------

  /**
   * Who a person's write on a pull request acts as (contracts/github-accounts.md, "The rules"):
   * themselves, the workspace's App ("Alex Morgan via Otterflo"), or nobody (`mark_viewed`, kept in
   * Otterflo). Throws `401 github_reconnect` or `403 github_account_required`; never switches
   * identity by itself.
   */
  async actorFor(input: ActorInput): Promise<GithubActor> {
    const { link, outcome } = await this.decideFor(input);
    if ('refused' in outcome) throw outcome.refused === 'github_reconnect' ? githubReconnect() : githubAccountRequired(input.action);
    const { userId, name } = input.user;
    if (outcome.actsAs === 'person') return { kind: 'person', userId, name, login: link!.login, linkId: link!.id };
    if (outcome.actsAs === 'app') return { kind: 'app', userId, name, attribution: viaOtterflo(name), runId: null };
    return { kind: 'none', userId };
  }

  /** `actorFor` without throwing, for the pull request page's buttons (`viewer.can`). */
  async canAct(input: ActorInput): Promise<{ allowed: boolean; actsAs: 'person' | 'app' | 'none' | null; reason: string | null }> {
    const { outcome } = await this.decideFor(input);
    if ('refused' in outcome) return { allowed: false, actsAs: null, reason: outcome.refused };
    return { allowed: true, actsAs: outcome.actsAs, reason: null };
  }

  /** An agent's run acts as the App, as today: named "<agent> for <person>"; its comments keep their own footer. */
  agentActor(run: { id: string; agent: { name: string }; startedBy: { userId: string; name: string } }): GithubActor {
    return { kind: 'app', userId: run.startedBy.userId, name: `${run.agent.name} for ${run.startedBy.name}`, attribution: null, runId: run.id };
  }

  /** The person's link under the server's provider, or null (one made under another provider counts as none). */
  async linkOf(userId: string): Promise<GithubPersonLink | null> {
    return this.links.findOne({ where: { userId, provider: this.provider.id } });
  }

  private async decideFor(input: ActorInput) {
    const link = await this.linkOf(input.user.userId);
    const state: LinkState = !link ? 'none' : link.status === 'active' ? 'active' : 'needs_reconnect';
    const outcome = await decide({
      action: input.action,
      link: state,
      ...(input.prefer === 'app' ? { prefer: 'app' as const } : {}),
      mayUseApp: async () => {
        if (input.conversationPersonId && input.conversationPersonId === input.user.userId) return true;
        const member = await this.members.findOne({ where: { workspaceId: input.workspaceId, userId: input.user.userId }, select: { role: true } });
        return !!member && primaryRole(member.role) !== 'member';
      },
    });
    return { link, outcome };
  }

  // --- signing in ------------------------------------------------------------------------------

  private callbackUrl(): string {
    return `${this.env.API_PUBLIC_URL.replace(/\/+$/, '')}${GITHUB_PERSON_CALLBACK_PATH}`;
  }

  /** A browser or desktop session of a person: never an API key, a run or an agent's connection. */
  private signedInPerson(actor: Actor): void {
    if (actor.apiKey || actor.run || actor.connection) throw forbidden('Your GitHub account is for you, signed in: not for an API key or an agent.');
  }

  private async takeSignIn(state: string): Promise<SignInRecord | null> {
    const sealed = await this.redis.client.getdel(signInKey(state));
    if (!sealed) return null;
    try {
      const record = JSON.parse(this.stateSealer.openText(sealed, signInAad(state))) as SignInRecord;
      return typeof record.userId === 'string' && isReturnTo(record.returnTo) && typeof record.at === 'number' ? record : null;
    } catch {
      return null;
    }
  }

  /** `direct` and `fake`: the code exchanged with the PKCE verifier, the person read, the link saved. */
  private async finishHere(actor: Actor, record: SignInRecord, query: CallbackQuery): Promise<'connected' | CallbackError> {
    if (query.error) return callbackErrorOf(query.error);
    const oauth = this.tokens.oauth();
    if (!oauth || !record.verifier || typeof query.code !== 'string' || !query.code || query.code.length > 512) return 'failed';
    const tokens = await oauth.exchange({ code: query.code, verifier: record.verifier, redirectUri: this.callbackUrl() });
    let profile: GithubUserProfile;
    try {
      profile = await oauth.user(tokens.accessToken);
    } catch (error) {
      await oauth.revoke(tokens.accessToken).catch(() => undefined);
      throw error;
    }
    if (!tokens.refreshToken && !tokens.accessExpiresAt && !this.warnedNoExpiry) {
      this.warnedNoExpiry = true;
      this.logger.warn("The GitHub App's user tokens don't expire. Turn on User-to-server token expiration in its settings.");
    }
    return this.saveHere(actor.userId, profile, tokens);
  }

  private async saveHere(userId: string, profile: GithubUserProfile, tokens: GithubUserTokens): Promise<'connected' | 'github_account_in_use'> {
    const oauth = this.tokens.oauth()!;
    const provider = this.provider.id;
    const taken = await this.links.findOne({ where: { githubUserId: profile.id, provider }, select: { id: true, userId: true } });
    if (taken && taken.userId !== userId) {
      await oauth.revoke(tokens.accessToken).catch((error: unknown) => this.logger.warn(`A GitHub token wasn't revoked: ${error instanceof Error ? error.message : String(error)}`));
      return 'github_account_in_use';
    }
    const existing = await this.tokens.withTokens({ userId, provider });
    const id = existing?.id ?? randomUUID();
    const row = {
      id,
      userId,
      provider,
      githubUserId: profile.id,
      login: profile.login,
      name: profile.name,
      avatarUrl: profile.avatarUrl,
      cloudConnectionId: null,
      ...this.tokens.sealedTokens(id, tokens),
      status: 'active' as const,
      statusReason: null,
      connectedAt: new Date(),
      refreshedAt: null,
      lastUsedAt: null,
    };
    try {
      if (existing) await this.links.update({ id }, row);
      else await this.links.insert(row);
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        await oauth.revoke(tokens.accessToken).catch(() => undefined);
        return 'github_account_in_use';
      }
      throw error;
    }
    // Connecting again replaces the link: the token it had ends (its own, never the grant).
    const old = existing ? this.tokens.accessTokenOf(existing) : null;
    if (old && old !== tokens.accessToken) await oauth.revoke(old).catch(() => undefined);
    return 'connected';
  }

  /** `cloud`: the person session Otterflo Cloud finished, and its connection saved here by its id. */
  private async finishCloud(provider: CloudGithubProvider, actor: Actor, record: SignInRecord, query: CallbackQuery): Promise<'connected' | CallbackError> {
    if (!record.sessionId || query.github_session !== record.sessionId) return 'failed';
    const session = await provider.personSession(record.sessionId);
    if (query.error || session.status !== 'connected' || !session.connection) return callbackErrorOf(query.error ?? session.error ?? undefined);
    const connection = session.connection;
    if (connection.serverUserId !== actor.userId) return 'failed';
    const taken = await this.links.findOne({ where: { githubUserId: connection.githubUserId, provider: 'cloud' }, select: { id: true, userId: true } });
    if (taken && taken.userId !== actor.userId) {
      await provider.deletePersonConnection(connection.id).catch(() => undefined);
      return 'github_account_in_use';
    }
    const existing = await this.links.findOne({ where: { userId: actor.userId, provider: 'cloud' }, select: { id: true } });
    const row = {
      userId: actor.userId,
      provider: 'cloud',
      githubUserId: connection.githubUserId,
      login: connection.login,
      name: connection.name,
      avatarUrl: connection.avatarUrl,
      cloudConnectionId: connection.id,
      accessTokenSealed: null,
      refreshTokenSealed: null,
      accessExpiresAt: null,
      refreshExpiresAt: null,
      status: 'active' as const,
      statusReason: null,
      connectedAt: new Date(),
      refreshedAt: null,
      lastUsedAt: null,
    };
    try {
      if (existing) await this.links.update({ id: existing.id }, row);
      else await this.links.insert(row);
    } catch (error) {
      if ((error as { code?: string }).code === '23505') {
        await provider.deletePersonConnection(connection.id).catch(() => undefined);
        return 'github_account_in_use';
      }
      throw error;
    }
    return 'connected';
  }

  private async dropCloudSession(provider: CloudGithubProvider, sessionId: string): Promise<void> {
    try {
      const session = await provider.personSession(sessionId);
      if (session.connection) await provider.deletePersonConnection(session.connection.id);
    } catch (error) {
      this.logger.warn(`A GitHub connection made for someone else's sign-in wasn't deleted at Otterflo Cloud: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Every link of the person: revoked where the server's provider can (a revoke that fails is logged), then deleted. */
  private async forget(userId: string): Promise<void> {
    const ids = (await this.links.find({ where: { userId }, select: { id: true } })).map((link) => link.id);
    if (!ids.length) return;
    for (const id of ids) {
      const link = await this.tokens.withTokens({ id });
      if (!link || link.provider !== this.provider.id) continue;
      try {
        if (this.provider instanceof CloudGithubProvider) {
          if (link.cloudConnectionId) await this.provider.deletePersonConnection(link.cloudConnectionId);
        } else {
          const token = this.tokens.accessTokenOf(link);
          if (token) await this.tokens.oauth()?.revoke(token);
        }
      } catch (error) {
        this.logger.warn(`A GitHub sign-in wasn't revoked on Disconnect (the link goes anyway): ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    await this.links.delete({ id: In(ids) });
    await this.tokens.updated(userId, 'disconnected');
  }
}

function connectionView(link: GithubPersonLink): GithubConnectionDto {
  return {
    login: link.login,
    name: link.name,
    avatarUrl: link.avatarUrl,
    githubUserId: link.githubUserId,
    connectedAt: link.connectedAt.toISOString(),
    status: link.status,
    statusReason: link.status === 'active' ? null : link.statusReason,
  };
}
