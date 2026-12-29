import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, Repository } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { notInDeletedChat } from '../../chats/lib/deleted-chats.js';
import { FileReview } from '../../file-reviews/entities/file-review.entity.js';
import { Run } from '../../runs/entities/run.entity.js';
import { RunTitlesService } from '../../sharing/services/run-titles.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { displayName } from '../../auth/lib/actor.js';
import type { InboxReviewDto, ListReviewsQueryDto, MarkDoneDto, MarkDoneResultDto, ReviewRoutineDto } from '../dto/inbox.dto.js';
import { type FileReviewState, type ReviewState, reviewState } from '../lib/review-state.js';

/** The newest runs a person's reviews come from. */
const RECENT_RUNS = 500;

/**
 * Whose review a run is (SQL, the run as `r`): a routine's result is its holder's alone (the
 * keeper, the backup once it went to them, else the run's person: contracts/routines.md,
 * "Keeper"); any other run is its person's.
 */
const REVIEWER_IS = (user: string) => `(
  (r.started_by = ${user} AND NOT EXISTS (SELECT 1 FROM "routine_results" rr WHERE rr."run_id" = r."id" AND COALESCE(rr."holder_id", r."started_by") <> ${user}))
  OR r."id" IN (SELECT rr."run_id" FROM "routine_results" rr WHERE rr."holder_id" = ${user} AND rr."run_id" IS NOT NULL))`;

/**
 * A routine's result someone was named to check (SQL, the run as `r`; contracts/routines.md,
 * "Keeper"): the routine has a keeper, its lane has one of its own, or it was made for someone else
 * than the run's person. Without any of these a lane's result is its owner's by default. A result
 * without a lane is only made for a keeper. The holder is looked up first, by its index: which of
 * them the person holds is for `REVIEWER_IS`.
 */
const NAMED_RESULT = (user: string) => `r."id" IN (
  SELECT rr."run_id" FROM "routine_results" rr JOIN "routines" ro ON ro."id" = rr."routine_id" JOIN "runs" made ON made."id" = rr."run_id"
  WHERE (rr."holder_id" = ${user} OR rr."holder_id" IS NULL)
    AND (rr."lane_id" IS NULL OR jsonb_typeof(ro."keeper") = 'object' OR rr."keeper_id" IS DISTINCT FROM made."started_by"
      OR EXISTS (SELECT 1 FROM jsonb_to_recordset(ro."lanes") AS lane("id" text, "keeperId" text) WHERE lane."id" = rr."lane_id" AND lane."keeperId" IS NOT NULL)))`;

const toReviewDto = (run: Run, state: ReviewState, routine: ReviewRoutineDto | null, title: string | null): InboxReviewDto => ({
  runId: run.id,
  kind: run.kind,
  taskId: run.taskId,
  chatId: run.chatId,
  title,
  path: run.kind === 'fix' ? (run.writeScope?.path ?? null) : null,
  agent: { id: run.agent.id, name: run.agent.name },
  status: run.status,
  finishedAt: run.finishedAt!,
  files: state.files,
  kept: state.kept,
  rewound: state.rewound,
  lines: run.fileChanges && run.fileChanges.files.some((file) => file.added !== null) ? { added: run.fileChanges.added, removed: run.fileChanges.removed } : null,
  doneAt: run.reviewDoneAt,
  reviewedAt: state.reviewedAt,
  handledAt: state.handledAt,
  routine,
});

/**
 * The Inbox's reviews: a person's runs that ended with changes to review (and task runs that put
 * their task in review), with how many files they kept or rewound, the lines changed, and their
 * own "done" state. Each person sees and marks only their own.
 */
