import { Inject, Injectable, Logger, type OnApplicationBootstrap, type BeforeApplicationShutdown, Optional } from '@nestjs/common';
import type { Redis } from 'ioredis';
import type { Actor } from '../../auth/lib/actor.js';
import { AppError, notFound, unavailable } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { ErrorReportsService } from '../../error-reports/services/error-reports.service.js';
import type { RepoMountDto } from '../../github/dto/github.dto.js';
import type { GithubAction, GithubActor } from '../../github/lib/github-actor.js';
import { callsOf, type GithubAnswer, type GithubCalls, type GithubRequest, type GraphqlOperation, personRefusal } from '../../github/lib/github-calls.js';

/** What a person's refusal is worded by: the action, and whether the App could do it for them. */
export interface RefusalContext {
  action: GithubAction;
  appAllowed?: () => Promise<boolean>;
}
import { GITHUB_PROVIDER, type GithubLink, type GithubProvider, ProviderError } from '../../github/lib/github-provider.js';
import { GithubInstallationsService, linkOf } from '../../github/services/github-installations.service.js';
import { RepoMountsService } from '../../github/services/repo-mounts.service.js';
import { RedisService } from '../../redis/services/redis.service.js';
import { troubleWhere, type TroubleWhere } from '../lib/pull-list-trouble.js';
import { OpenPullsService } from './open-pulls.service.js';

/** What every call about one pull request works with. */
export interface PullCtx {
  actor: Actor;
  mount: RepoMountDto;
  link: GithubLink;
  number: number;
}

/** Drops what every instance keeps of a pull request (contracts/pull-request-review.md, "Events and caching"). */
export const PULL_CHANGED_CHANNEL = 'otterflo:github:pull-changed';

/** How long reads as the App are kept per instance. */
const APP_READ_MS = 15_000;

/** The App's reads, for a page's GET: nobody in particular. */
const READER: GithubActor = { kind: 'app', userId: null, name: 'Otterflo', attribution: null, runId: null };

/**
 * GitHub for the pull request page (contracts/pull-request-review.md, "GitHub calls"): stream A's
 * GithubCalls (`callsOf`), as the person or the App, with reads as the App kept per instance for 15
 * seconds and dropped everywhere when a webhook or a write changes the pull request. Until the
 * providers have their calls (stream A), the fake provider's are its route table here
 * (lib/fake-github-api.ts), so the page works in tests and development.
 */
