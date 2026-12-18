import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { MeEventsHub } from '../../agent-files/services/me-events.hub.js';
import { unavailable } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { Keyring, type Sealer } from '../../encryption/lib/keyring.js';
import type { PersonActor } from '../../github/lib/github-actor.js';
import {
  githubReconnect,
  type GithubUserOAuth,
  type GithubUserTokens,
  type PersonCredential,
  type PersonCredentials,
  ProviderCalls,
  type SignInEnd,
} from '../../github/lib/github-calls.js';
import { GITHUB_PROVIDER, type GithubProvider, ProviderError } from '../../github/lib/github-provider.js';
import { FakeGithubProvider } from '../../github/services/fake-github.provider.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { GithubPersonLink } from '../entities/github-person-link.entity.js';
import { DirectGithubOAuth } from '../lib/github-oauth.js';

/** A token with less than this left is refreshed before a call. */
const REFRESH_BEFORE_MS = 5 * 60_000;
/** The refresh's lock: GitHub's old refresh token stops working, so two calls never refresh at once. */
const LOCK_MS = 30_000;
/** How long a call waits for another's refresh. */
const WAIT_MS = 15_000;
/** `last_used_at` is written at most this often per link. */
const TOUCH_MS = 5 * 60_000;

const refreshLockKey = (linkId: string) => `otterflo:github:person-refresh:${linkId}`;
const RELEASE_LOCK = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;

/** A link with its sealed tokens read (the columns aren't selected by default). */
export type LinkWithTokens = GithubPersonLink;

const reconnect = () => new ProviderError(401, 'The person’s GitHub sign-in ended.', githubReconnect());

/**
 * People's GitHub tokens (contracts/github-accounts.md, "Tokens"): sealed at rest with the
 * keyring's `github-user-token`, each bound to its row and field; refreshed before they end and
 * once more after GitHub's `401`, under a lock; a sign-in GitHub ended marks the link
 * `needs_reconnect` and tells the person (`github.account.updated`). It is the provider's
 * PersonCredentials: the only way a call as a person gets a credential. Never logs a token.
 */
@Injectable()
export class GithubPersonTokensService implements PersonCredentials, OnModuleInit {
  private readonly logger = new Logger(GithubPersonTokensService.name);
  private readonly sealer: Sealer;
  private directOAuth: DirectGithubOAuth | null = null;
  private readonly touched = new Map<string, number>();

  constructor(
    @InjectRepository(GithubPersonLink) private readonly links: Repository<GithubPersonLink>,
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    @InjectEnv() private readonly env: Env,
    private readonly redis: RedisService,
    private readonly hub: MeEventsHub,
    keyring: Keyring,
  ) {
    this.sealer = keyring.sealer('github-user-token');
  }

  onModuleInit(): void {
    const calls = (this.provider as { calls?: unknown }).calls;
    if (calls instanceof ProviderCalls) calls.usePeople(this);
  }

  /**
   * The OAuth half of a sign-in for a provider whose tokens are kept here: `direct` with its OAuth
   * client (`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`), `fake` in memory. Null otherwise.
   */
  oauth(): GithubUserOAuth | null {
    if (this.provider instanceof FakeGithubProvider) return this.provider.people;
    if (this.provider.id !== 'direct' || !this.env.GITHUB_CLIENT_ID || !this.env.GITHUB_CLIENT_SECRET) return null;
    this.directOAuth ??= new DirectGithubOAuth({
      webUrl: this.env.GITHUB_URL,
      apiUrl: this.env.GITHUB_API_URL,
      clientId: this.env.GITHUB_CLIENT_ID,
      clientSecret: this.env.GITHUB_CLIENT_SECRET,
    });
    return this.directOAuth;
  }

  // --- sealing ---------------------------------------------------------------------------------

  seal(linkId: string, field: 'access' | 'refresh', token: string): string {
    return this.sealer.seal(token, `github-user-token:${linkId}:${field}`);
  }

