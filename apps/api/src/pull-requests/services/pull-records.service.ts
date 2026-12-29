import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, Repository } from 'typeorm';
import type { DiffAnchor } from '@otterflo/diff';
import { readBranchWork } from '../../chats/lib/branch-work.js';
import { readableChats } from '../../chats/lib/readable-chats.js';
import { ShareRootsService } from '../../sharing/services/share-roots.service.js';
import { GithubPostedComment, type PostedKind } from '../entities/github-posted-comment.entity.js';
import { GithubPullBody, type BodySource } from '../entities/github-pull-body.entity.js';
import { GithubReviewDraft } from '../entities/github-review-draft.entity.js';
import type { FileWords } from '../lib/file-words.js';
import type { PostedBy } from '../lib/pull-people.js';
import type { BodyBy, PullConversation, ReviewDraft } from '../lib/pull-types.js';

/** The conversation Otterflo links to a pull request, for one reader: its branch row, and who it is for. */
export interface LinkedConversation {
  branchId: string;
  workspaceId: string;
  branch: string;
  watch: boolean;
  watchStoppedReason: string | null;
  lastRunId: string | null;
  /**
   * The reader can open the chat or the task. When not, nothing that was said there goes into what
   * they get: not its id, not its title, not its runs' words.
   */
  readable: boolean;
  /** What the page shows of it. A chat the reader can't open is there without its id and title, a task isn't there. */
  view: PullConversation | null;
  /** The branch's person: who started it, or the chat's. */
  personId: string | null;
  personName: string | null;
  /** The newest run's agent on the branch. */
  agent: { id: string; name: string } | null;
}

export const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * What Otterflo keeps about a pull request that GitHub can't (contracts/pull-request-review.md,
 * "What is stored"): the conversation linked to it, the comments it posted and for whom, people's
 * draft line comments, and how its description was written.
 */
