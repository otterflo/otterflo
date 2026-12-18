import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { AppError, unavailable } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { ErrorReportsService } from '../../error-reports/services/error-reports.service.js';
import { GithubAccountsService } from '../../github-accounts/services/github-accounts.service.js';
import type { GithubActor } from '../../github/lib/github-actor.js';
import { callsOf, type GithubCalls, type GraphqlError, type GraphqlOperation, graphqlRefusal } from '../../github/lib/github-calls.js';
import { GITHUB_PROVIDER, type GithubLink, type GithubProvider, ProviderError, readsOf } from '../../github/lib/github-provider.js';
import { GithubInstallationsService, linkOf } from '../../github/services/github-installations.service.js';
import { RepoMountsService } from '../../github/services/repo-mounts.service.js';
import { RedisService } from '../../redis/services/redis.service.js';
import type { PullListDto, PullViewCountsDto } from '../dto/pull-list.dto.js';
import {
  appSlugOf,
  decodeCursor,
  encodeCursor,
  isFiltered,
  LIST_STATES,
  listOrder,
  matchesAsk,
  mergeMine,
  MINE_LOOKUPS,
  MINE_SEARCH,
  PULL_PAGE,
  type PullListAsk,
  type PullListState,
  type PullViewsAsk,
  type RawListPull,
  restRowOf,
  rowOf,
  type RowLabels,
  SEARCH_LIMIT,
  searchText,
  sortRows,
  viewQualifier,
} from '../lib/pull-list.js';
import { errorLines, fieldError, lookupVariables, markBlanks, REPO_PULL_REQUEST_COUNTS, REPO_PULL_REQUESTS, rowsMissing } from '../lib/pull-list-operation.js';
import {
  installationSettingsUrl,
  type ListTrouble,
  listTrouble,
  permissionsText,
  reasonOf,
  troubleError,
  troubleHoldMs,
  troubleText,
  troubleUrl,
  type TroubleWhere,
} from '../lib/pull-list-trouble.js';

type PageInfo = { hasNextPage: boolean; hasPreviousPage: boolean; startCursor: string | null; endCursor: string | null };
type Node = RawListPull | Record<string, never> | null;

/** What `RepoPullRequests` answers. */
interface RowsAnswer {
  rows?: { issueCount: number; pageInfo: PageInfo; nodes: Node[] } | null;
  open?: { issueCount: number } | null;
  closed?: { issueCount: number } | null;
  repository:
    | (Record<string, RawListPull | null | undefined> & {
        list?: { totalCount: number; pageInfo: PageInfo; nodes: Node[] } | null;
        openTotal?: { totalCount: number } | null;
        closedTotal?: { totalCount: number } | null;
      })
    | null;
}

/** What `RepoPullRequestCounts` answers. */
interface CountsAnswer {
  review?: { issueCount: number } | null;
  mine?: { issueCount: number } | null;
  agents?: { issueCount: number } | null;
  failing?: { issueCount: number } | null;
  repository: Record<string, RawListPull | null | undefined> | null;
}

/**
 * An answer as kept: GitHub's data (each row marked with the fields GitHub refused on it), whether
 * the rows' checks were refused, and GitHub's errors in a line each (`errorLines`).
 */
interface Read<T> {
  data: T;
  checksOff: boolean;
  errors: string[];
}

type Held = Exclude<ListTrouble, { kind: 'final' }>;

/** What is kept in Redis for a call: its answer, or the refusal that holds it (`held`, with GitHub's words) until it may be asked again. */
type Kept<T> = { read: Read<T> } | { held: Held; detail: string | null };

/** Asked again only after the refusal's time: `held` came from Redis, not GitHub. */
class HeldTrouble extends Error {
  constructor(
    readonly trouble: Held,
    readonly detail: string | null,
  ) {
    super('Held until GitHub may be asked again.');
  }
}

/** GitHub's (or the cloud's) own words for a refusal, for the notice's Details: each GraphQL error on a line, else its message. */
function detailOf(error: unknown): string | null {
  if (error instanceof HeldTrouble) return error.detail;
  if (error instanceof ProviderError) {
    const lines = error.detail.graphqlErrors?.length ? errorLines(error.detail.graphqlErrors) : [error.message];
    return lines.join('\n').slice(0, 1_000) || null;
  }
  return null;
}