  open(linkId: string, field: 'access' | 'refresh', sealed: string): string {
    return this.sealer.openText(sealed, `github-user-token:${linkId}:${field}`);
  }

  /** The columns a sign-in's tokens fill, sealed for the row. */
  sealedTokens(linkId: string, tokens: GithubUserTokens): Pick<GithubPersonLink, 'accessTokenSealed' | 'refreshTokenSealed' | 'accessExpiresAt' | 'refreshExpiresAt'> {
    return {
      accessTokenSealed: this.seal(linkId, 'access', tokens.accessToken),
      refreshTokenSealed: tokens.refreshToken ? this.seal(linkId, 'refresh', tokens.refreshToken) : null,
      accessExpiresAt: tokens.accessExpiresAt,
      refreshExpiresAt: tokens.refreshExpiresAt,
    };
  }

  /** A link with its sealed tokens. */
  withTokens(where: { id: string } | { userId: string; provider: string }): Promise<LinkWithTokens | null> {
    const query = this.links.createQueryBuilder('link').addSelect('link.accessTokenSealed').addSelect('link.refreshTokenSealed');
    if ('id' in where) query.where('link.id = :id', { id: where.id });
    else query.where('link.user_id = :userId AND link.provider = :provider', where);
    return query.getOne();
  }

  /** The access token of a link, or null when it has none or it doesn't open. */
  accessTokenOf(link: LinkWithTokens): string | null {
    if (!link.accessTokenSealed) return null;
    try {
      return this.open(link.id, 'access', link.accessTokenSealed);
    } catch {
      this.logger.warn(`A GitHub token of link ${link.id} doesn't open with this server's keys.`);
      return null;
    }
  }

  // --- PersonCredentials -----------------------------------------------------------------------

  async credential(actor: PersonActor): Promise<PersonCredential> {
    const link = await this.withTokens({ id: actor.linkId });
    if (!link || link.userId !== actor.userId || link.provider !== this.provider.id || link.status !== 'active') throw reconnect();
    this.touch(link.id);
    if (link.provider === 'cloud') {
      if (!link.cloudConnectionId) throw reconnect();
      return { kind: 'cloud', connectionId: link.cloudConnectionId };
    }
    const token = this.accessTokenOf(link);
    if (!token) {
      await this.markEnded(link.id, 'revoked');
      throw reconnect();
    }
    if (!link.accessExpiresAt || link.accessExpiresAt.getTime() - Date.now() > REFRESH_BEFORE_MS) return { kind: 'token', token };
    const fresh = await this.refresh(link.id, token);
    if (!fresh) throw reconnect();
    return { kind: 'token', token: fresh };
  }

  async refused(actor: PersonActor, used: PersonCredential): Promise<PersonCredential | null> {
    // Otterflo Cloud refreshes its own and answers `person_revoked` for a sign-in that ended.
    if (used.kind === 'cloud') {
      await this.markEnded(actor.linkId, 'revoked');
      return null;
    }
    const token = await this.refresh(actor.linkId, used.token, true);
    return token ? { kind: 'token', token } : null;
  }

  async ended(actor: PersonActor, reason: SignInEnd): Promise<void> {
    await this.markEnded(actor.linkId, reason);
  }

