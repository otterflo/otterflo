import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import type { Actor } from '../../auth/lib/actor.js';
import { isUuid } from '../../common/lib/ids.js';
import type { CommentMention } from '../../comments/entities/file-comment.entity.js';
import { renderMentions } from '../../comments/lib/comment-text.js';
import type { ReviewDecision } from '../../file-reviews/entities/file-review.entity.js';
import type { FileReviewState } from '../../inbox/lib/review-state.js';
import type { RunAgent, RunFileChanges, RunStatus } from '../../runs/lib/run-types.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import { StoragePublicClient } from '../../storage/services/storage-public.client.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { FilesHomeDto, FilesHomeVisitDto, HomeChangeDto, HomeCommentDto, HomeRunDto, HomeSuggestionDto } from '../dto/files-home.dto.js';
import { afterBaseline, type ChangeEvent, isHiddenPath, mayHaveGone, parseChangeEvent, type Reader, sinceVisit, visibleEvents, withoutHidden } from '../lib/changes.js';
import { runHomeState } from '../lib/run-state.js';
import { agentChangedFor, changeSuggestions, MAX_SUGGESTIONS, newestOfFiles, RECENT_REASON_MS, rankSuggestions, stillThere, type Suggestion } from '../lib/suggestions.js';
import { afterSeen, baselineOf, FIRST_VISIT_WINDOW_MS, type Visit } from '../lib/visits.js';

/** The workspace's newest changes Home reads, at most. */
const SCAN = 1500;
/** Changes, comments and runs Home returns, at most. */
const MAX_CHANGES = 400;
const MAX_COMMENTS = 50;
const MAX_RUNS = 100;
/** Comments read, and the files of theirs checked with the storage service, at most. */
const COMMENT_SCAN = 200;
const COMMENT_FILES = 40;
/** Storage lookups at once. */
const LOOKUPS_AT_ONCE = 6;
/** A comment's text on Home, at most. */
const COMMENT_CHARS = 280;

interface VisitRow {
  last_seen_at: Date;
  last_seen_seq: string;
  previous_seen_at: Date | null;
  previous_seen_seq: string | null;
}

interface RunRow {
  id: string;
  status: RunStatus;
  chat_id: string | null;
  task_id: string | null;
  agent: RunAgent;
  started_by: string;
  finished_at: Date | null;
  changed_files: string[] | null;
  file_changes: RunFileChanges | null;
  review_done_at: Date | null;
  person_name: string | null;
}

interface CommentRow {
  id: string;
  node_id: string;
  parent_id: string | null;
  body: string;
  mentions: CommentMention[] | null;
  author_user_id: string | null;
  author_name: string;
  author_agent: { id: string; name: string } | null;
  created_at: Date;
}

const toVisit = (row: VisitRow | undefined): Visit | null =>
  row
    ? {
        last: { at: new Date(row.last_seen_at), seq: Number(row.last_seen_seq) },
        previous: row.previous_seen_at ? { at: new Date(row.previous_seen_at), seq: Number(row.previous_seen_seq ?? 0) } : null,
      }
    : null;

/** The rows a raw query answers: TypeORM gives `[rows, count]` for an UPDATE … RETURNING. */
const rowsOf = <T>(result: unknown): T[] => (Array.isArray(result) && Array.isArray(result[0]) ? (result[0] as T[]) : (result as T[]));

const toChangeDto = (event: ChangeEvent): HomeChangeDto => ({
  seq: event.seq,
  nodeId: event.nodeId,
  rootId: event.rootId,
  fromRootId: event.fromRootId,
  parentId: event.parentId,
  kind: event.kind,
  nodeKind: event.nodeKind,
  name: event.name,
  path: event.path,
  version: event.version,
  size: event.size,
  mediaType: event.mediaType,
  by: { userId: event.by.userId, name: event.by.name, agent: event.by.agent, runId: event.by.runId, device: event.by.device },
  at: event.at,
});