@Injectable()
export class PullGithubService implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(PullGithubService.name);
  private readonly cache = new Map<string, { at: number; value: unknown }>();
  private subscriber: Redis | null = null;

  constructor(
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    private readonly installations: GithubInstallationsService,
    private readonly mounts: RepoMountsService,
    private readonly redis: RedisService,
    private readonly openPulls: OpenPullsService,
    @InjectEnv() private readonly env: Env,
    @Optional() private readonly reports?: ErrorReportsService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.subscriber = this.redis.client.duplicate({ maxRetriesPerRequest: null });
    this.subscriber.on('error', () => undefined);
    this.subscriber.on('message', (_channel: string, message: string) => {
      try {
        const { repo, number, list } = JSON.parse(message) as { repo: string; number: number; list?: boolean };
        this.dropLocal(repo, number, list);
      } catch {
        // Not ours.
      }
    });
    await this.subscriber.subscribe(PULL_CHANGED_CHANNEL).catch((error: unknown) => this.logger.warn(`Pull request changes aren't heard yet: ${String(error)}`));
  }

  beforeApplicationShutdown(): void {
    this.subscriber?.disconnect();
  }

  /** The App's actor for reads. */
  get reader(): GithubActor {
    return READER;
  }

  /** The mount (who can read its folder, else 404) and the workspace's link to GitHub for it. */
  async open(actor: Actor, mountId: string, number: number): Promise<PullCtx> {
    if (!Number.isInteger(number) || number < 1 || number > 2_147_483_647) throw notFound('Pull request not found.');
    const mount = await this.mounts.get(actor, mountId);
    await this.installations.requireConfigured();
    const installation = await this.installations.forWorkspace(mount.workspaceId);
    if (!this.installations.connected(installation, mount.installationId)) {
      throw unavailable(`GitHub isn't connected for ${mount.repo} right now. An owner or admin installs the App again in Plugins.`);
    }
    return { actor, mount, link: linkOf(installation!), number };
  }

  /** The provider's calls as a person or the App (stream A's `callsOf`). */
  calls(): GithubCalls {
    const calls = callsOf(this.provider);
    if (!calls) throw unavailable("This server's GitHub connection can't review pull requests yet.");
    return calls;
  }

  /** A REST call; a person's refusal in Otterflo's words (stream A's `personRefusal`). */
  async call<T>(ctx: PullCtx, actor: GithubActor, request: GithubRequest, context?: RefusalContext): Promise<T> {
    try {
      const answer: GithubAnswer<T> = await this.calls().call<T>(ctx.link, actor, request);
      return answer.body;
    } catch (error) {
      this.reportRefusal(error, ctx, actor);
      throw await this.refusal(error, actor, ctx.mount.repo, context);
    }
  }

  /** A GraphQL operation; its `data`. */
  async graphql<T>(ctx: PullCtx, actor: GithubActor, operation: GraphqlOperation, variables: Record<string, unknown>, context?: RefusalContext): Promise<T> {
    try {
      return await this.calls().graphql<T>(ctx.link, actor, ctx.mount.repo, operation, variables);
    } catch (error) {
      this.reportRefusal(error, ctx, actor);
      throw await this.refusal(error, actor, ctx.mount.repo, context);
    }
  }

  /** A read as the App, kept for 15 seconds on this instance. */
  async cached<T>(ctx: PullCtx, part: string, read: () => Promise<T>): Promise<T> {
    const key = `${ctx.mount.repo.toLowerCase()}#${ctx.number}#${part}`;
    const found = this.cache.get(key);
    if (found && Date.now() - found.at < APP_READ_MS) return found.value as T;
    const value = await read();
    this.cache.set(key, { at: Date.now(), value });
    if (this.cache.size > 2_000) this.cache.delete(this.cache.keys().next().value!);
    return value;
  }

  /**
   * Drops what every instance keeps of a pull request: a write or a webhook changed it. With `list`,
   * its repo's open pull requests too: it opened, closed, or reads differently there.
   */
  async changed(repo: string, number: number, { list = false }: { list?: boolean } = {}): Promise<void> {
    this.dropLocal(repo, number, list);
    await this.redis.client.publish(PULL_CHANGED_CHANNEL, JSON.stringify({ repo, number, list })).catch(() => undefined);
  }

  private dropLocal(repo: string, number: number, list = false): void {
    const prefix = `${repo.toLowerCase()}#${number}#`;
    for (const key of [...this.cache.keys()]) if (key.startsWith(prefix)) this.cache.delete(key);
    if (list) this.openPulls.changed(repo);
  }

  /**
   * GitHub's refusal, for error tracking (contracts/product-api.md, "Error tracking"): not a
   * person's own lack of access, nor a REST `409` or `422`, which the page shows in GitHub's words.
   */
  private reportRefusal(error: unknown, ctx: PullCtx, actor: GithubActor): void {
    if (!this.reports?.enabled || !(error instanceof ProviderError)) return;
    if (actor.kind === 'person' && [401, 403, 404].includes(error.status)) return;
    if ([409, 422].includes(error.status) && !error.reportFacts().operation) return;
    this.reports.report('github.pull_request', error, { userId: ctx.actor.userId, workspaceId: ctx.mount.workspaceId, details: { repo: ctx.mount.repo, number: ctx.number } });
  }

  /**
   * GitHub's refusal as the API's error: a person's through stream A's `personRefusal`, worded by
   * the action and saying whether the App could do it for them (`details.appAllowed`); the App's by
   * status. A `422` or `409` stays the caller's to read.
   */
  async refusal(error: unknown, actor: GithubActor, repo: string, context?: RefusalContext): Promise<unknown> {
    if (error instanceof AppError) return error;
    if (actor.kind === 'person' && error instanceof ProviderError && (error.problem || [401, 403, 404].includes(error.status))) {
      const appAllowed = context?.appAllowed ? await context.appAllowed().catch(() => false) : false;
      try {
        personRefusal(error, actor, repo, { ...(context ? { action: context.action } : {}), appAllowed });
      } catch (refused) {
        return refused;
      }
    }
    if (error instanceof ProviderError) {
      const problem = error.problem ?? (error.transient ? unavailable("GitHub can't be reached right now. Try again shortly.") : null);
      if (!problem) return error;
      // What GitHub said, for a caller with words of its own (`checksProblem`).
      problem.cause ??= error;
      return problem;
    }
    return error;
  }

  /** The installation the pull request's repo is reached through, for a refusal's words. */
  async whereOf(ctx: PullCtx): Promise<TroubleWhere> {
    return troubleWhere(this.env.GITHUB_URL ?? 'https://github.com', ctx.mount.repo, await this.installations.forWorkspace(ctx.mount.workspaceId));
  }
}