@Injectable()
export class PullRecordsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(GithubPostedComment) private readonly posted: Repository<GithubPostedComment>,
    @InjectRepository(GithubReviewDraft) private readonly drafts: Repository<GithubReviewDraft>,
    @InjectRepository(GithubPullBody) private readonly bodies: Repository<GithubPullBody>,
    private readonly shareRoots: ShareRootsService,
  ) {}

  // --- the conversation ----------------------------------------------------------------------------

  /** The branch row linked to this pull request (`github_task_branches.pr_number`) as `userId` may see it, or null. */
  async conversation(mountId: string, number: number, userId: string): Promise<LinkedConversation | null> {
    const rows: Array<{
      id: string;
      workspace_id: string;
      branch: string;
      task_id: string | null;
      chat_id: string | null;
      started_by: string | null;
      last_run_id: string | null;
      watch: boolean;
      watch_stopped_reason: string | null;
      chat_title: string | null;
      chat_owner: string | null;
      task_title: string | null;
      task_status: string | null;
      person_name: string | null;
      agent: { id?: string; name?: string } | null;
    }> = await this.dataSource.query(
      `SELECT b."id", b."workspace_id", b."branch", b."task_id", b."chat_id", b."started_by", b."last_run_id", b."watch", b."watch_stopped_reason",
              c."title" AS "chat_title", c."created_by" AS "chat_owner",
              (SELECT t."title" FROM "task_index" t WHERE t."workspace_id" = b."workspace_id" AND upper(t."task_id") = upper(b."task_id") ORDER BY t."created_at" ASC NULLS LAST LIMIT 1) AS "task_title",
              (SELECT t."status" FROM "task_index" t WHERE t."workspace_id" = b."workspace_id" AND upper(t."task_id") = upper(b."task_id") ORDER BY t."created_at" ASC NULLS LAST LIMIT 1) AS "task_status",
              (SELECT COALESCE(NULLIF(u."name", ''), u."email") FROM "users" u WHERE u."id" = COALESCE(b."started_by", c."created_by")) AS "person_name",
              (SELECT r."agent" FROM "runs" r WHERE r."id" = b."last_run_id") AS "agent"
       FROM "github_task_branches" b LEFT JOIN "chats" c ON c."id" = b."chat_id" AND c."deleted_at" IS NULL
       WHERE b."mount_id" = $1 AND b."pr_number" = $2
       ORDER BY b."updated_at" DESC LIMIT 1`,
      [mountId, number],
    );
    const row = rows[0];
    if (!row) return null;
    // A deleted chat's branch links nothing any more.
    if (row.chat_id && !row.chat_owner) return null;
    const personId = row.started_by ?? row.chat_owner;
    const readable = await this.readable(row, userId);
    const unnamed: PullConversation = { taskId: null, taskTitle: null, taskStatus: null, chatId: null, chatTitle: null, personId };
    return {
      branchId: row.id,
      workspaceId: row.workspace_id,
      branch: row.branch,
      watch: row.watch,
      watchStoppedReason: row.watch_stopped_reason,
      lastRunId: row.last_run_id,
      personId,
      personName: row.person_name,
      agent: row.agent?.id && row.agent.name ? { id: row.agent.id, name: row.agent.name } : null,
      readable,
      view: row.chat_id
        ? { ...unnamed, ...(readable ? { chatId: row.chat_id, chatTitle: row.chat_title ?? 'New chat' } : {}) }
        : readable
          ? { ...unnamed, taskId: row.task_id, taskTitle: row.task_title, taskStatus: row.task_status }
          : null,
    };
  }

  /** Whether the reader can open the chat or the task a branch is for, as every list of branches has it (chats/lib/branch-work.ts). */
  private async readable(branch: { id: string; workspace_id: string; chat_id: string | null }, userId: string): Promise<boolean> {
    const query = (sql: string, params: unknown[]) => this.dataSource.query(sql, params);
    if (branch.chat_id) return (await readableChats(query, branch.workspace_id, userId, [branch.chat_id])).has(branch.chat_id);
    const rootIds = await this.shareRoots.rootsOf(branch.workspace_id, userId);
    const [work] = await readBranchWork(query, { workspaceId: branch.workspace_id, rootIds, readableChatIds: [], of: { branchIds: [branch.id] } });
    return work?.readable ?? false;
  }

  /** The summaries of the conversation's newest runs on its branch, newest first. */
  async runSummaries(branchId: string, limit: number, beforeRunId: string | null = null): Promise<string[]> {
    const rows: Array<{ summary: string }> = await this.dataSource.query(
      `SELECT r."summary" FROM "runs" r JOIN "github_task_branches" b ON b."id" = $1
       WHERE r."summary" IS NOT NULL AND r."workspace_id" = b."workspace_id"
         AND ((b."chat_id" IS NOT NULL AND r."chat_id" = b."chat_id") OR (b."task_id" IS NOT NULL AND upper(r."task_id") = upper(b."task_id")))
         AND ($3::uuid IS NULL OR (r."id" <> $3::uuid AND r."created_at" <= (SELECT "created_at" FROM "runs" WHERE "id" = $3::uuid)))
       ORDER BY r."created_at" DESC LIMIT $2`,
      [branchId, limit, beforeRunId],
    );
    return rows.map((row) => row.summary);
  }

  /** A task's description, for the writer. */
  async taskDescription(workspaceId: string, taskId: string): Promise<string> {
    const rows: Array<{ description: string }> = await this.dataSource.query(
      `SELECT "description" FROM "task_index" WHERE "workspace_id" = $1 AND upper("task_id") = upper($2) ORDER BY "created_at" ASC NULLS LAST LIMIT 1`,
      [workspaceId, taskId],
    );
    return rows[0]?.description ?? '';
  }

  // --- comments Otterflo posted --------------------------------------------------------------------

  async recordPosted(input: {
    workspaceId: string;
    mountId: string;
    repo: string;
    number: number;
    githubId: string | number;
    nodeId: string | null;
    kind: PostedKind;
    userId: string | null;
    runId: string | null;
    actedAs: 'app' | 'person';
  }): Promise<void> {
    await this.posted.insert({
      workspaceId: input.workspaceId,
      mountId: input.mountId,
      repo: input.repo,
      prNumber: input.number,
      githubId: String(input.githubId),
      nodeId: input.nodeId,
      kind: input.kind,
      userId: input.userId,
      runId: input.runId,
      actedAs: input.actedAs,
    });
  }

  /** What Otterflo posted on this pull request, by GitHub's numeric id. */
  async postedBy(mountId: string, number: number): Promise<Map<string, PostedBy>> {
    const rows: Array<{ github_id: string; acted_as: 'app' | 'person'; user_id: string | null; user_name: string | null; agent: { id?: string; name?: string } | null; run_person: string | null; run_person_name: string | null }> =
      await this.dataSource.query(
        `SELECT p."github_id", p."acted_as", p."user_id", COALESCE(NULLIF(u."name", ''), u."email") AS "user_name",
                r."agent", r."started_by" AS "run_person", COALESCE(NULLIF(ru."name", ''), ru."email") AS "run_person_name"
         FROM "github_posted_comments" p
         LEFT JOIN "users" u ON u."id" = p."user_id"
         LEFT JOIN "runs" r ON r."id" = p."run_id"
         LEFT JOIN "users" ru ON ru."id" = r."started_by"
         WHERE p."mount_id" = $1 AND p."pr_number" = $2`,
        [mountId, number],
      );
    return new Map(
      rows.map((row) => [
        row.github_id,
        {
          actedAs: row.acted_as,
          user: row.user_id ? { userId: row.user_id, name: row.user_name ?? 'Someone' } : null,
          agent: row.agent?.id && row.agent.name ? { id: row.agent.id, name: row.agent.name } : null,
          runPerson: row.run_person ? { userId: row.run_person, name: row.run_person_name ?? 'Someone' } : null,
        },
      ]),
    );
  }

  /** Whether the App posted this comment for a person (the loop guard's exception): who, or null. */
  async postedFor(githubId: string): Promise<{ userId: string | null; runId: string | null; mountId: string } | null> {
    const row = await this.posted.findOne({ where: { githubId, actedAs: 'app' }, select: { userId: true, runId: true, mountId: true } });
    return row ? { userId: row.userId, runId: row.runId, mountId: row.mountId } : null;
  }

  // --- drafts --------------------------------------------------------------------------------------

  async draftsOf(userId: string, mountId: string, number: number): Promise<ReviewDraft[]> {
    const rows = await this.drafts.find({ where: { userId, mountId, prNumber: number }, order: { createdAt: 'ASC' } });
    return rows.map(draftView);
  }

  async draftRows(userId: string, mountId: string, number: number): Promise<GithubReviewDraft[]> {
    return this.drafts.find({ where: { userId, mountId, prNumber: number }, order: { createdAt: 'ASC' } });
  }

  async draftCount(userId: string, mountId: string, number: number): Promise<number> {
    return this.drafts.count({ where: { userId, mountId, prNumber: number } });
  }

  async findDraft(id: string): Promise<GithubReviewDraft | null> {
    return this.drafts.findOneBy({ id });
  }

  async saveDraft(input: { id: string; userId: string; mountId: string; number: number; anchor: DiffAnchor; commitId: string; body: string }): Promise<ReviewDraft> {
    await this.drafts.upsert(
      { id: input.id, userId: input.userId, mountId: input.mountId, prNumber: input.number, anchor: input.anchor, commitId: input.commitId, body: input.body, updatedAt: new Date() },
      ['id'],
    );
    return draftView((await this.drafts.findOneByOrFail({ id: input.id })));
  }

  async deleteDrafts(ids: readonly string[]): Promise<void> {
    if (ids.length) await this.drafts.delete(ids as string[]);
  }

  /** Drafts of a pull request that was merged or closed, and drafts unchanged for 30 days. */
  async dropDrafts(mountId: string, number: number | null): Promise<void> {
    if (number !== null) await this.drafts.delete({ mountId, prNumber: number });
    await this.dataSource.query(`DELETE FROM "github_review_drafts" WHERE "updated_at" < now() - interval '30 days'`);
  }

  // --- how the description was written -------------------------------------------------------------

  async bodyBy(mountId: string, number: number): Promise<BodyBy | null> {
    const rows: Array<{ source: BodySource; at: Date; user_name: string | null; agent: { id?: string; name?: string } | null; run_person_name: string | null }> = await this.dataSource.query(
      `SELECT b."source", b."at", COALESCE(NULLIF(u."name", ''), u."email") AS "user_name", r."agent", COALESCE(NULLIF(ru."name", ''), ru."email") AS "run_person_name"
       FROM "github_pull_bodies" b
       LEFT JOIN "users" u ON u."id" = b."by_user_id"
       LEFT JOIN "runs" r ON r."id" = b."run_id"
       LEFT JOIN "users" ru ON ru."id" = r."started_by"
       WHERE b."mount_id" = $1 AND b."pr_number" = $2`,
      [mountId, number],
    );
    const row = rows[0];
    if (!row) return null;
    const agent = row.agent?.id && row.agent.name ? { id: row.agent.id, name: row.agent.name } : null;
    return { source: row.source, name: row.user_name ?? row.run_person_name ?? null, agent, at: new Date(row.at).toISOString() };
  }

  async bodyRow(mountId: string, number: number): Promise<GithubPullBody | null> {
    return this.bodies.findOneBy({ mountId, prNumber: number });
  }

  /** With what was written of each file; without any, what was written before stays, as each is only about the file as it was then. */
  async setBodyBy(input: { mountId: string; number: number; source: BodySource; userId: string | null; runId: string | null; body: string | null; files?: FileWords[] }): Promise<void> {
    await this.bodies.upsert(
      {
        mountId: input.mountId,
        prNumber: input.number,
        source: input.source,
        byUserId: input.userId,
        runId: input.runId,
        bodySha256: input.body === null ? null : sha256(input.body),
        at: new Date(),
        ...(input.files?.length ? { files: input.files } : {}),
      },
      ['mountId', 'prNumber'],
    );
  }

  /** What was written of each file, whether or not the file is still that. */
  async fileWords(mountId: string, number: number): Promise<FileWords[]> {
    const row = await this.bodies.findOne({ where: { mountId, prNumber: number }, select: { mountId: true, prNumber: true, files: true } });
    return row?.files ?? [];
  }
}

function draftView(row: GithubReviewDraft): ReviewDraft {
  return { id: row.id, anchor: row.anchor, commitId: row.commitId, body: row.body, updatedAt: row.updatedAt.toISOString() };
}