/** Who the list is for, and where it reads: what every call needs before reaching GitHub. */
interface ListContext {
  mount: { id: string; workspaceId: string; repo: string };
  link: GithubLink;
  calls: GithubCalls;
  where: TroubleWhere;
  login: string | null;
  needsReconnect: boolean;
  appSlug: string | null;
}

/** The App's reads: nobody in particular. */
const READER: GithubActor = { kind: 'app', userId: null, name: 'Otterflo', attribution: null, runId: null };

/** A page's rows are kept this long by their exact variables: switching tabs and back doesn't ask GitHub again. */
export const ROWS_KEEP_MS = 20_000;
/** The quick views' counts are kept this long per repo, viewer and filters: they search, which GitHub limits most. */
export const VIEWS_KEEP_MS = 60_000;
/** After an answer without the rows' checks, the counts don't search Checks failing for this long. */
const CHECKS_OFF_MS = 10 * 60_000;
/** The open list the page falls back to: GitHub's newest 100, as the tab's count reads them. */
const FALLBACK_MAX = 100;
/** GitHub's errors for a repo are logged once in this long. */
const LOG_EVERY_MS = 10 * 60_000;

const KEY = 'otterflo:pull-list';
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 32);

const isPull = (node: unknown): node is RawListPull => !!node && typeof (node as RawListPull).number === 'number';

/**
 * The repo page's pull request list (contracts/github.md, "The repo page"), as the App, for whoever
 * can read the mount's folder. A page is one GitHub call (`RepoPullRequests`): the list with no
 * filters is the repo's own list in GitHub's order and its totals, no search at all; a view, a
 * filter or words search. The quick views' counts are another call (`RepoPullRequestCounts`), kept a
 * minute, so the rows show when only the counts are refused. Answers are kept in Redis. When GitHub
 * or Otterflo Cloud refuses the list, it says why and falls back to the open pull requests (REST, the
 * list the tab's count comes from); an installation without Checks or Commit statuses gets its rows
 * without their checks.
 */