const toSuggestionDto = (suggestion: Suggestion): HomeSuggestionDto => ({
  nodeId: suggestion.nodeId,
  rootId: suggestion.rootId,
  name: suggestion.name,
  path: suggestion.path,
  nodeKind: suggestion.nodeKind,
  mediaType: suggestion.mediaType,
  version: suggestion.version,
  reason: suggestion.reason,
  at: suggestion.at,
  by: suggestion.by,
  runId: suggestion.runId,
});

/** A comment's text for Home: mentions as names, on one line, cut to `COMMENT_CHARS`. */
function commentText(row: CommentRow): string {
  const flat = renderMentions(row.body, row.mentions ?? []).replace(/\s+/g, ' ').trim();
  return flat.length > COMMENT_CHARS ? `${flat.slice(0, COMMENT_CHARS - 1).trimEnd()}…` : flat;
}

/**
 * Files Home (contracts/product-api.md, "Files Home"): Jump back in and Since you were here, read
 * from the activity log (the storage service's change events), the runs those name, file reviews
 * and comments, as the caller may see them; and their visits, so "since you were here" follows them
 * across devices.
 */
@Injectable()
export class FilesHomeService {
  private readonly logger = new Logger(FilesHomeService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly access: WorkspaceAccessService,
    private readonly storageAccess: StorageAccessService,
    private readonly storage: StoragePublicClient,
  ) {}

  async home(actor: Actor, workspaceId: string): Promise<FilesHomeDto> {
    const { role } = await this.access.membership(actor, workspaceId);
    const now = new Date();
    const [visit, personRoots, rows] = await Promise.all([
      this.visit(this.dataSource.manager, workspaceId, actor.userId),
      this.personRoots(workspaceId),
      this.dataSource.query(`SELECT "seq", "event" FROM "activity" WHERE "workspace_id" = $1 ORDER BY "seq" DESC LIMIT $2`, [workspaceId, SCAN]) as Promise<
        Array<{ seq: string; event: unknown }>
      >,
    ]);
    const reader = await this.reader(actor, workspaceId, role, personRoots);
    const baseline = baselineOf(visit, now);

    const scanned = rows.flatMap((row) => parseChangeEvent(row.event, Number(row.seq)) ?? []);
    // Hidden files (dotfiles, dot-folders) never show on Home, as the tree doesn't show them.
    const visible = withoutHidden(visibleEvents(scanned, reader));
    // What may have gone along with a folder is told only when its own folder is there for the reader.
    const inDoubt = mayHaveGone(visible, scanned, reader);
    const folders = await this.visibleNodes(actor, workspaceId, [
      ...new Set(visible.flatMap((event) => (afterBaseline(event, baseline, now) ? (inDoubt.get(event.nodeId) ?? []) : []))),
    ]);
    const there = visible.filter((event) => !inDoubt.has(event.nodeId) || folders?.has(inDoubt.get(event.nodeId)!));
    const { events, more } = sinceVisit(there, { userId: actor.userId, baseline, now, limit: MAX_CHANGES, scanned, complete: rows.length < SCAN });

    const agentChanged = agentChangedFor(newestOfFiles(visible), actor.userId).map((event) => event.nodeId);
    const commentsFrom = new Date(Math.min(baseline?.at.getTime() ?? now.getTime() - FIRST_VISIT_WINDOW_MS, now.getTime() - RECENT_REASON_MS));
    const [runs, reviewed, comments] = await Promise.all([
      this.runs(workspaceId, actor.userId, events),
      this.reviewedVersions(workspaceId, actor.userId, agentChanged),
      this.comments(actor, workspaceId, commentsFrom),
    ]);

    const feedFrom = baseline?.at.getTime() ?? now.getTime() - FIRST_VISIT_WINDOW_MS;
    const recentFrom = now.getTime() - RECENT_REASON_MS;
    const commented: Suggestion[] = [];
    for (const comment of comments) {
      if (Date.parse(comment.at) < recentFrom || commented.some((each) => each.nodeId === comment.nodeId)) continue;
      commented.push({
        nodeId: comment.nodeId,
        rootId: comment.rootId,
        name: comment.name,
        path: comment.path,
        nodeKind: comment.nodeKind,
        mediaType: comment.mediaType,
        version: comment.version,
        reason: 'commented',
        at: comment.at,
        by: { userId: comment.author.userId, name: comment.author.name, agent: comment.agent },
        runId: null,
      });
    }
    // Ranked with room to spare, then only the files still there for the reader: the change log
    // doesn't say when a file went with its folder, nor every move out of the reader's view.
    const ranked = rankSuggestions(
      [...changeSuggestions(visible, { userId: actor.userId, personRoots, reviewed: (nodeId) => reviewed.get(nodeId) ?? null, now }), ...commented],
      MAX_SUGGESTIONS * 2,
    );
    const live = await this.visibleNodes(actor, workspaceId, ranked.map((suggestion) => suggestion.nodeId));
    if (!live) this.logger.warn("Files Home: suggestions not checked, the storage service didn't answer");
    // Without its answer, what may have gone along with a folder stays out too.
    const suggestions = stillThere(live ? ranked : ranked.filter((suggestion) => !inDoubt.has(suggestion.nodeId)), live);

    return {
      since: baseline ? baseline.at.toISOString() : null,
      suggestions: suggestions.map(toSuggestionDto),
      changes: events.map(toChangeDto),
      runs,
      comments: comments
        .filter((comment) => Date.parse(comment.at) > feedFrom)
        .slice(0, MAX_COMMENTS)
        .map(({ version: _version, ...comment }) => comment),
      more,
    };
  }

