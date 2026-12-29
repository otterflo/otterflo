import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { type BranchWork, readBranchCommits, readBranchWork, repoName } from '../../chats/lib/branch-work.js';
import { readableChats } from '../../chats/lib/readable-chats.js';
import { invalid, notFound } from '../../common/lib/errors.js';
import { type BranchChat, branchOwner, changeTitle } from '../../files-home/lib/repo-changes.js';
import { GithubAccountsService } from '../../github-accounts/services/github-accounts.service.js';
import { BRANCH_PREFIX } from '../../github/lib/branch-names.js';
import type { PullRequestState } from '../../github/lib/github-types.js';
import type { MountEntry } from '../../github/lib/mount-entries.js';
import { MergeStatesService } from '../../github/services/merge-states.service.js';
import { RepoMountsService } from '../../github/services/repo-mounts.service.js';
import type { RunAgent } from '../../runs/lib/run-types.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { CodeChangeDto, CodeChangesDto } from '../dto/code-changes.dto.js';
import {
  type Change,
  type ChangeRow,
  type CodeChangeState,
  decodePlace,
  encodePlace,
  OPEN_PULLS,
  openChanges,
  type OpenPulls,
  pageAfter,
  type Place,
  readyToMerge,
  sizeAt,
} from '../lib/code-changes.js';
import { isBotLogin } from '../lib/pull-people.js';
import { OpenPullsService } from './open-pulls.service.js';

/** What the list was asked for (`GET /v1/workspaces/:id/code-changes`). */
export interface CodeChangesAsk {
  state: CodeChangeState;
  mountId: string | null;
  limit: number;
  cursor: string | null;
}

/** Who reads, and the share roots they can open now. */
interface Reader {
  workspaceId: string;
  userId: string;
  rootIds: string[];
}

/** A change in the list, with what the reader may know of the work on it. */
interface Listed extends Change {
  id: string;
  at: Date;
  /** Where the page after it starts. */
  place: Place;
  /** Null for a person's own pull request, and once the conversation was deleted. */
  work: BranchWork | null;
}

interface BranchRow {
  id: string;
  mount_id: string;
  chat_id: string | null;
  task_id: string | null;
  branch: string;
  started_by: string | null;
  updated_at: Date;
  merged_at: Date | null;
  merged_place: string | null;
  worked_since: boolean;
  pr_number: number | null;
  pr_url: string | null;
  pr_title: string | null;
  pr_state: PullRequestState | null;
  pr_draft: boolean;
  head_sha: string | null;
  merge_state: string | null;
  merge_state_sha: string | null;
  pr_additions: number | null;
  pr_deletions: number | null;
  pr_files: number | null;
}

/**
 * A branch got work since its pull request was merged. A turn that ended later with nothing GitHub
 * hadn't before is the merged work itself: someone merged it while its run went on. So is a push of
 * the commit GitHub was last asked about: a Mac may tell of one only at its run's end.
 */
const WORKED_SINCE = `(b."merged_at" IS NOT NULL AND ((b."pushed_at" > b."merged_at" AND b."pushed_sha" IS DISTINCT FROM b."merge_state_sha") OR EXISTS (
  SELECT 1 FROM "git_turn_changes" g WHERE g."branch_id" = b."id" AND g."created_at" > b."merged_at" AND g."end_sha" IS DISTINCT FROM b."pushed_sha")) IS TRUE)`;

/** `merged_place`: to the microsecond, so no page loses or repeats one. */
const COLUMNS = `b."id", b."mount_id", b."chat_id", b."task_id", b."branch", b."started_by", b."updated_at", b."merged_at",
  to_char(b."merged_at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS "merged_place", ${WORKED_SINCE} AS "worked_since",
  b."pr_number", b."pr_url", b."pr_title", b."pr_state", b."pr_draft", b."head_sha",
  b."merge_state", b."merge_state_sha", b."pr_additions", b."pr_deletions", b."pr_files"`;

/** The merged changes of these repos (idx_github_task_branches_workspace_id_merged_at): the count and the list are of the same rows. */
const MERGED = `WHERE b."workspace_id" = $1 AND b."pr_state" = 'merged' AND b."merged_at" IS NOT NULL AND b."mount_id" = ANY($2::uuid[])`;

/** A run's person who is gone from the server. */
const FORMER_MEMBER = 'Former member';

/**
 * The changes across a workspace's repos (contracts/github.md, "Changes across repos"): what is open
 * and what was merged in the repos of the folders the reader can open. A pull request is everyone's
 * who reads its repo, as on GitHub; a branch without one is only for whoever can open its chat or
 * task. Someone else's chat gives neither its title, its branch's name nor what it hasn't pushed.
 */