@Injectable()
export class PullListService {
  private readonly logger = new Logger(PullListService.name);
  /** When each repo's errors were last logged (`<repo> <what>`), on this instance. */
  private readonly logged = new Map<string, number>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly mounts: RepoMountsService,
    private readonly installations: GithubInstallationsService,
    private readonly accounts: GithubAccountsService,
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    @InjectEnv() private readonly env: Env,
    private readonly redis: RedisService,
    @Optional() private readonly reports?: ErrorReportsService,
  ) {}

  async list(actor: Actor, mountId: string, ask: PullListAsk): Promise<PullListDto> {
    const ctx = await this.context(actor, mountId);
    const cursor = decodeCursor(ask.cursor);
    const { mount, login } = ctx;
    const text = (state: PullListState, qualifier: string) => searchText(mount.repo, { state, author: ask.author, checks: ask.checks, q: ask.q, sort: ask.sort, qualifier });
    const order = listOrder(ask);
    const filtered = isFiltered(ask);
    const mine = ask.view === 'mine';
    const mineNumbers = mine ? await this.mineNumbers(mount.id, actor.userId, ask.state) : [];
    // A view without a qualifier (Needs your review or Yours without a login) searches nothing.
    const qualifier = viewQualifier(ask.view, ctx);
    const rows = order || qualifier === null ? null : text(ask.state, qualifier);
    const page = mine ? { first: MINE_SEARCH } : cursor.b ? { last: PULL_PAGE, before: cursor.b } : { first: PULL_PAGE, ...(cursor.a ? { after: cursor.a } : {}) };
    const [owner, name] = mount.repo.split('/');
    const variables = {
      owner,
      name,
      searched: rows !== null,
      rows: rows ?? '',
      listed: order !== null,
      states: order ? LIST_STATES[ask.state] : null,
      orderBy: order,
      first: 'first' in page ? page.first : null,
      after: 'after' in page ? page.after : null,
      last: 'last' in page ? page.last : null,
      before: 'before' in page ? page.before : null,
      // Open and Closed follow the filters, not the view: with none, they are the repo's totals.
      counted: filtered,
      open: filtered ? text('open', '') : '',
      closed: filtered ? text('closed', '') : '',
    };
    const searched = rows !== null || filtered;

    let answer: Read<RowsAnswer>;
    try {
      answer = await this.readWithLookups<RowsAnswer>(ctx, 'rows', REPO_PULL_REQUESTS, variables, mineNumbers, ROWS_KEEP_MS);
    } catch (error) {
      return this.fallback(ctx, error, searched);
    }
    await this.noteChecks(ctx, answer);

    const data = answer.data;
    const looked = Object.entries(data.repository ?? {})
      .filter(([key]) => /^p\d+$/.test(key))
      .map(([, node]) => node)
      .filter(isPull)
      .filter((raw) => !login || raw.author?.login.toLowerCase() !== login.toLowerCase());
    const repo = data.repository;
    const counts = filtered
      ? { open: data.open?.issueCount ?? null, closed: data.closed?.issueCount ?? null }
      : { open: repo?.openTotal?.totalCount ?? null, closed: repo?.closedTotal?.totalCount ?? null };

    let items: RawListPull[];
    let total: number;
    let prev: string | null = null;
    let next: string | null = null;
    if (mine) {
      // Yours pages in Otterflo, over the login's rows and Otterflo's merged.
      const searchedRows = (data.rows?.nodes ?? []).filter(isPull);
      const merged = mergeMine(searchedRows, looked, ask);
      items = merged.slice(cursor.o, cursor.o + PULL_PAGE);
      total = Math.max((data.rows?.issueCount ?? 0) + looked.filter((raw) => matchesAsk(raw, ask)).length, merged.length);
      if (cursor.o > 0) prev = encodeCursor({ o: Math.max(0, cursor.o - PULL_PAGE) });
      if (cursor.o + PULL_PAGE < merged.length) next = encodeCursor({ o: cursor.o + PULL_PAGE });
    } else if (order) {
      // The repo's own list: GitHub's cursors, as far as it goes.
      const list = repo?.list;
      items = (list?.nodes ?? []).filter(isPull);
      total = list?.totalCount ?? 0;
      const info = list?.pageInfo;
      if (cursor.o > 0 && info?.startCursor) prev = encodeCursor({ o: cursor.o - PULL_PAGE, b: info.startCursor });
      if (info?.hasNextPage && info.endCursor) next = encodeCursor({ o: cursor.o + PULL_PAGE, a: info.endCursor });
    } else if (rows === null) {
      items = [];
      total = 0;
    } else {
      items = (data.rows?.nodes ?? []).filter(isPull);
      total = Math.min(data.rows?.issueCount ?? 0, SEARCH_LIMIT);
      const info = data.rows?.pageInfo;
      if (cursor.o > 0 && info?.startCursor) prev = encodeCursor({ o: cursor.o - PULL_PAGE, b: info.startCursor });
      if (info?.hasNextPage && info.endCursor && cursor.o + PULL_PAGE < total) next = encodeCursor({ o: cursor.o + PULL_PAGE, a: info.endCursor });
    }

    const labels = await this.labels(mount.id, mount.workspaceId, items.map((raw) => ({ number: raw.number, branch: raw.headRefName, login: raw.author?.login ?? null })));
    return {
      items: items.map((raw) => rowOf(raw, labels)),
      total,
      offset: cursor.o,
      pageSize: PULL_PAGE,
      prevCursor: prev,
      nextCursor: next,
      counts,
      views: { all: counts[ask.state] ?? total, review: null, mine: null, agents: null, failing: null },
      viewer: { login, needsReconnect: ctx.needsReconnect },
      fallback: null,
      checksUnavailable: answer.checksOff
        ? { message: `Checks aren't shown. ${permissionsText(ctx.where.owner)}`, url: ctx.where.settingsUrl, detail: answer.errors.filter((line) => line.includes('statusCheckRollup')).join('\n') || null }
        : null,
    };
  }

  /**
   * The quick views' counts in the state and filters asked (`RepoPullRequestCounts`): Needs your
   * review (null without a login), Yours (the login's and Otterflo's for the viewer), From agents
   * (null without the App's slug) and Checks failing (null while the installation's checks can't be
   * read). Kept a minute per repo, viewer and filters.
   */
  async views(actor: Actor, mountId: string, ask: PullViewsAsk): Promise<PullViewCountsDto> {
    const ctx = await this.context(actor, mountId);
    const { mount, login } = ctx;
    // Counts don't depend on the sort: one key for all of them.
    const text = (qualifier: string | null) => (qualifier === null ? null : searchText(mount.repo, { state: ask.state, author: ask.author, checks: ask.checks, q: ask.q, sort: 'updated', qualifier }));
    const checksOff = await this.checksOff(ctx);
    const review = text(viewQualifier('review', ctx));
    const mineSearch = text(viewQualifier('mine', ctx));
    const agents = text(viewQualifier('agents', ctx));
    const failing = checksOff ? null : text(viewQualifier('failing', ctx));
    const [owner, name] = mount.repo.split('/');
    const variables = {
      owner,
      name,
      review: review ?? '',
      withReview: review !== null,
      mine: mineSearch ?? '',
      withMine: mineSearch !== null,
      agents: agents ?? '',
      withAgents: agents !== null,
      failing: failing ?? '',
      withFailing: failing !== null,
    };
    const mineNumbers = await this.mineNumbers(mount.id, actor.userId, ask.state);

    let answer: Read<CountsAnswer>;
    try {
      answer = await this.readWithLookups<CountsAnswer>(ctx, `views:${actor.userId}`, REPO_PULL_REQUEST_COUNTS, variables, mineNumbers, VIEWS_KEEP_MS);
    } catch (error) {
      throw this.refusal(ctx, error, true);
    }
    await this.noteChecks(ctx, answer);
    const looked = Object.values(answer.data.repository ?? {})
      .filter(isPull)
      .filter((raw) => !login || raw.author?.login.toLowerCase() !== login.toLowerCase())
      .filter((raw) => matchesAsk(raw, ask));
    // A count GitHub refused (its field null, with an error) is unknown: null, as one that wasn't asked.
    const count = (found: { issueCount: number } | null | undefined) => found?.issueCount ?? null;
    const mineCount = mineSearch !== null ? count(answer.data.mine) : 0;
    return {
      review: review !== null ? count(answer.data.review) : null,
      mine: mineCount === null ? null : mineCount + looked.length,
      agents: agents !== null ? count(answer.data.agents) : null,
      failing: failing !== null && !answer.checksOff ? count(answer.data.failing) : null,
    };
  }

  // --- before GitHub -----------------------------------------------------------------------------

  /** The mount, its link and the viewer's login: who can't read the folder gets 404 before anything reaches GitHub. */
  private async context(actor: Actor, mountId: string): Promise<ListContext> {
    const mount = await this.mounts.get(actor, mountId);
    await this.installations.requireConfigured();
    const installation = await this.installations.forWorkspace(mount.workspaceId);
    if (!this.installations.connected(installation, mount.installationId)) {
      throw unavailable(`GitHub isn't connected for ${mount.repo} right now. An owner or admin installs the App again in Plugins.`);
    }
    const calls = callsOf(this.provider);
    if (!calls) throw unavailable(`The ${this.provider.id} GitHub provider can't list pull requests yet.`);
    const account = await this.accounts.linkOf(actor.userId);
    const owner = installation!.accountLogin || mount.repo.split('/')[0]!;
    return {
      mount,
      link: linkOf(installation!),
      calls,
      where: {
        repo: mount.repo,
        owner,
        settingsUrl: installation!.accountLogin ? installationSettingsUrl(this.env.GITHUB_URL ?? 'https://github.com', installation!) : null,
      },
      login: account?.login ?? null,
      needsReconnect: !!account && account.status !== 'active',
      appSlug: appSlugOf(this.provider.id, this.env.GITHUB_APP_SLUG),
    };
  }

  // --- GitHub, kept --------------------------------------------------------------------------------

  /**
   * One call with Yours' pull requests read by number; when GitHub no longer has one of them (a
   * number Otterflo recorded), the call again without them.
   */
  private async readWithLookups<T>(ctx: ListContext, kind: string, operation: GraphqlOperation, variables: Record<string, unknown>, numbers: number[], keepMs: number): Promise<Read<T>> {
    try {
      return await this.read<T>(ctx, kind, operation, { ...variables, ...lookupVariables(numbers) }, keepMs);
    } catch (error) {
      const gone = error instanceof ProviderError && (error.status === 404 || (error.status === 422 && listTrouble(error).kind === 'failed'));
      if (!numbers.length || !gone) throw error;
      this.logger.warn(`${ctx.mount.repo}: reading Yours' pull requests by number failed (${error.message}); going on without them.`);
      return this.read<T>(ctx, kind, operation, { ...variables, ...lookupVariables([]) }, keepMs);
    }
  }

  /**
   * One call as the App, kept in Redis by its exact variables for `keepMs`; a refusal is kept until
   * GitHub may be asked again (a rate limit's time, else a minute), so a page opened again meanwhile
   * doesn't ask. GitHub's errors at fields don't fail it (`fieldError`): the rest of the answer is
   * kept, each row marked with the fields refused on it, unless the rows themselves are missing.
   */
  private async read<T>(ctx: ListContext, kind: string, operation: GraphqlOperation, variables: Record<string, unknown>, keepMs: number): Promise<Read<T>> {
    const key = `${KEY}:${kind}:${ctx.link.installationId}:${ctx.mount.repo.toLowerCase()}:${hash(variables)}`;
    const kept = await this.kept<Kept<T>>(key);
    if (kept && 'read' in kept) return kept.read;
    if (kept && 'held' in kept) throw new HeldTrouble(kept.held, kept.detail);
    try {
      const answer = await ctx.calls.graphqlPartial<T>(ctx.link, READER, ctx.mount.repo, operation, variables, fieldError);
      if (answer.errors.length) this.logErrors(ctx.mount.repo, operation.name, answer.errors, 'had errors at fields; the rest of it is used');
      const missing = operation === REPO_PULL_REQUESTS ? rowsMissing(answer.data, variables) : null;
      if (missing) {
        // The error nearest the missing part names the refusal.
        const near = answer.errors.filter((error) => error.path?.join('.').startsWith(missing)).sort((a, b) => (a.path?.length ?? 0) - (b.path?.length ?? 0));
        const at = near[0] ?? answer.errors[0] ?? { type: 'NOT_FOUND', message: `GitHub answered no ${missing}.` };
        throw graphqlRefusal(operation.name, at, answer.errors);
      }
      const { checksOff } = markBlanks(answer.data, answer.errors);
      const read: Read<T> = { data: answer.data, checksOff, errors: errorLines(answer.errors) };
      await this.keep(key, { read } satisfies Kept<T>, keepMs);
      return read;
    } catch (error) {
      if (error instanceof ProviderError && error.detail.graphqlErrors?.length) this.logErrors(ctx.mount.repo, operation.name, error.detail.graphqlErrors, 'was refused');
      // Held: a limit, a permission or a refusal that asking again within the minute won't change.
      const trouble = listTrouble(error);
      if (trouble.kind === 'rate_limited' || trouble.kind === 'permissions' || trouble.kind === 'forbidden') {
        await this.keep(key, { held: trouble, detail: detailOf(error) } satisfies Kept<T>, troubleHoldMs(trouble));
      }
      throw error;
    }
  }

  /** GitHub's errors for a repo, once per repo in LOG_EVERY_MS: their types, paths and GitHub's words, never a token or a variable's value. */
  private logErrors(repo: string, operation: string, errors: readonly GraphqlError[], what: string): void {
    if (!this.logOnce(repo)) return;
    this.logger.warn(`${repo}: GitHub's ${operation} answer ${what} (${errors.length} error${errors.length === 1 ? '' : 's'}): ${errorLines(errors).join('; ')}`);
  }

  /** Whether a repo's trouble may be logged now: once in LOG_EVERY_MS on this instance. */
  private logOnce(repo: string): boolean {
    const now = Date.now();
    const key = repo.toLowerCase();
    if ((this.logged.get(key) ?? 0) > now - LOG_EVERY_MS) return false;
    if (this.logged.size > 1000) this.logged.clear();
    this.logged.set(key, now);
    return true;
  }

  /** Whether the installation's checks couldn't be read lately: the counts then leave Checks failing out. */
  private async checksOff(ctx: ListContext): Promise<boolean> {
    return (await this.kept<boolean>(this.checksKey(ctx))) === true;
  }

  /** An answer without the rows' checks marks the repo; one that read a row's checks (its rollup, null or not) clears it. */
  private async noteChecks(ctx: ListContext, answer: Read<unknown>): Promise<void> {
    if (answer.checksOff) await this.keep(this.checksKey(ctx), true, CHECKS_OFF_MS);
    else if (JSON.stringify(answer.data).includes('"statusCheckRollup":')) await this.forget(this.checksKey(ctx));
  }

  private checksKey(ctx: ListContext): string {
    return `${KEY}:checks-off:${ctx.link.installationId}:${ctx.mount.repo.toLowerCase()}`;
  }

  /** Redis's value, or null (and on with GitHub) when Redis can't be read. */
  private async kept<T>(key: string): Promise<T | null> {
    try {
      const text = await this.redis.client.get(key);
      return text ? (JSON.parse(text) as T) : null;
    } catch {
      return null;
    }
  }

  private async keep(key: string, value: unknown, ms: number): Promise<void> {
    try {
      await this.redis.client.set(key, JSON.stringify(value), 'PX', Math.max(1, Math.round(ms)));
    } catch {
      // Not kept: the next page asks GitHub again.
    }
  }

  private async forget(key: string): Promise<void> {
    try {
      await this.redis.client.del(key);
    } catch {
      // Kept until it expires.
    }
  }

  // --- when the list can't be read ---------------------------------------------------------------

  /**
   * GitHub or Otterflo Cloud refused the list: the open pull requests as REST lists them (the list
   * the tab's count comes from), with the reason, where to fix it and when to try again. Filters,
   * views and paging are off meanwhile. When that list can't be read either, the reason alone.
   */
  private async fallback(ctx: ListContext, error: unknown, searched: boolean): Promise<PullListDto> {
    const trouble = error instanceof HeldTrouble ? error.trouble : listTrouble(error);
    if (trouble.kind === 'final') {
      this.report(ctx, error);
      throw this.problem(error, ctx.mount.repo);
    }
    const detail = detailOf(error);
    if (!(error instanceof HeldTrouble) && this.logOnce(`${ctx.mount.repo} fallback`)) {
      this.logger.warn(`${ctx.mount.repo}: the pull request list fell back to the open list (${trouble.kind}): ${detail ?? 'no words from GitHub'}`);
      this.report(ctx, error);
    }
    const reads = readsOf(this.provider);
    if (!reads) throw troubleError(trouble, ctx.where, searched, detail);
    let pulls;
    try {
      pulls = await reads.listPulls(ctx.link, ctx.mount.repo, 'open', FALLBACK_MAX);
    } catch {
      throw troubleError(trouble, ctx.where, searched, detail);
    }
    const sorted = sortRows(
      pulls.map((pull) => ({ ...pull, totalCommentsCount: null })),
      'updated',
    );
    const labels = await this.labels(ctx.mount.id, ctx.mount.workspaceId, sorted.map((pull) => ({ number: pull.number, branch: pull.headRef, login: pull.author })));
    const items = sorted.map((pull) => restRowOf(pull, labels));
    const retryAt = trouble.kind === 'rate_limited' && trouble.retryAt ? new Date(trouble.retryAt).toISOString() : null;
    return {
      items,
      total: items.length,
      offset: 0,
      pageSize: FALLBACK_MAX,
      prevCursor: null,
      nextCursor: null,
      counts: { open: items.length < FALLBACK_MAX ? items.length : null, closed: null },
      views: { all: items.length, review: null, mine: null, agents: null, failing: null },
      viewer: { login: ctx.login, needsReconnect: ctx.needsReconnect },
      fallback: { reason: reasonOf(trouble), message: troubleText(trouble, ctx.where, searched), url: troubleUrl(trouble, ctx.where), retryAt, detail },
      checksUnavailable: null,
    };
  }

  /** A refusal of the counts: in the list's words, with nothing to fall back to. */
  private refusal(ctx: ListContext, error: unknown, searched: boolean): unknown {
    const trouble = error instanceof HeldTrouble ? error.trouble : listTrouble(error);
    if (trouble.kind === 'final') this.report(ctx, error);
    return trouble.kind === 'final' ? this.problem(error, ctx.mount.repo) : troubleError(trouble, ctx.where, searched, detailOf(error));
  }

  /**
   * GitHub's (or the cloud's) refusal, for error tracking (contracts/product-api.md, "Error
   * tracking"): its own words, status, GraphQL errors and operation, the repo and the workspace.
   */
  private report(ctx: ListContext, error: unknown): void {
    if (error instanceof ProviderError) this.reports?.report('github.pull_list', error, { workspaceId: ctx.mount.workspaceId, details: { repo: ctx.mount.repo } });
  }

  /** GitHub's other refusals in the Reads' words (contracts/github.md, "Errors"). */
  private problem(error: unknown, repo: string): unknown {
    if (error instanceof AppError) return error;
    if (error instanceof ProviderError) {
      if (error.problem) return error.problem;
      // Otterflo Cloud doesn't pass the operation through yet: the web app lists the open pull requests as before.
      if (error.status === 501) return new AppError('not_built', "Otterflo Cloud doesn't pass the pull request list through yet.", 501);
      if (error.transient) return unavailable("GitHub can't be reached right now. Try again shortly.");
      if (error.status === 404) return unavailable(`${repo} can't be found on GitHub.`);
      return unavailable(`GitHub couldn't list the pull requests of ${repo} right now.`);
    }
    return error;
  }

  // --- what Otterflo knows -------------------------------------------------------------------------

  /**
   * The pull requests Otterflo opened for the viewer on this mount, in the state asked, newest
   * first: their conversations' branch rows (a run's starter, or a chat's owner).
   */
  private async mineNumbers(mountId: string, userId: string, state: PullListState): Promise<number[]> {
    const rows: Array<{ pr_number: number }> = await this.dataSource.query(
      `SELECT b."pr_number"
         FROM "github_task_branches" b
         LEFT JOIN "chats" c ON c."id" = b."chat_id" AND c."deleted_at" IS NULL
        WHERE b."mount_id" = $1 AND b."pr_number" IS NOT NULL
          AND (b."chat_id" IS NULL OR c."id" IS NOT NULL)
          AND COALESCE(b."started_by", c."created_by") = $2
          AND (CASE WHEN $3 = 'open' THEN b."pr_state" IS NULL OR b."pr_state" = 'open' ELSE b."pr_state" IN ('closed', 'merged') END)
        ORDER BY b."updated_at" DESC
        LIMIT ${MINE_LOOKUPS}`,
      [mountId, userId, state],
    );
    return [...new Set(rows.map((row) => Number(row.pr_number)))];
  }

  /** Whom Otterflo opened each row for (by number, else by head branch), and the members behind the logins. */
  private async labels(mountId: string, workspaceId: string, items: Array<{ number: number; branch: string; login: string | null }>): Promise<RowLabels> {
    if (!items.length) return { openedFor: () => null, members: new Map() };
    const rows: Array<{ pr_number: number | null; branch: string; person_id: string | null; person_name: string | null }> = await this.dataSource.query(
      `SELECT b."pr_number", b."branch", COALESCE(b."started_by", c."created_by") AS "person_id",
              (SELECT COALESCE(NULLIF(u."name", ''), u."email") FROM "users" u WHERE u."id" = COALESCE(b."started_by", c."created_by")) AS "person_name"
         FROM "github_task_branches" b
         LEFT JOIN "chats" c ON c."id" = b."chat_id" AND c."deleted_at" IS NULL
        WHERE b."mount_id" = $1 AND (b."chat_id" IS NULL OR c."id" IS NOT NULL)
          AND (b."pr_number" = ANY($2::int[]) OR b."branch" = ANY($3::text[]))`,
      [mountId, items.map((item) => item.number), items.map((item) => item.branch)],
    );
    const byNumber = new Map<number, { userId: string; name: string }>();
    const byBranch = new Map<string, { userId: string; name: string }>();
    for (const row of rows) {
      if (!row.person_id) continue;
      const person = { userId: row.person_id, name: row.person_name?.trim() || 'Former member' };
      if (row.pr_number !== null) byNumber.set(Number(row.pr_number), person);
      byBranch.set(row.branch, person);
    }
    const logins = [...new Set(items.flatMap((item) => (item.login && !/\[bot\]$/i.test(item.login) ? [item.login] : [])))];
    const linked = logins.length ? await this.accounts.peopleByLogin(workspaceId, logins) : new Map<string, { userId: string; name: string }>();
    const members = new Map([...linked].map(([login, person]) => [login.toLowerCase(), person]));
    return { openedFor: (number, branch) => byNumber.get(number) ?? byBranch.get(branch) ?? null, members };
  }
}