@Injectable()
export class InboxService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(Run) private readonly runs: Repository<Run>,
    @InjectRepository(FileReview) private readonly fileReviews: Repository<FileReview>,
    private readonly access: WorkspaceAccessService,
    private readonly titles: RunTitlesService,
  ) {}

  /** The caller's reviews, newest first: open ones by when their run ended, handled ones by when they were handled. */
  async reviews(actor: Actor, workspaceId: string, query: ListReviewsQueryDto = {}): Promise<InboxReviewDto[]> {
    await this.access.membership(actor, workspaceId);
    const status = query.status ?? 'all';
    const since = query.since ? new Date(query.since) : null;
    const items = (await this.states(workspaceId, actor.userId, query)).filter(({ run, state }) => {
      if (status === 'open' && state.handledAt) return false;
      if (status === 'handled' && !state.handledAt) return false;
      return !since || (state.handledAt ?? run.finishedAt!) >= since;
    });
    const at = ({ run, state }: { run: Run; state: ReviewState }) => (state.handledAt ?? run.finishedAt!).getTime();
    items.sort((a, b) => at(b) - at(a));
    const page = items.slice(0, Math.min(Math.max(query.limit ?? 100, 1), 200));
    const [routines, titleOf] = await Promise.all([this.routinesOf(page), this.titles.of(actor, workspaceId, page.map(({ run }) => run))]);
    return page.map(({ run, state }) => toReviewDto(run, state, routines.get(run.id) ?? null, titleOf(run)));
  }

  /** The routine, lane, deadline and backup of the reviews that are routines' results (contracts/routines.md, "Keeper"). */
  private async routinesOf(items: Array<{ run: Run; state: ReviewState }>): Promise<Map<string, ReviewRoutineDto>> {
    const runIds = items.map(({ run }) => run.id);
    if (!runIds.length) return new Map();
    const rows: Array<{
      run_id: string;
      routine_id: string;
      name: string;
      lane_name: string | null;
      due_at: Date | null;
      late_at: Date | null;
      holder_id: string | null;
      backup_id: string | null;
      started_by: string;
    }> = await this.dataSource.query(
      `SELECT rr."run_id", rr."routine_id", ro."name", rr."lane_name", rr."due_at", rr."late_at", rr."holder_id", rr."backup_id", r."started_by"
       FROM "routine_results" rr JOIN "routines" ro ON ro."id" = rr."routine_id" JOIN "runs" r ON r."id" = rr."run_id"
       WHERE rr."run_id" = ANY($1::uuid[])`,
      [runIds],
    );
    if (!rows.length) return new Map();
    const userIds = [...new Set(rows.flatMap((row) => [row.holder_id ?? row.started_by, ...(row.backup_id ? [row.backup_id] : [])]))];
    const users: Array<{ id: string; name: string; email: string }> = await this.dataSource.query(`SELECT "id", "name", "email" FROM "users" WHERE "id" = ANY($1::uuid[])`, [userIds]);
    const names = new Map(users.map((user) => [user.id, displayName(user)]));
    const person = (userId: string) => ({ userId, name: names.get(userId) ?? 'Former member' });
    const handled = new Map(items.map(({ run, state }) => [run.id, state.handledAt]));
    const now = Date.now();
    return new Map(
      rows.map((row) => {
        const holder = row.holder_id ?? row.started_by;
        const late = !!row.late_at || (!!row.due_at && row.due_at.getTime() <= now && !handled.get(row.run_id));
        return [
          row.run_id,
          {
            id: row.routine_id,
            name: row.name,
            lane: row.lane_name,
            dueAt: row.due_at,
            late,
            holder: person(holder),
            // The backup is who gets it next, while the keeper holds it.
            backup: row.backup_id && row.backup_id !== holder ? person(row.backup_id) : null,
          },
        ];
      }),
    );
  }

  /**
   * Marks reviews done for the caller: the runs named, or with `all` every review still open
   * (Mark all done). Runs that aren't theirs, haven't ended, or are done already are left out.
   */
  async markDone(actor: Actor, workspaceId: string, input: MarkDoneDto): Promise<MarkDoneResultDto> {
    await this.access.membership(actor, workspaceId);
    let runIds: string[];
    if (input.all) {
      runIds = (await this.states(workspaceId, actor.userId)).filter(({ state }) => !state.handledAt).map(({ run }) => run.id);
    } else {
      if (!input.runIds?.length) throw invalid('Send the runIds of the reviews to mark done, or all: true.');
      runIds = [...new Set(input.runIds)];
    }
    if (!runIds.length) return { runIds: [] };
    const rows: Array<{ id: string }> = await this.dataSource
      .query(
        `UPDATE "runs" r SET "review_done_at" = now()
         WHERE r."id" = ANY($1::uuid[]) AND r."workspace_id" = $2 AND ${REVIEWER_IS('$3::uuid')} AND r."finished_at" IS NOT NULL AND r."review_done_at" IS NULL
         RETURNING r."id"`,
        [runIds, workspaceId, actor.userId],
      )
      .then((result: unknown[]) => (Array.isArray(result[0]) ? (result[0] as Array<{ id: string }>) : (result as Array<{ id: string }>)));
    return { runIds: rows.map((row) => row.id) };
  }

  /** Puts a review the caller marked done back in "Needs you" (unless every file is reviewed). */
  async undoDone(actor: Actor, workspaceId: string, runId: string): Promise<void> {
    await this.access.membership(actor, workspaceId);
    const missing = notFound('Review not found.');
    if (!isUuid(runId)) throw missing;
    const rows: unknown[] = await this.dataSource.query(
      `UPDATE "runs" r SET "review_done_at" = NULL WHERE r."id" = $1 AND r."workspace_id" = $2 AND ${REVIEWER_IS('$3::uuid')} AND r."finished_at" IS NOT NULL RETURNING r."id"`,
      [runId, workspaceId, actor.userId],
    );
    const updated = Array.isArray(rows[0]) ? (rows[0] as unknown[]) : rows;
    if (!updated.length) throw missing;
  }

  /** The person's recent runs to review, with where each review stands. `only` narrows them down before the newest are taken. */
  private async states(workspaceId: string, userId: string, { only, status }: Pick<ListReviewsQueryDto, 'only' | 'status'> = {}): Promise<Array<{ run: Run; state: ReviewState }>> {
    const found = this.runs
      .createQueryBuilder('r')
      .where('r.workspaceId = :workspaceId AND r.finishedAt IS NOT NULL', { workspaceId })
      // Theirs, and the routines' results they hold; not their runs whose result someone else holds.
      .andWhere(REVIEWER_IS(':userId'), { userId })
      // A fix run that changed its file is one too: it has no chat or task, and it opens in the
      // web app's run sheet (contracts/agent-runs.md, "Fix with agent").
      .andWhere(`(jsonb_array_length(r.changed_files) > 0 OR (r.kind = 'task' AND r.status = 'finished'))`)
      // A deleted chat's runs leave the Inbox with it (contracts/product-api.md, "Pin, archive and delete").
      .andWhere(notInDeletedChat('r.chat_id'))
      .orderBy('r.finishedAt', 'DESC')
      .addOrderBy('r.id', 'DESC')
      .limit(RECENT_RUNS);
    if (only === 'routines') {
      found.andWhere(NAMED_RESULT(':userId'));
      // An old result still to look at isn't pushed out by the ones marked done since.
      if (status === 'open') found.andWhere('r.review_done_at IS NULL');
    }
    const runs = await found.getMany();
    const nodeIds = [...new Set(runs.flatMap((run) => run.fileChanges?.files.map((file) => file.nodeId) ?? []))];
    const reviews = nodeIds.length
      ? await this.fileReviews
          .createQueryBuilder('f')
          .where('f.workspaceId = :workspaceId AND f.userId = :userId AND f.node_id = ANY(:nodeIds)', { workspaceId, userId, nodeIds })
          .getMany()
      : [];
    const byNode = new Map<string, FileReviewState>(reviews.map((review) => [review.nodeId, { version: review.version, decision: review.decision, decidedAt: review.decidedAt }]));
    return runs.map((run) => ({ run, state: reviewState(run, byNode) }));
  }
}
