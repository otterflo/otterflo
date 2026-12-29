import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { eachAtMost } from '../lib/git-reads.js';
import { GITHUB_PROVIDER, type GithubProvider, mergesOf, ProviderError, type PullState } from '../lib/github-provider.js';
import { pullSince } from '../lib/shared-pull.js';
import { GithubInstallationsService, linkOf } from './github-installations.service.js';

/** After something that may change whether a pull request merges, GitHub is asked at these delays (ms), as long as it is still working it out. */
export const MERGE_READ_DELAYS_MS: readonly number[] = [5_000, 15_000, 45_000, 120_000];

/** After one push to a base branch, GitHub is asked about at most this many of the pull requests into it. */
export const MERGE_READS_PER_PUSH = 20;

/** For about this long after a push GitHub calls a pull request `clean`, because its checks have yet to start (ms). */
const CHECKS_START_MS = 10_000;

/** For one that someone looks at GitHub is asked at most this often while its answer is missing (ms). */
const MISSING_MS = 10 * 60_000;

/** And this often when there is one: a webhook that says otherwise may never have come (ms). */
const OLD_MS = 60 * 60_000;

/** Of those someone looks at, asked about at once. */
const SHOWN_AT_ONCE = 4;

/** A pull request, as its page's events name it. */
export interface PullRef {
  workspaceId: string;
  mountId: string;
  repo: string;
  number: number;
}

/** One that someone looks at in a list, with its conversation's branch and its newest commit there. */
export interface ShownPull extends PullRef {
  branchId: string;
  headSha: string;
}

/**
 * When GitHub is asked after something happened: `soon`; `later`, for a new commit or a check that
 * runs, whose outcome takes a while; or `never`, when too many changed at once to ask about each.
 */
export type AskWhen = 'soon' | 'later' | 'never';

/** What GitHub says of a pull request's merge, and its size. */
export interface MergeAnswer {
  open: boolean;
  /** `mergeable_state`. */
  state: string | null;
  headSha: string;
  baseRef: string;
  /** When it last changed there. */
  updatedAt: string | null;
  additions: number | null;
  deletions: number | null;
  files: number | null;
}

/** The branch of a conversation's open pull request, as its row was when GitHub was asked. */
export interface MergeRow {
  id: string;
  workspace_id: string;
  base_branch: string;
  installation_id: string;
  state: string | null;
  sha: string | null;
  /** `merge_state_at`, to the microsecond. */
  at: string | null;
  /** Something was heard of a moment ago, so GitHub is about to be asked. */
  due: boolean;
}

/**
 * Whether conversations' pull requests merge, as GitHub last said (contracts/github.md, "Ready to
 * merge"). GitHub works it out for one pull request at a time and tells nobody when it changes. So
 * its answer is kept on the branch's row, forgotten the moment anything happens that may change it,
 * and asked for again soon after.
 *
 * `merge_state_at` keeps several API instances in step: whoever hears of something moves it, so
 * nobody keeps an answer asked for before then, and only who heard the last thing asks. What waits
 * to be asked is in memory, and a restart drops it: then it is asked when someone looks (`shown`).
 */
