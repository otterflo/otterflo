import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, In, type Repository } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { isSignedIn } from '../../auth/lib/looser.js';
import { invalid, notFound, storageUnavailable } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import { StoragePublicClient } from '../../storage/services/storage-public.client.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { FileReview } from '../entities/file-review.entity.js';
import type { FileReviewDto, RecordFileReviewDto } from '../dto/file-reviews.dto.js';
import { SeatsService } from '../../seats/services/seats.service.js';

/** Most node ids one list asks for, and most reviews a list returns. */
const MAX_NODE_IDS = 500;
const MAX_REVIEWS = 5000;

const toDto = (review: FileReview): FileReviewDto => ({
  nodeId: review.nodeId,
  version: review.version,
  decision: review.decision,
  agent: review.agent ?? null,
  rewoundTo: review.rewoundTo ?? null,
  decidedAt: review.decidedAt,
});

/**
 * What each person kept or rewound of an agent's changes to a file (Keep and Rewind), so review
 * state follows them across browsers and devices. A person reads and writes only their own.
 */
@Injectable()
export class FileReviewsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(FileReview) private readonly reviews: Repository<FileReview>,
    private readonly access: WorkspaceAccessService,
    private readonly storageAccess: StorageAccessService,
    private readonly storage: StoragePublicClient,
    private readonly seats: SeatsService,
  ) {}

  /** The caller's reviews in a workspace, newest first, or those of some files. */
  async list(actor: Actor, workspaceId: string, nodeIds?: string): Promise<FileReviewDto[]> {
    await this.access.membership(actor, workspaceId);
    const ids = nodeIds === undefined ? null : [...new Set(nodeIds.split(',').map((id) => id.trim()).filter(Boolean))];
    if (ids && ids.length > MAX_NODE_IDS) throw invalid(`Ask for at most ${MAX_NODE_IDS} files at once.`);
    if (ids?.some((id) => !isUuid(id))) throw invalid('nodeIds must be node ids separated by commas.');
    if (ids && !ids.length) return [];
    const rows = await this.reviews.find({
      where: { workspaceId, userId: actor.userId, ...(ids ? { nodeId: In(ids) } : {}) },
      order: { decidedAt: 'DESC' },
      take: MAX_REVIEWS,
    });
    return rows.map(toDto);
  }

  /**
   * Records Keep or Rewind for a file the caller can see. The record keeps the newest version
   * reviewed: an older version changes nothing, and the same version takes the new decision.
   */
  async record(actor: Actor, workspaceId: string, nodeId: string, input: RecordFileReviewDto): Promise<FileReviewDto> {
    await this.access.membership(actor, workspaceId);
    if (!isUuid(nodeId)) throw notFound('File not found.');
    const node = await this.file(actor, workspaceId, nodeId);
    if (!node) throw notFound('File not found.');
    if (node.kind !== 'file') throw invalid('Only files have versions to keep or rewind.');
    const latest = node.version ?? 0;
    if (input.version > latest) throw invalid(`${node.name} has no version ${input.version}: its newest is ${latest}.`);
    const rewoundTo = input.rewoundTo ?? null;
    if (rewoundTo !== null && input.decision !== 'rewound') throw invalid('rewoundTo is only for rewound.');
    if (rewoundTo !== null && rewoundTo > latest) throw invalid(`${node.name} has no version ${rewoundTo}.`);

    await this.dataSource.query(
      `INSERT INTO "file_reviews" ("workspace_id", "user_id", "node_id", "version", "decision", "agent", "rewound_to", "decided_at")
       VALUES ($1, $2, $3, $4, $5, $6, $7, now())
       ON CONFLICT ("workspace_id", "user_id", "node_id") DO UPDATE SET
         "version" = EXCLUDED."version", "decision" = EXCLUDED."decision", "agent" = EXCLUDED."agent",
         "rewound_to" = EXCLUDED."rewound_to", "decided_at" = now()
       WHERE "file_reviews"."version" <= EXCLUDED."version"`,
      [workspaceId, actor.userId, nodeId, input.version, input.decision, input.agent ? JSON.stringify({ id: input.agent.id, name: input.agent.name }) : null, rewoundTo],
    );
    // Keeping an agent's changes makes the person an editor that day (contracts/plans-and-billing.md, "Counting editors").
    if (input.decision === 'kept') await this.seats.record(workspaceId, actor.userId);
    return toDto(await this.reviews.findOneByOrFail({ workspaceId, userId: actor.userId, nodeId }));
  }

  /**
   * The node, read as the caller: null when it is gone or they can't see it. A signed-in person sees
   * their own Private and what others shared with them, as they do in Files; an API key never does.
   */
  private async file(actor: Actor, workspaceId: string, nodeId: string) {
    try {
      const { token } = await this.storageAccess.issue(actor, workspaceId, undefined, isSignedIn(actor) ? { myFiles: 'read' } : {});
      return await this.storage.withToken(token).node(nodeId);
    } catch (error) {
      if (error instanceof StorageError && error.unavailable) throw storageUnavailable();
      throw error;
    }
  }
}