@Injectable()
export class CodeChangesService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly shareRoots: ShareRootsService,
    private readonly mounts: RepoMountsService,
    private readonly openPulls: OpenPullsService,
    private readonly mergeStates: MergeStatesService,
    private readonly accounts: GithubAccountsService,
  ) {}

  async list(actor: Actor, workspaceId: string, ask: CodeChangesAsk): Promise<CodeChangesDto> {
    await this.access.membership(actor, workspaceId);
    const place = ask.cursor ? decodePlace(ask.state, ask.cursor) : null;
    if (ask.cursor && !place) throw invalid('That cursor is not one this list gave.');
    const reader: Reader = { workspaceId, userId: actor.userId, rootIds: await this.shareRoots.rootsOf(workspaceId, actor.userId) };
    const mounts = (await this.mounts.forWorkspace(workspaceId)).filter((mount) => reader.rootIds.includes(mount.rootId) && (!ask.mountId || mount.id === ask.mountId));
    if (ask.mountId && !mounts.length) throw notFound('Repo not found.');

    const lists = await this.openPulls.of(workspaceId, mounts);
    const [open, merged] = await Promise.all([this.open(reader, mounts, lists), this.countMerged(workspaceId, mounts)]);
    const { page, more } = ask.state === 'open' ? pageAfter(open, place, ask.limit) : await this.mergedAfter(reader, mounts, place, ask.limit);
    const unread = mounts.flatMap((mount) => {
      const reason = lists.get(mount.id)!.unread;
      return reason ? [{ mountId: mount.id, reason }] : [];
    });
    const items = await this.items(reader, mounts, ask.state, page);
    if (ask.state === 'open') this.askAfter(workspaceId, mounts, page);
    return {
      items,
      counts: {
        open: open.length,
        openCapped: [...lists.values()].some((list) => (list.pulls?.length ?? 0) >= OPEN_PULLS),
        merged,
        byMount: Object.fromEntries(mounts.map((mount) => [mount.id, lists.get(mount.id)!.unread ? null : open.filter((change) => change.mountId === mount.id).length])),
      },
      nextCursor: more ? encodePlace(ask.state, page[page.length - 1]!.place) : null,
      unread,
    };
  }

  /**
   * Once this answer is on its way, GitHub is asked whether the pull requests on it merge, where
   * that isn't known: nobody waits for it, and the people in the folder hear when it comes. A draft
   * doesn't merge, and one whose newest commit isn't sure was heard of a moment ago.
   */
  private askAfter(workspaceId: string, mounts: readonly MountEntry[], page: readonly Listed[]): void {
    const repoOf = new Map(mounts.map((mount) => [mount.id, mount.repo]));
    const shown = page.flatMap(({ mountId, row, pull }) =>
      row && pull?.headSha && row.number === pull.number && !pull.draft ? [{ workspaceId, mountId, repo: repoOf.get(mountId)!, number: pull.number, branchId: row.id, headSha: pull.headSha }] : [],
    );
    setImmediate(() => void this.mergeStates.shown(shown));
  }

  // --- which changes ---------------------------------------------------------------------------

  /** Everything open, in no order. */
  private async open(reader: Reader, mounts: readonly MountEntry[], lists: ReadonlyMap<string, OpenPulls>): Promise<Listed[]> {
    const listed = [...new Set([...lists.values()].flatMap((list) => list.pulls?.map((pull) => pull.number) ?? []))];
    const rows = await this.rows(
      // A merged one while GitHub's list, from a moment before, may still have it, and with work done since.
      `WHERE b."workspace_id" = $1 AND b."mount_id" = ANY($2::uuid[]) AND (b."pr_state" IS DISTINCT FROM 'merged' OR b."pr_number" = ANY($3::int[]) OR ${WORKED_SINCE})`,
      [reader.workspaceId, mounts.map((mount) => mount.id), listed],
    );
    const changes = mounts.flatMap((mount) => openChanges(mount, lists.get(mount.id)!, rows.filter((row) => row.mountId === mount.id)));
    const works = await this.works(reader, changes.flatMap((change) => change.row ?? []));
    return changes.flatMap((change) => {
      const work = (change.row && works.get(change.row.id)) ?? null;
      // Without a pull request it is only for whoever can open its conversation, once there is work on it.
      if (!change.pull && !(work?.readable && work.newest && !(change.row!.mergedAt && work.newest.at <= change.row!.mergedAt))) return [];
      const id = change.pull ? `${change.mountId}:${change.pull.number}` : change.row!.id;
      const at = lastTouched(change, work);
      return [{ ...change, id, at, place: { at: at.toISOString(), id }, work }];
    });
  }

  /** The merged changes after `place`, newest first. */
  private async mergedAfter(reader: Reader, mounts: readonly MountEntry[], place: Place | null, limit: number): Promise<{ page: Listed[]; more: boolean }> {
    const after = place ? `AND b."merged_at" <= $4::timestamptz AND (b."merged_at" < $4::timestamptz OR b."id" > $5::uuid)` : '';
    const rows = await this.rows(`${MERGED} ${after} ORDER BY b."merged_at" DESC, b."id" LIMIT $3`, [
      reader.workspaceId,
      mounts.map((mount) => mount.id),
      limit + 1,
      ...(place ? [place.at, place.id] : []),
    ]);
    const works = await this.works(reader, rows.slice(0, limit));
    const page = rows.slice(0, limit).map((row): Listed => {
      const pull = { number: row.number!, url: row.url ?? '', title: row.title ?? '', draft: false, headSha: row.headSha, headRef: row.branch, author: null, updatedAt: null };
      return { mountId: row.mountId, row, pull, size: sizeAt(row, row.headSha), id: `${row.mountId}:${row.number}`, at: row.mergedAt!, place: { at: row.mergedPlace!, id: row.id }, work: works.get(row.id) ?? null };
    });
    return { page, more: rows.length > limit };
  }

  private async countMerged(workspaceId: string, mounts: readonly MountEntry[]): Promise<number> {
    const [row] = (await this.dataSource.query(`SELECT count(*)::int AS "count" FROM "github_task_branches" b ${MERGED}`, [workspaceId, mounts.map((mount) => mount.id)])) as Array<{ count: number }>;
    return row!.count;
  }

  private async rows(where: string, params: unknown[]): Promise<Array<ChangeRow & { mergedPlace: string | null }>> {
    const rows: BranchRow[] = await this.dataSource.query(`SELECT ${COLUMNS} FROM "github_task_branches" b ${where}`, params);
    return rows.map((row) => ({
      id: row.id,
      mountId: row.mount_id,
      chatId: row.chat_id,
      taskId: row.task_id,
      branch: row.branch,
      startedBy: row.started_by,
      updatedAt: row.updated_at,
      mergedAt: row.merged_at,
      mergedPlace: row.merged_place,
      workedSince: row.worked_since,
      number: row.pr_number,
      url: row.pr_url,
      title: row.pr_title,
      state: row.pr_state,
      draft: row.pr_draft,
      headSha: row.head_sha,
      mergeState: row.merge_state,
      mergeStateSha: row.merge_state_sha,
      additions: row.pr_additions,
      deletions: row.pr_deletions,
      files: row.pr_files,
    }));
  }

  /** The work on these branches as the reader may see it, by branch. */
  private async works(reader: Reader, rows: readonly ChangeRow[]): Promise<Map<string, BranchWork>> {
    const query = this.query;
    const readable = await readableChats(query, reader.workspaceId, reader.userId, rows.flatMap((row) => row.chatId ?? []));
    // A chat they can't open has nothing for them but its pull request.
    const branchIds = rows.filter((row) => row.number !== null || !row.chatId || readable.has(row.chatId)).map((row) => row.id);
    const works = await readBranchWork(query, { workspaceId: reader.workspaceId, rootIds: reader.rootIds, readableChatIds: [...readable], of: { branchIds } });
    return new Map(works.map((work) => [work.id, work]));
  }

  // --- what each says ----------------------------------------------------------------------------

  private async items(reader: Reader, mounts: readonly MountEntry[], state: CodeChangeState, page: readonly Listed[]): Promise<CodeChangeDto[]> {
    const works = page.flatMap((change) => change.work ?? []);
    const untitled = page.flatMap((change) => (change.work && !change.pull?.title.trim() ? [change.work] : []));
    const logins = page.flatMap((change) => (!change.row && change.pull?.author && !isBotLogin(change.pull.author) ? [change.pull.author] : []));
    const [runs, starters, chats, commits, members] = await Promise.all([
      this.runs(works.flatMap((work) => work.newest?.runId ?? [])),
      this.names(page.flatMap((change) => change.row?.startedBy ?? [])),
      this.chats(works.flatMap((work) => work.chatId ?? [])),
      readBranchCommits(this.query, untitled),
      this.accounts.peopleByLogin(reader.workspaceId, logins),
    ]);
    const mountOf = new Map(mounts.map((mount) => [mount.id, mount]));
    const madeBy = (change: Listed): CodeChangeDto['by'] => {
      const run = change.work?.newest && runs.get(change.work.newest.runId);
      if (run) return { agent: { id: run.agent.id, name: run.agent.name }, person: { userId: run.started_by, name: run.person_name ?? FORMER_MEMBER } };
      const starter = change.row?.startedBy;
      if (starter) return { agent: null, person: { userId: starter, name: starters.get(starter) ?? FORMER_MEMBER } };
      const login = change.pull?.author;
      return { agent: null, person: login ? (members.get(login) ?? { userId: null, name: login }) : null };
    };
    return page.map((change) => {
      const { row, pull, work } = change;
      const mount = mountOf.get(change.mountId)!;
      const name = repoName(mount.repo);
      const branch = row?.branch ?? pull!.headRef;
      const owner = work ? branchOwner(work, work.chatId ? chats.get(work.chatId) : undefined, reader.userId) : ({ kind: 'theirs', chatTitle: null } as const);
      // A person's own branch goes by its name. One of Otterflo's that no conversation has any more may still hold its title.
      const named = row ? owner.kind !== 'theirs' : !branch.startsWith(BRANCH_PREFIX);
      // The branch's own lines are for its people: to others they would go away with work that isn't on
      // GitHub, and so tell of it. What was merged is less than the branch once there is more on it.
      const own = work?.readable && !(state === 'merged' && row!.workedSince) ? work.counts : null;
      return {
        id: change.id,
        mountId: mount.id,
        repo: mount.repo,
        name,
        teamId: mount.teamId,
        nodeId: mount.nodeId ?? null,
        number: pull?.number ?? null,
        url: pull?.url || null,
        title: changeTitle({ pullTitle: pull?.title ?? null, subjects: (work && commits.get(work.id)?.subjects) ?? [], branch, repoName: name, owner }),
        state,
        draft: state === 'open' && !!pull?.draft,
        branch: named ? branch : null,
        ready: state === 'open' ? readyToMerge(change) : null,
        by: madeBy(change),
        chatId: work?.readable ? work.chatId : null,
        taskId: work?.readable ? work.taskId : null,
        changes: own ?? change.size,
        at: change.at.toISOString(),
      };
    });
  }

  private readonly query = (sql: string, params: unknown[]): Promise<unknown> => this.dataSource.query(sql, params);

  /** The runs that did the newest work, with their people. */
  private async runs(ids: readonly string[]): Promise<Map<string, { agent: RunAgent; started_by: string; person_name: string | null }>> {
    if (!ids.length) return new Map();
    const rows: Array<{ id: string; agent: RunAgent; started_by: string; person_name: string | null }> = await this.dataSource.query(
      `SELECT r."id", r."agent", r."started_by", COALESCE(NULLIF(u."name", ''), u."email") AS "person_name"
       FROM "runs" r LEFT JOIN "users" u ON u."id" = r."started_by" WHERE r."id" = ANY($1::uuid[])`,
      [[...new Set(ids)]],
    );
    return new Map(rows.map((row) => [row.id, row]));
  }

  private async names(userIds: readonly string[]): Promise<Map<string, string>> {
    if (!userIds.length) return new Map();
    const rows: Array<{ id: string; name: string }> = await this.dataSource.query(`SELECT "id", COALESCE(NULLIF("name", ''), "email") AS "name" FROM "users" WHERE "id" = ANY($1::uuid[])`, [[...new Set(userIds)]]);
    return new Map(rows.map((row) => [row.id, row.name]));
  }

  private async chats(ids: readonly string[]): Promise<Map<string, BranchChat>> {
    if (!ids.length) return new Map();
    const rows: Array<{ id: string; title: string | null; created_by: string }> = await this.dataSource.query(`SELECT "id", "title", "created_by" FROM "chats" WHERE "id" = ANY($1::uuid[])`, [[...new Set(ids)]]);
    return new Map(rows.map((row) => [row.id, { title: row.title, createdBy: row.created_by }]));
  }
}

/** The newest work on an open change that the reader may know of, or GitHub's last word on its pull request. */
function lastTouched(change: Change, work: BranchWork | null): Date {
  const times = [change.pull?.updatedAt ? Date.parse(change.pull.updatedAt) : 0, work?.newest?.at.getTime() ?? 0].filter((ms) => ms > 0);
  return times.length ? new Date(Math.max(...times)) : (work?.workedAt ?? change.row?.updatedAt ?? new Date(0));
}