  /**
   * The person saw Home: extends their visit, or starts a new one after a gap ("Visits"). One row
   * per person and workspace, read and written in one transaction so two tabs agree.
   */
  async seen(actor: Actor, workspaceId: string): Promise<FilesHomeVisitDto> {
    await this.access.membership(actor, workspaceId);
    const now = new Date();
    const next = await this.dataSource.transaction(async (tx) => {
      const newest: Array<{ seq: string | null }> = await tx.query(`SELECT max("seq") AS "seq" FROM "activity" WHERE "workspace_id" = $1`, [workspaceId]);
      const seq = Number(newest[0]?.seq ?? 0);
      const inserted = rowsOf<VisitRow>(
        await tx.query(
          `INSERT INTO "files_home_visits" ("workspace_id", "user_id", "last_seen_at", "last_seen_seq") VALUES ($1, $2, $3, $4)
           ON CONFLICT ("workspace_id", "user_id") DO NOTHING
           RETURNING "last_seen_at", "last_seen_seq", "previous_seen_at", "previous_seen_seq"`,
          [workspaceId, actor.userId, now, seq],
        ),
      );
      if (inserted.length) return toVisit(inserted[0])!;
      const visit = afterSeen(await this.visit(tx, workspaceId, actor.userId, true), now, seq);
      await tx.query(
        `UPDATE "files_home_visits" SET "last_seen_at" = $3, "last_seen_seq" = $4, "previous_seen_at" = $5, "previous_seen_seq" = $6
         WHERE "workspace_id" = $1 AND "user_id" = $2`,
        [workspaceId, actor.userId, visit.last.at, visit.last.seq, visit.previous?.at ?? null, visit.previous?.seq ?? null],
      );
      return visit;
    });
    return { since: next.previous ? next.previous.at.toISOString() : null, lastSeenAt: next.last.at.toISOString() };
  }

  private async visit(manager: EntityManager, workspaceId: string, userId: string, lock = false): Promise<Visit | null> {
    const rows: VisitRow[] = await manager.query(
      `SELECT "last_seen_at", "last_seen_seq", "previous_seen_at", "previous_seen_seq" FROM "files_home_visits"
       WHERE "workspace_id" = $1 AND "user_id" = $2${lock ? ' FOR UPDATE' : ''}`,
      [workspaceId, userId],
    );
    return toVisit(rows[0]);
  }

