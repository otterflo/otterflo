import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { normalizePath, ToolError } from '../../mcp/lib/paths.js';
import type { Run } from '../../runs/entities/run.entity.js';
import { MAX_POST_CHARS, MAX_POSTS, POST_CAP_MESSAGE } from '../../runs/lib/posts.js';
import { ACTIVE_RUN_STATUSES } from '../../runs/lib/run-types.js';
import { RunStreamsService } from '../../runs/services/run-streams.service.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import type { PostInput, PostResult, PostToolset } from '../lib/post-tools.js';

/** What a run reaches, as the MCP server gives it: its storage (narrowed to a task run's team) and its task. */
export interface PostReach {
  /** A workspace path as the run's person sees it through the run's storage token; null when there is nothing there. */
  resolve(path: string): Promise<StorageNode | null>;
  /** Adds a comment to the task, as the run's agent for its person. */
  comment(taskId: string, text: string): Promise<void>;
}

/**
 * `post_message` (contracts/agent-runs.md, "Posts and the session"): an agent of a run with posts
 * talks to people. A chat run's post goes onto the run's events as `post.created`, where the
 * events consumer saves it after everything the runner sent before it, so its hidden parts count
 * every step before it; a task run's post is a comment on its task. At most MAX_POSTS a run.
 */
@Injectable()
export class ChatPostsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly streams: RunStreamsService,
  ) {}

  /** The toolset for one request made with a run token whose run has posts. */
  for(run: Run, reach: PostReach): PostToolset {
    return { post: (input) => this.post(run, reach, input) };
  }

  private async post(run: Run, reach: PostReach, input: PostInput): Promise<PostResult> {
    if (!run.posts) throw new ToolError("This run doesn't post: its workspace hadn't turned posts on when it started.");
    const text = Array.from(input.text.trim()).slice(0, MAX_POST_CHARS).join('');
    if (!text.trim()) throw new ToolError('A post needs some text.');
    const attachments = await this.attachmentsOf(reach, input.attachments ?? []);
    const count = await this.take(run.id);
    try {
      if (run.kind === 'task' && run.taskId) {
        const paths = attachments.map((node) => node.path);
        await reach.comment(run.taskId, paths.length ? `${text}\n\nAttached: ${paths.join(', ')}` : text);
      } else if (run.chatId) {
        await this.streams.appendEvent(run.id, 'post.created', {
          text,
          attachments: attachments.map((node) => ({ nodeId: node.id, rootId: node.rootId })),
          source: 'post',
        });
      } else {
        throw new ToolError('This run belongs to no chat or task, so there is nowhere to post.');
      }
    } catch (error) {
      // Nothing was posted: the post doesn't count.
      await this.dataSource.query(`UPDATE "runs" SET "post_count" = GREATEST("post_count" - 1, 0) WHERE "id" = $1`, [run.id]);
      throw error;
    }
    return { posted: true, count, left: MAX_POSTS - count };
  }

  /**
   * Counts a post against the run's cap, atomically, while the run is going. Throws the cap's
   * tool error once the run has posted MAX_POSTS times, or that it ended.
   */
  private async take(runId: string): Promise<number> {
    const result = (await this.dataSource.query(
      `UPDATE "runs" SET "post_count" = "post_count" + 1
       WHERE "id" = $1 AND "posts" AND "finished_at" IS NULL AND "status" = ANY($2::text[]) AND "post_count" < $3
       RETURNING "post_count"`,
      [runId, [...ACTIVE_RUN_STATUSES], MAX_POSTS],
    )) as unknown[];
    // The driver answers an UPDATE with [rows, count].
    const rows = (Array.isArray(result[0]) ? result[0] : result) as Array<{ post_count: number }>;
    const taken = rows[0]?.post_count;
    if (taken !== undefined) return Number(taken);
    const [run] = (await this.dataSource.query(`SELECT "post_count", "status", "finished_at" FROM "runs" WHERE "id" = $1`, [runId])) as Array<{
      post_count: number;
      status: string;
      finished_at: Date | null;
    }>;
    if (run && !run.finished_at && (ACTIVE_RUN_STATUSES as readonly string[]).includes(run.status) && Number(run.post_count) >= MAX_POSTS) {
      throw new ToolError(POST_CAP_MESSAGE);
    }
    throw new ToolError("This run has ended, so it can't post any more.");
  }

  /** The attachments: files or folders the run's person can open now, through what the run reaches. */
  private async attachmentsOf(reach: PostReach, paths: readonly string[]): Promise<StorageNode[]> {
    const wanted = [...new Set(paths.map((path) => normalizePath(path)))];
    const nodes: StorageNode[] = [];
    for (const path of wanted) {
      if (path === '/') throw new ToolError('Attach files or folders inside a team folder, such as /General/plan.md, not "/". Nothing was posted.');
      let node: StorageNode | null;
      try {
        node = await reach.resolve(path);
      } catch (error) {
        if (error instanceof StorageError && error.unavailable) throw new ToolError('The storage service is unavailable, so nothing was posted. Try again in a moment.');
        if (!(error instanceof StorageError) || (error.status !== 403 && error.status !== 404)) throw error;
        node = null;
      }
      if (!node) {
        throw new ToolError(`You can attach only files and folders the person you work for can open, and ${path} isn't one. Nothing was posted.`);
      }
      if (!nodes.some((known) => known.id === node.id)) nodes.push(node);
    }
    return nodes;
  }
}
