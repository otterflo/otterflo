import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, Repository } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { notInDeletedChat } from '../../chats/lib/deleted-chats.js';
import { FileReview } from '../../file-reviews/entities/file-review.entity.js';
import { Run } from '../../runs/entities/run.entity.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { InboxReviewDto, ListReviewsQueryDto, MarkDoneDto, MarkDoneResultDto } from '../dto/inbox.dto.js';
import { type FileReviewState, type ReviewState, reviewState } from '../lib/review-state.js';

/** The newest runs a person's reviews come from. */
const RECENT_RUNS = 500;

const toReviewDto = (run: Run, state: ReviewState): InboxReviewDto => ({
  runId: run.id,
  kind: run.kind,
  taskId: run.taskId,
  chatId: run.chatId,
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
  ) {}

  /** The caller's reviews, newest first: open ones by when their run ended, handled ones by when they were handled. */
  async reviews(actor: Actor, workspaceId: string, query: ListReviewsQueryDto = {}): Promise<InboxReviewDto[]> {
    await this.access.membership(actor, workspaceId);
    const status = query.status ?? 'all';
    const since = query.since ? new Date(query.since) : null;
    const items = (await this.states(workspaceId, actor.userId)).filter(({ run, state }) => {
      if (status === 'open' && state.handledAt) return false;
      if (status === 'handled' && !state.handledAt) return false;
      return !since || (state.handledAt ?? run.finishedAt!) >= since;
    });
    const at = ({ run, state }: { run: Run; state: ReviewState }) => (state.handledAt ?? run.finishedAt!).getTime();
    items.sort((a, b) => at(b) - at(a));
    return items.slice(0, Math.min(Math.max(query.limit ?? 100, 1), 200)).map(({ run, state }) => toReviewDto(run, state));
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
        `UPDATE "runs" SET "review_done_at" = now()
         WHERE "id" = ANY($1::uuid[]) AND "workspace_id" = $2 AND "started_by" = $3 AND "finished_at" IS NOT NULL AND "review_done_at" IS NULL
         RETURNING "id"`,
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
      `UPDATE "runs" SET "review_done_at" = NULL WHERE "id" = $1 AND "workspace_id" = $2 AND "started_by" = $3 AND "finished_at" IS NOT NULL RETURNING "id"`,
      [runId, workspaceId, actor.userId],
    );
    const updated = Array.isArray(rows[0]) ? (rows[0] as unknown[]) : rows;
    if (!updated.length) throw missing;
  }

  /** The person's recent runs to review, with where each review stands. */
  private async states(workspaceId: string, userId: string): Promise<Array<{ run: Run; state: ReviewState }>> {
    const runs = await this.runs
      .createQueryBuilder('r')
      .where('r.workspaceId = :workspaceId AND r.startedBy = :userId AND r.finishedAt IS NOT NULL', { workspaceId, userId })
      // A fix run that changed its file is one too: it has no chat or task, and it opens in the
      // web app's run sheet (contracts/agent-runs.md, "Fix with agent").
      .andWhere(`(jsonb_array_length(r.changed_files) > 0 OR (r.kind = 'task' AND r.status = 'finished'))`)
      // A deleted chat's runs leave the Inbox with it (contracts/product-api.md, "Pin, archive and delete").
      .andWhere(notInDeletedChat('r.chat_id'))
      .orderBy('r.finishedAt', 'DESC')
      .addOrderBy('r.id', 'DESC')
      .limit(RECENT_RUNS)
      .getMany();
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