  /** Each My files root in the workspace, and whose it is. */
  private async personRoots(workspaceId: string): Promise<Map<string, string>> {
    const rows: Array<{ root_id: string; user_id: string }> = await this.dataSource.query(
      `SELECT "root_id", "user_id" FROM "person_roots" WHERE "workspace_id" = $1`,
      [workspaceId],
    );
    return new Map(rows.map((row) => [row.root_id, row.user_id]));
  }

  /**
   * The share roots the caller can open now, as storage tokens grant them: every team folder for
   * owners and admins, General and their teams' for members, and their own My files from a
   * signed-in session (an API key's token never names it).
   */
  private async reader(actor: Actor, workspaceId: string, role: string, personRoots: ReadonlyMap<string, string>): Promise<Reader> {
    const rows: Array<{ root_id: string }> =
      role === 'member'
        ? await this.dataSource.query(
            `SELECT t."root_id" FROM "teams" t WHERE t."workspace_id" = $1
               AND (t."is_general" OR EXISTS (SELECT 1 FROM "team_members" tm WHERE tm."team_id" = t."id" AND tm."user_id" = $2))`,
            [workspaceId, actor.userId],
          )
        : await this.dataSource.query(`SELECT "root_id" FROM "teams" WHERE "workspace_id" = $1`, [workspaceId]);
    const roots = new Set(rows.map((row) => row.root_id));
    if (!actor.apiKey) {
      for (const [rootId, userId] of personRoots) if (userId === actor.userId) roots.add(rootId);
    }
    return { userId: actor.userId, roots };
  }

  /** The newest version the person kept or rewound of each of these files. */
  private async reviewedVersions(workspaceId: string, userId: string, nodeIds: readonly string[]): Promise<Map<string, number>> {
    if (!nodeIds.length) return new Map();
    const rows: Array<{ node_id: string; version: number }> = await this.dataSource.query(
      `SELECT "node_id", "version" FROM "file_reviews" WHERE "workspace_id" = $1 AND "user_id" = $2 AND "node_id" = ANY($3::uuid[])`,
      [workspaceId, userId, [...new Set(nodeIds)]],
    );
    return new Map(rows.map((row) => [row.node_id, row.version]));
  }

  /** The runs the changes name, with where each stands for its person. Chats and tasks only on the caller's own. */
  private async runs(workspaceId: string, userId: string, events: readonly ChangeEvent[]): Promise<HomeRunDto[]> {
    const ids = [...new Set(events.flatMap((event) => (event.by.runId ? [event.by.runId] : [])))].slice(0, MAX_RUNS);
    if (!ids.length) return [];
    const rows: RunRow[] = await this.dataSource.query(
      `SELECT r."id", r."status", r."chat_id", r."task_id", r."agent", r."started_by", r."finished_at", r."changed_files",
              r."file_changes", r."review_done_at", u."name" AS "person_name"
       FROM "runs" r LEFT JOIN "users" u ON u."id" = r."started_by"
       WHERE r."workspace_id" = $1 AND r."id" = ANY($2::uuid[])`,
      [workspaceId, ids],
    );
    const people = [...new Set(rows.map((row) => row.started_by))];
    const nodeIds = [...new Set(rows.flatMap((row) => row.file_changes?.files.map((file) => file.nodeId) ?? []))].filter(isUuid);
    const reviews: Array<{ user_id: string; node_id: string; version: number; decision: ReviewDecision; decided_at: Date }> = nodeIds.length
      ? await this.dataSource.query(
          `SELECT "user_id", "node_id", "version", "decision", "decided_at" FROM "file_reviews"
           WHERE "workspace_id" = $1 AND "user_id" = ANY($2::uuid[]) AND "node_id" = ANY($3::uuid[])`,
          [workspaceId, people, nodeIds],
        )
      : [];
    const byPerson = new Map<string, Map<string, FileReviewState>>();
    for (const review of reviews) {
      const mine = byPerson.get(review.user_id) ?? new Map<string, FileReviewState>();
      mine.set(review.node_id, { version: review.version, decision: review.decision, decidedAt: new Date(review.decided_at) });
      byPerson.set(review.user_id, mine);
    }
    const order = new Map(ids.map((id, index) => [id, index]));
    return rows
      .sort((a, b) => order.get(a.id)! - order.get(b.id)!)
      .map((row) => {
        const own = row.started_by === userId;
        return {
          id: row.id,
          status: row.status,
          state: runHomeState(
            { status: row.status, changedFiles: row.changed_files ?? [], fileChanges: row.file_changes, reviewDoneAt: row.review_done_at },
            byPerson.get(row.started_by) ?? new Map(),
          ),
          agent: { id: row.agent.id, name: row.agent.name },
          person: { userId: row.started_by, name: row.person_name ?? '' },
          chatId: own ? row.chat_id : null,
          taskId: own ? row.task_id : null,
          finishedAt: row.finished_at ? new Date(row.finished_at).toISOString() : null,
        };
      });
  }

