import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { AppError, unavailable } from '../../common/lib/errors.js';
import { InjectEnv } from '../../config/config.module.js';
import type { Env } from '../../config/lib/env.js';
import { GithubAccountsService } from '../../github-accounts/services/github-accounts.service.js';
import type { GithubActor } from '../../github/lib/github-actor.js';
import { callsOf } from '../../github/lib/github-calls.js';
import { GITHUB_PROVIDER, type GithubProvider, ProviderError } from '../../github/lib/github-provider.js';
import { GithubInstallationsService, linkOf } from '../../github/services/github-installations.service.js';
import { RepoMountsService } from '../../github/services/repo-mounts.service.js';
import type { PullListDto } from '../dto/pull-list.dto.js';
import {
  appSlugOf,
  decodeCursor,
  encodeCursor,
  matchesAsk,
  mergeMine,
  MINE_LOOKUPS,
  MINE_SEARCH,
  PULL_PAGE,
  type PullListAsk,
  type PullListState,
  type RawListPull,
  rowOf,
  type RowLabels,
  SEARCH_LIMIT,
  searchText,
  viewQualifier,
} from '../lib/pull-list.js';
import { lookupVariables, REPO_PULL_REQUESTS } from '../lib/pull-list-operation.js';

/** What `RepoPullRequests` answers. */
interface ListAnswer {
  rows?: { issueCount: number; pageInfo: { hasNextPage: boolean; hasPreviousPage: boolean; startCursor: string | null; endCursor: string | null }; nodes: Array<RawListPull | Record<string, never> | null> } | null;
  open: { issueCount: number } | null;
  closed: { issueCount: number } | null;
  review?: { issueCount: number } | null;
  mine?: { issueCount: number } | null;
  agents?: { issueCount: number } | null;
  failing: { issueCount: number } | null;
  repository: Record<string, RawListPull | null | undefined> | null;
}

/** The App's reads: nobody in particular. */
const READER: GithubActor = { kind: 'app', userId: null, name: 'Otterflo', attribution: null, runId: null };

/** How long an answer is kept on this instance, as the pull request page's reads. */
const KEEP_MS = 15_000;

const isPull = (node: unknown): node is RawListPull => !!node && typeof (node as RawListPull).number === 'number';

/**
 * The repo page's pull request list (contracts/github.md, "The repo page"): one GitHub call a page
 * of 25 (`RepoPullRequests`), as the App, for whoever can read the mount's folder. Each view is a
 * search; Yours adds the pull requests Otterflo opened for the viewer, read by number in the same
 * call. Otterflo's branch rows say whom Otterflo opened each row for.
 */