@Injectable()
export class MergeStatesService implements OnModuleDestroy {
  private readonly logger = new Logger(MergeStatesService.name);
  private readonly waiting = new Map<string, NodeJS.Timeout>();
  private stopped = false;
  private tell: (pull: PullRef) => Promise<void> = async () => undefined;
  /** Tests shorten both. */
  delays: readonly number[] = MERGE_READ_DELAYS_MS;
  checksStartMs = CHECKS_START_MS;

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @Inject(GITHUB_PROVIDER) private readonly provider: GithubProvider,
    private readonly installations: GithubInstallationsService,
  ) {}

  /** Who tells the people in the folder that there is an answer: PullEventsService, which depends on this service. */
  tellWith(tell: (pull: PullRef) => Promise<void>): void {
    this.tell = tell;
  }

  onModuleDestroy(): void {
    this.stopped = true;
    for (const timer of this.waiting.values()) clearTimeout(timer);
    this.waiting.clear();
  }

  /**
   * Something happened that may change whether it merges: from now on that isn't known, whoever asks,
   * and GitHub is asked once nothing more happens for a moment. True when it was known until now.
   */
  async changed(pull: PullRef, ask: AskWhen = 'soon'): Promise<boolean> {
    // `updated_at` stays: it says how new the rest of the row is.
    const [rows]: [Array<{ at: string; known: boolean }>, number] = await this.dataSource.query(
      `UPDATE "github_task_branches" b SET "merge_state" = NULL, "merge_state_at" = statement_timestamp()
       FROM (SELECT "id", "merge_state" FROM "github_task_branches" WHERE "mount_id" = $1 AND "pr_number" = $2 FOR UPDATE) was
       WHERE b."id" = was."id" RETURNING b."merge_state_at"::text AS "at", was."merge_state" IS NOT NULL AS "known"`,
      [pull.mountId, pull.number],
    );
    const row = rows[0];
    // A person's own has no row. A new one may get its row a moment after GitHub tells of it.
    if ((row || ask === 'later') && (ask !== 'never' || this.waiting.has(keyOf(pull)))) this.askLater(pull, row?.at ?? null, ask === 'later' ? 1 : 0);
    return row?.known ?? false;
  }

  /** The row to give to `said`: read no later than GitHub is asked. */
  async row(pull: Pick<PullRef, 'mountId' | 'number'>): Promise<MergeRow | null> {
    const rows: MergeRow[] = await this.dataSource.query(
      `SELECT b."id", b."workspace_id", b."base_branch", m."installation_id", b."merge_state" AS "state", b."merge_state_sha" AS "sha", b."merge_state_at"::text AS "at",
              b."merge_state" IS NULL AND COALESCE(b."merge_state_at" > now() - $3::int * interval '1 millisecond', false) AS "due"
       FROM "github_task_branches" b JOIN "repo_mounts" m ON m."id" = b."mount_id"
       WHERE b."mount_id" = $1 AND b."pr_number" = $2 AND b."pr_state" = 'open' LIMIT 1`,
      [pull.mountId, pull.number, this.checksStartMs],
    );
    return rows[0] ?? null;
  }

  /** The pull request's page was read from GitHub: what it said counts as if it had been asked for. */
  async said(pull: PullRef, row: MergeRow | null, answer: MergeAnswer): Promise<void> {
    if (!row || row.due || !answer.open) return;
    if (!this.tooEarly(answer)) {
      if (await this.keep(pull, row, answer)) await this.tell(pull);
    } else if (row.state && (row.state !== answer.state || row.sha !== answer.headSha)) {
      // It isn't what it was, though nothing was heard of yet.
      await this.changed(pull, row.sha === answer.headSha ? 'soon' : 'later');
      await this.tell(pull);
    }
  }

  /**
   * Someone looks at these in a list. GitHub is asked now about those whose answer is missing: it
   * tells of nothing that happened before Otterflo kept its answers, or that a restart forgot. Each
   * is asked about once in ten minutes, and one with an answer once an hour, however many people
   * look and on however many servers: whoever moves `merge_state_at` asks. Never throws.
   */
  async shown(pulls: readonly ShownPull[]): Promise<void> {
    if (!pulls.length || this.stopped) return;
    try {
      const [rows]: [Array<{ id: string; at: string }>, number] = await this.dataSource.query(
        `UPDATE "github_task_branches" b SET "merge_state_at" = statement_timestamp()
         FROM (
           SELECT r."id" FROM "github_task_branches" r JOIN unnest($1::uuid[], $2::text[]) AS s("id", "sha") ON s."id" = r."id"
           WHERE r."pr_state" = 'open' AND (r."merge_state_at" IS NULL
             OR r."merge_state_at" < now() - CASE WHEN r."merge_state" IS NOT NULL AND r."merge_state_sha" = s."sha" THEN $4::int ELSE $3::int END * interval '1 millisecond')
           FOR UPDATE OF r SKIP LOCKED
         ) due
         WHERE b."id" = due."id" RETURNING b."id", b."merge_state_at"::text AS "at"`,
        [pulls.map((pull) => pull.branchId), pulls.map((pull) => pull.headSha), MISSING_MS, OLD_MS],
      );
      const due = new Map(rows.map((row) => [row.id, row.at]));
      // The first ask, before the first delay.
      await eachAtMost(
        pulls.filter((pull) => due.has(pull.branchId)),
        SHOWN_AT_ONCE,
        (pull) => this.askNow(pull, due.get(pull.branchId)!, -1, Date.now()),
      );
    } catch (error) {
      this.logger.warn(`Whether the pull requests on a page merge: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private askLater(pull: PullRef, heardAt: string | null, attempt: number): void {
    const key = keyOf(pull);
    clearTimeout(this.waiting.get(key));
    this.waiting.delete(key);
    const delay = this.delays[attempt];
    if (delay === undefined) return;
    const since = Date.now();
    const timer = setTimeout(() => {
      this.waiting.delete(key);
      void this.askNow(pull, heardAt, attempt, since);
    }, delay);
    timer.unref?.();
    this.waiting.set(key, timer);
  }

  private askNow(pull: PullRef, heardAt: string | null, attempt: number, since: number): Promise<void> {
    return this.ask(pull, heardAt, attempt, since).catch((error: unknown) => this.logger.warn(`Whether ${pull.repo}#${pull.number} merges: ${error instanceof Error ? error.message : String(error)}`));
  }

  private async ask(pull: PullRef, heardAt: string | null, attempt: number, since: number): Promise<void> {
    if (this.stopped) return;
    const merges = mergesOf(this.provider);
    const row = await this.row(pull);
    // Closed meanwhile; or something else was heard of since, and whoever did asks.
    if (!merges || !row || (heardAt && row.at !== heardAt)) return;
    const installation = await this.installations.forWorkspace(row.workspace_id);
    if (!this.installations.connected(installation, row.installation_id)) return;
    let answer: MergeAnswer | null = null;
    try {
      answer = answerOf(await pullSince(merges, linkOf(installation!), pull.repo, pull.number, since, { spare: true }));
    } catch (error) {
      if (!(error instanceof ProviderError) || !error.transient) return;
    }
    if (answer && !answer.open) return;
    const again = !answer || this.tooEarly(answer);
    // Its size is known before whether it merges is.
    if (answer && (await this.keep(pull, row, again ? { ...answer, state: null } : answer))) await this.tell(pull);
    if (again && !this.waiting.has(keyOf(pull))) this.askLater(pull, row.at, attempt + 1);
  }

  /** GitHub is still working it out, or may not know of its newest commit's checks yet. */
  private tooEarly({ state, updatedAt }: MergeAnswer): boolean {
    return !state || state === 'unknown' || (updatedAt !== null && Date.now() - Date.parse(updatedAt) < this.checksStartMs);
  }

  /** Keeps an answer, unless something was heard of since GitHub was asked. True when it says something new. */
  private async keep(pull: PullRef, row: MergeRow, answer: MergeAnswer): Promise<boolean> {
    // Another base than the branch's own: nothing is heard of when that one moves.
    const state = answer.baseRef === row.base_branch ? answer.state : null;
    const [, count]: [unknown[], number] = await this.dataSource.query(
      `UPDATE "github_task_branches"
       SET "merge_state" = $4, "merge_state_sha" = $5, "pr_additions" = $6, "pr_deletions" = $7, "pr_files" = $8,
           "merge_state_at" = CASE WHEN $4::text IS NULL THEN "merge_state_at" ELSE statement_timestamp() END
       WHERE "id" = $1 AND "pr_number" = $2 AND "pr_state" = 'open' AND "merge_state_at" IS NOT DISTINCT FROM $3::timestamptz
         AND ("merge_state", "merge_state_sha", "pr_additions", "pr_deletions", "pr_files") IS DISTINCT FROM ($4::text, $5::text, $6::int, $7::int, $8::int)`,
      [row.id, pull.number, row.at, state, answer.headSha, answer.additions, answer.deletions, answer.files],
    );
    return count > 0;
  }
}

const keyOf = (pull: PullRef) => `${pull.mountId}#${pull.number}`;

const answerOf = (pull: PullState): MergeAnswer => ({
  open: pull.state === 'open',
  state: pull.mergeableState,
  headSha: pull.headSha,
  baseRef: pull.baseRef,
  updatedAt: pull.updatedAt ?? null,
  additions: pull.additions,
  deletions: pull.deletions,
  files: pull.changedFiles,
});

/** For a row's update that gives its branch the pull request `number`: what GitHub said of another one's merge doesn't count for it. */
export const mergeShaOf = (number: number) => () => `CASE WHEN "pr_number" = ${Math.trunc(Number(number))} THEN "merge_state_sha" END`;