  /**
   * Comments since `from` by anyone but the caller (an agent's comment for them counts), on files
   * the caller can see now, newest first: the storage service says which, with a token minted as
   * them, as the comments routes ask it. When it can't answer, Home shows no comments.
   */
  private async comments(actor: Actor, workspaceId: string, from: Date): Promise<Array<HomeCommentDto & { version: number | null }>> {
    const rows: CommentRow[] = await this.dataSource.query(
      `SELECT c."id", c."node_id", c."parent_id", c."body", c."mentions", c."author_user_id", c."author_name", c."author_agent", c."created_at"
       FROM "file_comments" c
       WHERE c."workspace_id" = $1 AND c."created_at" > $2
         AND NOT (c."author_user_id" IS NOT DISTINCT FROM $3::uuid AND c."author_agent" IS NULL)
       ORDER BY c."created_at" DESC, c."id" DESC
       LIMIT $4`,
      [workspaceId, from, actor.userId, COMMENT_SCAN],
    );
    const nodeIds = [...new Set(rows.map((row) => row.node_id))].slice(0, COMMENT_FILES);
    const nodes = await this.visibleNodes(actor, workspaceId, nodeIds);
    if (!nodes) {
      this.logger.warn("Files Home: comments left out, the storage service didn't answer");
      return [];
    }
    return rows.flatMap((row) => {
      const node = nodes.get(row.node_id);
      if (!node || isHiddenPath(node.path)) return [];
      return [
        {
          id: row.id,
          threadId: row.parent_id ?? row.id,
          nodeId: node.id,
          rootId: node.rootId,
          name: node.name,
          path: node.path,
          nodeKind: node.kind,
          mediaType: node.mediaType ?? null,
          version: node.version ?? null,
          body: commentText(row),
          author: { userId: row.author_user_id, name: row.author_name },
          agent: row.author_agent ? { id: row.author_agent.id, name: row.author_agent.name } : null,
          at: new Date(row.created_at).toISOString(),
        },
      ];
    });
  }

  /** The nodes the caller can see now, by id: the storage service's answer, as the caller. */
  /** The nodes the person can open now, by id; null when the storage service didn't answer. */
  private async visibleNodes(actor: Actor, workspaceId: string, nodeIds: readonly string[]): Promise<Map<string, StorageNode> | null> {
    const found = new Map<string, StorageNode>();
    if (!nodeIds.length) return found;
    try {
      const { token } = await this.storageAccess.issue(actor, workspaceId, undefined, actor.apiKey ? {} : { myFiles: 'read' });
      const session = this.storage.withToken(token);
      for (let i = 0; i < nodeIds.length; i += LOOKUPS_AT_ONCE) {
        await Promise.all(
          nodeIds.slice(i, i + LOOKUPS_AT_ONCE).map(async (nodeId) => {
            const node = await session.node(nodeId).catch((error: unknown) => {
              // 403 and 404: the caller can't see it, or it is gone.
              if (error instanceof StorageError && (error.status === 403 || error.status === 404)) return null;
              throw error;
            });
            if (node) found.set(nodeId, node);
          }),
        );
      }
    } catch (error) {
      this.logger.warn(`Files Home: the storage service didn't answer (${error instanceof Error ? error.message : String(error)})`);
      return null;
    }
    return found;
  }
}