  /**
   * A token newer than `seen`: another call's refresh, or a refresh now under the lock. Null when
   * the sign-in ended (the link is marked): GitHub refused the refresh (`refresh_failed`), the
   * refresh token is past its life (`expired`), or there is none (`afterRefusal`: GitHub's `401`
   * on a token that doesn't expire, `revoked`). Throws ProviderError when GitHub can't be reached.
   */
  async refresh(linkId: string, seen: string, afterRefusal = false): Promise<string | null> {
    const oauth = this.oauth();
    const key = refreshLockKey(linkId);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const owner = randomUUID();
      const locked = await this.redis.client.set(key, owner, 'PX', LOCK_MS, 'NX');
      if (!locked) {
        await this.waitForUnlock(key);
        const link = await this.withTokens({ id: linkId });
        if (!link || link.status !== 'active') return null;
        const current = this.accessTokenOf(link);
        if (current && current !== seen) return current;
        continue;
      }
      try {
        const link = await this.withTokens({ id: linkId });
        if (!link || link.status !== 'active') return null;
        const current = this.accessTokenOf(link);
        if (current && current !== seen) return current;
        if (!link.refreshTokenSealed || !oauth) {
          await this.markEnded(linkId, afterRefusal ? 'revoked' : 'expired');
          return null;
        }
        if (link.refreshExpiresAt && link.refreshExpiresAt.getTime() <= Date.now()) {
          await this.markEnded(linkId, 'expired');
          return null;
        }
        let tokens: GithubUserTokens;
        try {
          tokens = await oauth.refresh(this.open(linkId, 'refresh', link.refreshTokenSealed));
        } catch (error) {
          if (error instanceof ProviderError && !error.transient) {
            this.logger.log(`GitHub refused to refresh link ${linkId} (${error.message}): it needs reconnecting.`);
            await this.markEnded(linkId, 'refresh_failed');
            return null;
          }
          throw new ProviderError(error instanceof ProviderError ? error.status : 0, "GitHub didn't answer the refresh.", unavailable("GitHub didn't answer. Try again in a minute."));
        }
        await this.links.update(
          { id: linkId },
          {
            accessTokenSealed: this.seal(linkId, 'access', tokens.accessToken),
            // GitHub sends a new refresh token with each refresh; keep the old one if it ever doesn't.
            ...(tokens.refreshToken ? { refreshTokenSealed: this.seal(linkId, 'refresh', tokens.refreshToken), refreshExpiresAt: tokens.refreshExpiresAt } : {}),
            accessExpiresAt: tokens.accessExpiresAt,
            refreshedAt: new Date(),
          },
        );
        return tokens.accessToken;
      } finally {
        await this.redis.client.eval(RELEASE_LOCK, 1, key, owner).catch(() => undefined);
      }
    }
    return null;
  }

  /**
   * The sign-in ended: `needs_reconnect` with why, its tokens dropped, and the person told. Only
   * an active link changes, so the person hears once.
   */
  async markEnded(linkId: string, reason: SignInEnd): Promise<void> {
    const rows = (await this.links.query(
      `UPDATE "github_person_links" SET "status" = 'needs_reconnect', "status_reason" = $2, "access_token_sealed" = NULL, "refresh_token_sealed" = NULL, "updated_at" = now()
       WHERE "id" = $1 AND "status" = 'active' RETURNING "user_id"`,
      [linkId, reason],
    )) as [Array<{ user_id: string }>, number] | Array<{ user_id: string }>;
    const ended = Array.isArray(rows[0]) ? (rows[0] as Array<{ user_id: string }>) : (rows as Array<{ user_id: string }>);
    for (const row of ended) await this.updated(row.user_id, 'needs_reconnect');
  }

  /** `github.account.updated` on the person's own event stream. Never throws. */
  async updated(userId: string, status: 'connected' | 'needs_reconnect' | 'disconnected'): Promise<void> {
    await this.hub.publish('github.account.updated', [{ userId, data: { status } }]);
  }

  private async waitForUnlock(key: string): Promise<void> {
    const until = Date.now() + WAIT_MS;
    while (Date.now() < until) {
      if (!(await this.redis.client.exists(key))) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  private touch(linkId: string): void {
    const now = Date.now();
    if ((this.touched.get(linkId) ?? 0) > now - TOUCH_MS) return;
    if (this.touched.size > 10_000) this.touched.clear();
    this.touched.set(linkId, now);
    void this.links.update({ id: linkId }, { lastUsedAt: new Date(now) }).catch(() => undefined);
  }
}