@Injectable()
export class PullListService {
  private readonly logger = new Logger(PullListService.name);
  private readonly kept = new Map<string, { at: number; value: ListAnswer }>();

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly mounts: RepoMountsService,
    private readonly installations: GithubInstallationsService,
    private readonly accounts: GithubAccountsService,
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    @InjectEnv() private readonly env: Env,
  ) {}

  async list(actor: Actor, mountId: string, ask: PullListAsk): Promise<PullListDto> {
    // Who can't read the folder gets 404 before anything reaches GitHub.
    const mount = await this.mounts.get(actor, mountId);
    const cursor = decodeCursor(ask.cursor);
    await this.installations.requireConfigured();
    const installation = await this.installations.forWorkspace(mount.workspaceId);
    if (!this.installations.connected(installation, mount.installationId)) {
      throw unavailable(`GitHub isn't connected for ${mount.repo} right now. An owner or admin installs the App again in Plugins.`);
    }
    const calls = callsOf(this.provider);
    if (!calls) throw unavailable(`The ${this.provider.id} GitHub provider can't list pull requests yet.`);
    const link = linkOf(installation!);

    const account = await this.accounts.linkOf(actor.userId);
    const login = account?.login ?? null;
    const context = { login, appSlug: appSlugOf(this.provider.id, this.env.GITHUB_APP_SLUG) };
    const text = (state: PullListState, qualifier: string) => searchText(mount.repo, { state, author: ask.author, checks: ask.checks, q: ask.q, sort: ask.sort, qualifier });
    const inState = (view: Parameters<typeof viewQualifier>[0]) => {
      const qualifier = viewQualifier(view, context);
      return qualifier === null ? null : text(ask.state, qualifier);
    };
    const mineNumbers = await this.mineNumbers(mount.id, actor.userId, ask.state);
    const mine = ask.view === 'mine';
    const rows = inState(ask.view);
    const page = mine ? { first: MINE_SEARCH } : cursor.b ? { last: PULL_PAGE, before: cursor.b } : { first: PULL_PAGE, ...(cursor.a ? { after: cursor.a } : {}) };
    const review = inState('review');
    const mineSearch = inState('mine');
    const agents = inState('agents');
    const [owner, name] = mount.repo.split('/');
    const variables = {
      owner,
      name,
      rows: rows ?? '',
      withRows: rows !== null,
      first: 'first' in page ? page.first : null,
      after: 'after' in page ? page.after : null,
      last: 'last' in page ? page.last : null,
      before: 'before' in page ? page.before : null,
      // Open and Closed follow the filters, not the view.
      open: text('open', ''),
      closed: text('closed', ''),
      review: review ?? '',
      withReview: review !== null,
      mine: mineSearch ?? '',
      withMine: mineSearch !== null,
      agents: agents ?? '',
      withAgents: agents !== null,
      failing: inState('failing')!,
    };

    let answer: ListAnswer;
    try {
      answer = await this.read(link, mount.repo, { ...variables, ...lookupVariables(mineNumbers) });
    } catch (error) {
      // A pull request Otterflo recorded that GitHub no longer has: Yours goes on with the login's.
      if (!mineNumbers.length || !(error instanceof ProviderError) || ![404, 422].includes(error.status)) throw this.problem(error, mount.repo);
      this.logger.warn(`${mount.repo}: reading Yours' pull requests by number failed (${error.message}); listing without them.`);
      answer = await this.read(link, mount.repo, { ...variables, ...lookupVariables([]) }).catch((again: unknown) => {
        throw this.problem(again, mount.repo);
      });
    }

    const looked = Object.values(answer.repository ?? {})
      .filter(isPull)
      .filter((raw) => !login || raw.author?.login.toLowerCase() !== login.toLowerCase());
    const lookedInList = looked.filter((raw) => matchesAsk(raw, ask));
    const counts = { open: answer.open?.issueCount ?? null, closed: answer.closed?.issueCount ?? null };
    const views = {
      all: counts[ask.state] ?? 0,
      review: review !== null ? (answer.review?.issueCount ?? 0) : null,
      mine: (answer.mine?.issueCount ?? 0) + lookedInList.length,
      agents: agents !== null ? (answer.agents?.issueCount ?? 0) : null,
      failing: answer.failing?.issueCount ?? 0,
    };

    const searched = (answer.rows?.nodes ?? []).filter(isPull);
    let items: RawListPull[];
    let total: number;
    let prev: string | null = null;
    let next: string | null = null;
    if (mine) {
      // Yours pages in Otterflo, over the login's rows and Otterflo's merged.
      const merged = mergeMine(searched, looked, ask);
      items = merged.slice(cursor.o, cursor.o + PULL_PAGE);
      total = Math.max(views.mine, merged.length);
      if (cursor.o > 0) prev = encodeCursor({ o: Math.max(0, cursor.o - PULL_PAGE) });
      if (cursor.o + PULL_PAGE < merged.length) next = encodeCursor({ o: cursor.o + PULL_PAGE });
    } else if (rows === null) {
      items = [];
      total = 0;
    } else {
      items = searched;
      total = Math.min(answer.rows?.issueCount ?? 0, SEARCH_LIMIT);
      const info = answer.rows?.pageInfo;
      if (cursor.o > 0 && info?.startCursor) prev = encodeCursor({ o: cursor.o - PULL_PAGE, b: info.startCursor });
      if (info?.hasNextPage && info.endCursor && cursor.o + PULL_PAGE < total) next = encodeCursor({ o: cursor.o + PULL_PAGE, a: info.endCursor });
    }

    const labels = await this.labels(mount.id, mount.workspaceId, items);
    return {
      items: items.map((raw) => rowOf(raw, labels)),
      total,
      offset: cursor.o,
      pageSize: PULL_PAGE,
      prevCursor: prev,
      nextCursor: next,
      counts,
      views,
      viewer: { login, needsReconnect: !!account && account.status !== 'active' },
    };
  }

  /** One `RepoPullRequests` call as the App, kept 15 seconds on this instance by its variables. */
  private async read(link: { installationId: string; workspaceId: string }, repo: string, variables: Record<string, unknown>): Promise<ListAnswer> {
    const key = `${link.installationId}:${repo.toLowerCase()}:${JSON.stringify(variables)}`;
    const found = this.kept.get(key);
    if (found && Date.now() - found.at < KEEP_MS) return found.value;
    const value = await callsOf(this.provider)!.graphql<ListAnswer>(link, READER, repo, REPO_PULL_REQUESTS, variables);
    this.kept.set(key, { at: Date.now(), value });
    if (this.kept.size > 500) this.kept.delete(this.kept.keys().next().value!);
    return value;
  }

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
  private async labels(mountId: string, workspaceId: string, items: RawListPull[]): Promise<RowLabels> {
    if (!items.length) return { openedFor: () => null, members: new Map() };
    const rows: Array<{ pr_number: number | null; branch: string; person_id: string | null; person_name: string | null }> = await this.dataSource.query(
      `SELECT b."pr_number", b."branch", COALESCE(b."started_by", c."created_by") AS "person_id",
              (SELECT COALESCE(NULLIF(u."name", ''), u."email") FROM "users" u WHERE u."id" = COALESCE(b."started_by", c."created_by")) AS "person_name"
         FROM "github_task_branches" b
         LEFT JOIN "chats" c ON c."id" = b."chat_id" AND c."deleted_at" IS NULL
        WHERE b."mount_id" = $1 AND (b."chat_id" IS NULL OR c."id" IS NOT NULL)
          AND (b."pr_number" = ANY($2::int[]) OR b."branch" = ANY($3::text[]))`,
      [mountId, items.map((raw) => raw.number), items.map((raw) => raw.headRefName)],
    );
    const byNumber = new Map<number, { userId: string; name: string }>();
    const byBranch = new Map<string, { userId: string; name: string }>();
    for (const row of rows) {
      if (!row.person_id) continue;
      const person = { userId: row.person_id, name: row.person_name?.trim() || 'Former member' };
      if (row.pr_number !== null) byNumber.set(Number(row.pr_number), person);
      byBranch.set(row.branch, person);
    }
    const logins = [...new Set(items.flatMap((raw) => (raw.author && !/\[bot\]$/i.test(raw.author.login) ? [raw.author.login] : [])))];
    const linked = logins.length ? await this.accounts.peopleByLogin(workspaceId, logins) : new Map<string, { userId: string; name: string }>();
    const members = new Map([...linked].map(([login, person]) => [login.toLowerCase(), person]));
    return { openedFor: (number, branch) => byNumber.get(number) ?? byBranch.get(branch) ?? null, members };
  }

  /** GitHub's refusal in the Reads' words (contracts/github.md, "Errors"). */
  private problem(error: unknown, repo: string): unknown {
    if (error instanceof AppError) return error;
    if (error instanceof ProviderError) {
      if (error.problem) return error.problem;
      // Otterflo Cloud doesn't pass the operation through yet: the web app lists the open pull requests as before.
      if (error.status === 501) return new AppError('not_built', "Otterflo Cloud doesn't pass the pull request list through yet.", 501);
      if (error.status === 403 || error.status === 429) return unavailable("GitHub's search limit is used up for a minute. Try again.");
      if (error.transient) return unavailable("GitHub can't be reached right now. Try again shortly.");
      if (error.status === 404) return unavailable(`${repo} can't be found on GitHub.`);
      return unavailable(`GitHub couldn't list the pull requests of ${repo} right now.`);
    }
    return error;
  }
}
