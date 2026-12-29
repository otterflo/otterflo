import { guardRefusal, type WriteGuard } from '../../mcp/lib/workspace-files.js';
import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { type DataSource, In, IsNull, Not, type Repository } from 'typeorm';
import { type Actor, actorAgent, displayName } from '../../auth/lib/actor.js';
import { isSignedIn } from '../../auth/lib/looser.js';
import { isPrivateRootId } from '../../chats/lib/chat-files.js';
import { AppError, forbidden, invalid, notFound, storageUnavailable } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import { findAgent } from '../../runs/lib/agents-catalog.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import { type StorageSession, StoragePublicClient } from '../../storage/services/storage-public.client.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';
import { StorageAccessService } from '../../tokens/services/storage-access.service.js';
import { DesignEventsService } from '../../design/services/design-events.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import { type RunLead, runLeads, withLead } from '../../runs/lib/run-leads.js';
import type { CommentDto, CommentListDto, CommentStatus } from '../dto/comments.dto.js';
import { type CommentMention, FileComment } from '../entities/file-comment.entity.js';
import { THREAD_COMMENTS } from '../lib/comment-prompt.js';
import { cleanAnchor, cleanBody, CommentInputError, isDesignNode, mentionRefs, renderMentions } from '../lib/comment-text.js';
import { type CommentAction, designCommentEvent } from '../lib/design-comment-events.js';
import { CommentRunsService } from './comment-runs.service.js';

/** Threads a list returns at most. */
const MAX_THREADS = 1000;
/** Asked in a comment on a file from somebody's Private that others open too: they would read what the agent finds in the asker's own files. */
const OTHERS_READ_THIS = "Other people can read these comments, and an agent would use your Private to answer. Ask it in a chat instead, with this file attached.";

/** People and agents one comment may mention. */
const MAX_MENTIONS = 20;

/** Who is commenting, and how they see the workspace's files now. */
export interface CommentAccess {
  actor: Actor;
  workspaceId: string;
  /** The agent writing for the person: a run's agent, an MCP client, or an API key outside MCP. */
  agent: ActingAgent | null;
  /** The node as the caller can see it now; null when they can't. May throw StorageError. */
  see(nodeId: string): Promise<StorageNode | null>;
  /** The node at a path as the caller sees it, or null: whether a folder holds design.json. May throw StorageError. */
  resolve(path: string): Promise<StorageNode | null>;
  /** Comments written through the MCP tools: their agent mentions are listed, and start no run. */
  viaMcp?: boolean;
  /** A run kept to one folder (onboarding's company knowledge run) comments on files in it only. */
  writeScope?: () => Promise<string | null>;
  /** A helper comments in its scope only; a lead outside its working helpers' (contracts/agent-swarms.md, "Scope"). */
  writeGuard?: () => Promise<WriteGuard | null>;
}

export interface NewComment {
  body: unknown;
  anchor?: unknown;
  parentId?: string | null;
}

/** Who someone is on a comment: `{ id, name }`, id null once their account is gone. */
const person = (id: string | null, name: string | null) => ({ id, name: name ?? '' });

/** A comment as clients read it. `leads`: the leads of the runs in hand (contracts/design.md, "Comments"). */
export const toCommentDto = (comment: FileComment, leads: ReadonlyMap<string, RunLead> = new Map()): CommentDto => ({
  id: comment.id,
  nodeId: comment.nodeId,
  parentId: comment.parentId ?? null,
  anchor: comment.anchor ?? null,
  body: comment.body,
  author: person(comment.authorUserId, comment.authorName),
  agent: comment.authorAgent ?? null,
  ...withLead({}, comment.runId, leads),
  mentions: comment.mentions ?? [],
  resolvedAt: comment.resolvedAt ?? null,
  resolvedBy: comment.resolvedAt ? person(comment.resolvedByUserId, comment.resolvedByName) : null,
  chatId: comment.chatId ?? null,
  createdAt: comment.createdAt,
  editedAt: comment.editedAt ?? null,
});

/** "Claude Code for Alex Morgan", or "Alex Morgan". */
const authorLabel = (comment: FileComment) => (comment.authorAgent ? `${comment.authorAgent.name} for ${comment.authorName}` : comment.authorName);

/**
 * Comments on files and designs (contracts/design.md, "Comments"). Anyone who can see the file
 * now reads, writes and resolves its comments; authors edit and delete their own. Whether the
 * caller sees the file is the storage service's answer, with a token minted as them (the check
 * the file-reviews module makes), so a task run's comment tools reach its team's folder only.
 * A comment on a design tells its activity stream; a person's comment that mentions an agent
 * starts a chat run with that agent, as a chat message naming it would.
 */
@Injectable()
export class CommentsService {
  private readonly logger = new Logger(CommentsService.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(FileComment) private readonly comments: Repository<FileComment>,
    private readonly access: WorkspaceAccessService,
    private readonly storageAccess: StorageAccessService,
    private readonly storage: StoragePublicClient,
    private readonly designEvents: DesignEventsService,
    private readonly runs: CommentRunsService,
  ) {}

  /**
   * A person's (or API key's) access over REST: their own storage token, minted once per request. A
   * signed-in person's sees their own Private and what others shared with them, as they do in Files;
   * an API key's never does.
   */
  forRequest(actor: Actor, workspaceId: string): CommentAccess {
    let session: Promise<StorageSession> | null = null;
    const open = () =>
      (session ??= this.storageAccess.issue(actor, workspaceId, undefined, isSignedIn(actor) ? { myFiles: 'read' } : {}).then(({ token }) => this.storage.withToken(token)));
    return {
      actor,
      workspaceId,
      agent: actorAgent(actor),
      see: async (nodeId) => (await open()).node(nodeId),
      resolve: async (path) => (await open()).resolve(path),
    };
  }

  /** The workspace of a comment, for `/v1/comments/:commentId`: 404 unless the caller is in it. */
  async workspaceOfComment(actor: Actor, commentId: string): Promise<string> {
    const row = isUuid(commentId) ? await this.comments.findOne({ where: { id: commentId }, select: { id: true, workspaceId: true } }) : null;
    if (!row) throw notFound('Comment not found.');
    await this.access.membership(actor, row.workspaceId).catch(() => {
      throw notFound('Comment not found.');
    });
    return row.workspaceId;
  }

  // --- reading ---------------------------------------------------------------------------------

  /** A file's threads, latest activity first, with the counts of open and resolved ones. */
  async list(access: CommentAccess, nodeId: string, status: CommentStatus = 'open'): Promise<CommentListDto> {
    await this.access.membership(access.actor, access.workspaceId);
    const node = await this.visible(access, nodeId);
    await this.commentable(access, node);
    return this.threads(access.workspaceId, node.id, status);
  }

  /** How many threads on a file are open and resolved (the design checks' comment row). */
  async counts(workspaceId: string, nodeId: string): Promise<{ open: number; resolved: number }> {
    const rows: Array<{ open: number; resolved: number }> = await this.dataSource.query(
      `SELECT count(*) FILTER (WHERE "resolved_at" IS NULL)::int AS "open", count(*) FILTER (WHERE "resolved_at" IS NOT NULL)::int AS "resolved"
       FROM "file_comments" WHERE "workspace_id" = $1 AND "node_id" = $2 AND "parent_id" IS NULL`,
      [workspaceId, nodeId],
    );
    return { open: rows[0]?.open ?? 0, resolved: rows[0]?.resolved ?? 0 };
  }

  /** A comment the caller can see, with its file, and the path the file has now. */
  async get(access: CommentAccess, commentId: string): Promise<{ comment: FileComment; node: StorageNode }> {
    if (!isUuid(commentId)) throw notFound('Comment not found.');
    const comment = await this.comments.findOneBy({ id: commentId, workspaceId: access.workspaceId });
    if (!comment) throw notFound('Comment not found.');
    return { comment, node: await this.visible(access, comment.nodeId, 'Comment not found.') };
  }

  // --- writing ---------------------------------------------------------------------------------

  /**
   * A new comment, or a reply (`parentId`: a reply to a reply goes on its thread's root). A pin
   * (`anchor`) goes on a root comment on a design only. A person's comment that mentions an agent
   * starts a chat run with the first agent it mentions; whatever would stop a chat message naming
   * that agent stops the comment, so nothing is saved.
   */
  async create(access: CommentAccess, nodeId: string, input: NewComment): Promise<CommentDto> {
    await this.access.membership(access.actor, access.workspaceId);
    const node = await this.visible(access, nodeId);
    const design = await this.commentable(access, node);
    await this.writable(access, node);
    const body = checked(() => cleanBody(input.body));
    let root: FileComment | null = null;
    if (input.parentId !== undefined && input.parentId !== null) {
      const parent = isUuid(input.parentId) ? await this.comments.findOneBy({ id: input.parentId, workspaceId: access.workspaceId, nodeId: node.id }) : null;
      if (!parent) throw invalid('parentId must be a comment on this file.');
      root = parent.parentId ? await this.comments.findOneBy({ id: parent.parentId }) : parent;
      if (!root) throw invalid('parentId must be a comment on this file.');
      if (input.anchor !== undefined && input.anchor !== null) throw invalid("Replies have no pin: only the thread's first comment does.");
    }
    const anchor = input.anchor !== undefined && input.anchor !== null ? checked(() => cleanAnchor(input.anchor)) : null;
    if (anchor && !design) throw invalid('Pins go on designs. Leave out anchor to comment on the whole file.');
    const mentions = await this.mentionsOf(access.workspaceId, body);
    // An agent asked in a person's comment answers in a chat run; comments agents write never start one.
    const asked = access.viaMcp ? undefined : mentions.find((mention) => mention.type === 'agent');
    if (asked) {
      if (isPrivateRootId(node.rootId) && (await this.othersOpen(access, node))) throw forbidden(OTHERS_READ_THIS);
      await this.runs.check(access.actor, access.workspaceId, asked.id);
    }

    const saved = await this.dataSource.transaction(async (tx) => {
      const comment = await tx.save(
        tx.create(FileComment, {
          workspaceId: access.workspaceId,
          nodeId: node.id,
          parentId: root?.id ?? null,
          anchor,
          body,
          mentions,
          authorUserId: access.actor.userId,
          authorName: displayName(access.actor),
          authorAgent: access.agent ? { id: access.agent.id, name: access.agent.name } : null,
          // The run whose token wrote it, if any, for its activity line.
          runId: access.actor.run?.id ?? null,
        }),
      );
      if (root) await tx.update(FileComment, { id: root.id }, { activityAt: () => 'now()' });
      return comment;
    });

    if (asked) {
      const thread = root ? await this.threadBefore(root, saved) : [];
      const prompt = {
        personName: displayName(access.actor),
        path: node.path,
        design,
        anchor: root?.anchor ?? anchor,
        body: renderMentions(body, mentions),
        thread,
        threadId: root?.id ?? saved.id,
      };
      const chatId = await this.runs.start(access.actor, access.workspaceId, asked.id, prompt, node.rootId);
      if (chatId) {
        // The comment links to its chat, and the thread to its latest one.
        await this.comments.update({ id: In([saved.id, ...(root ? [root.id] : [])]) }, { chatId });
        saved.chatId = chatId;
      }
    }
    if (design) this.publish(access.workspaceId, node, saved.id, root?.id ?? saved.id, 'created');
    return toCommentDto(saved, await this.leadsOf([saved]));
  }

  /** A reply to a comment (on its thread's root), as the MCP tool `reply_comment` writes it. */
  async reply(access: CommentAccess, commentId: string, body: unknown): Promise<CommentDto> {
    const { comment } = await this.get(access, commentId);
    return this.create(access, comment.nodeId, { body, parentId: comment.id });
  }

  /**
   * Edits a comment (its author only) or resolves and reopens a thread (anyone who can see the
   * file; root comments only). Changing nothing changes nothing.
   */
  async update(access: CommentAccess, commentId: string, input: { body?: unknown; resolved?: boolean }): Promise<CommentDto> {
    await this.access.membership(access.actor, access.workspaceId);
    const { comment, node } = await this.get(access, commentId);
    await this.writable(access, node);
    if (input.body === undefined && input.resolved === undefined) throw invalid('Nothing to change: send body or resolved.');
    const changes: Partial<Record<keyof FileComment, unknown>> = {};
    const actions: CommentAction[] = [];
    if (input.body !== undefined) {
      if (comment.authorUserId !== access.actor.userId) throw forbidden('Only its author can edit a comment.');
      const body = checked(() => cleanBody(input.body));
      if (body !== comment.body) {
        Object.assign(changes, { body, mentions: await this.mentionsOf(access.workspaceId, body), editedAt: () => 'now()' });
        actions.push('edited');
      }
    }
    if (input.resolved !== undefined) {
      if (comment.parentId) throw invalid("Resolve the thread's first comment, not a reply.");
      if (input.resolved && !comment.resolvedAt) {
        Object.assign(changes, { resolvedAt: () => 'now()', resolvedByUserId: access.actor.userId, resolvedByName: displayName(access.actor) });
        actions.push('resolved');
      } else if (!input.resolved && comment.resolvedAt) {
        Object.assign(changes, { resolvedAt: null, resolvedByUserId: null, resolvedByName: null });
        actions.push('reopened');
      }
    }
    if (!actions.length) return toCommentDto(comment, await this.leadsOf([comment]));
    await this.dataSource.transaction(async (tx) => {
      await tx.update(FileComment, { id: comment.id }, { ...changes, ...(comment.parentId ? {} : { activityAt: () => 'now()' }) } as never);
      if (comment.parentId) await tx.update(FileComment, { id: comment.parentId }, { activityAt: () => 'now()' });
    });
    if (await this.isDesign(access, node)) {
      for (const action of actions) this.publish(access.workspaceId, node, comment.id, comment.parentId ?? comment.id, action);
    }
    const updated = await this.comments.findOneByOrFail({ id: comment.id });
    return toCommentDto(updated, await this.leadsOf([updated]));
  }

  /** Deletes a comment (its author only). Deleting a thread's first comment deletes its replies. */
  async remove(access: CommentAccess, commentId: string): Promise<void> {
    await this.access.membership(access.actor, access.workspaceId);
    const { comment, node } = await this.get(access, commentId);
    await this.writable(access, node);
    if (comment.authorUserId !== access.actor.userId) throw forbidden('Only its author can delete a comment.');
    await this.comments.delete({ id: comment.id });
    if (await this.isDesign(access, node)) this.publish(access.workspaceId, node, comment.id, comment.parentId ?? comment.id, 'deleted');
  }

  // --- helpers ---------------------------------------------------------------------------------

  private async threads(workspaceId: string, nodeId: string, status: CommentStatus): Promise<CommentListDto> {
    const resolved = status === 'open' ? { resolvedAt: IsNull() } : status === 'resolved' ? { resolvedAt: Not(IsNull()) } : {};
    const [roots, counts] = await Promise.all([
      this.comments.find({
        where: { workspaceId, nodeId, parentId: IsNull(), ...resolved },
        order: { activityAt: 'DESC', createdAt: 'DESC', id: 'DESC' },
        take: MAX_THREADS,
      }),
      this.counts(workspaceId, nodeId),
    ]);
    const replies = roots.length ? await this.comments.find({ where: { parentId: In(roots.map((root) => root.id)) }, order: { createdAt: 'ASC', id: 'ASC' } }) : [];
    const leads = await this.leadsOf([...roots, ...replies]);
    const byRoot = new Map<string, CommentDto[]>();
    for (const reply of replies) byRoot.set(reply.parentId!, [...(byRoot.get(reply.parentId!) ?? []), toCommentDto(reply, leads)]);
    return { threads: roots.map((root) => ({ root: toCommentDto(root, leads), replies: byRoot.get(root.id) ?? [] })), counts };
  }

  /** The leads of the runs that wrote these comments, in one query: "OpenCode, started by Claude Code for Alex Morgan". */
  private leadsOf(comments: readonly FileComment[]): Promise<Map<string, RunLead>> {
    return runLeads((sql, params) => this.dataSource.query(sql, params), comments.map((comment) => comment.runId));
  }

  /** The thread's comments before `comment`, newest last, for the run's prompt. */
  private async threadBefore(root: FileComment, comment: FileComment): Promise<Array<{ author: string; body: string }>> {
    const replies = await this.comments.find({ where: { parentId: root.id }, order: { createdAt: 'DESC', id: 'DESC' }, take: THREAD_COMMENTS + 1 });
    const earlier = [root, ...replies.reverse()].filter((item) => item.id !== comment.id).slice(-THREAD_COMMENTS);
    return earlier.map((item) => ({ author: authorLabel(item), body: renderMentions(item.body, item.mentions ?? []) }));
  }

  /** The node as the caller sees it now: 404 when it is gone or they can't see it. */
  private async visible(access: CommentAccess, nodeId: string, missing = 'File not found.'): Promise<StorageNode> {
    if (!isUuid(nodeId)) throw notFound(missing);
    let node: StorageNode | null;
    try {
      node = await access.see(nodeId);
    } catch (error) {
      if (!(error instanceof StorageError)) throw error;
      if (error.unavailable) throw storageUnavailable();
      if (error.status !== 403 && error.status !== 404) throw error;
      node = null;
    }
    if (!node) throw notFound(missing);
    return node;
  }

  /**
   * Whether a file in somebody's Private is open to more people than that person: it, or a folder it
   * is in, is shared with someone (contracts/person-shares.md). A caller who has it by a share finds
   * at least their own.
   */
  private async othersOpen(access: CommentAccess, node: StorageNode): Promise<boolean> {
    const ids = [node.id];
    for (let up = node.parentId; up && up !== node.rootId && !ids.includes(up); ) {
      ids.push(up);
      // Past the shared item, its owner's folders aren't the caller's to see.
      up = (await this.visible(access, up).catch((error) => {
        if (error instanceof AppError && error.getStatus() === 404) return null;
        throw error;
      }))?.parentId ?? null;
    }
    const shares: unknown[] = await this.dataSource.query(`SELECT 1 FROM "person_shares" WHERE "workspace_id" = $1 AND "node_id" = ANY($2::uuid[]) LIMIT 1`, [access.workspaceId, ids]);
    return shares.length > 0;
  }

  /** Whether the node is a design (it holds design.json, or is a legacy `.design` folder), as the caller sees it. */
  private isDesign(access: CommentAccess, node: StorageNode): Promise<boolean> {
    return isDesignNode(node, (path) => access.resolve(path).catch(() => null));
  }

  /** Comments go on files and designs. Answers whether the node is a design. */
  private async commentable(access: CommentAccess, node: StorageNode): Promise<boolean> {
    if (node.kind === 'file') return false;
    if (await this.isDesign(access, node)) return true;
    throw invalid('Comments go on files and designs, not on folders.');
  }

  /** A run kept to one folder writes comments on files in that folder only. */
  private async writable(access: CommentAccess, node: StorageNode): Promise<void> {
    const scope = access.writeScope ? await access.writeScope() : null;
    if (scope && !node.path.startsWith(`${scope}/`)) throw forbidden(`This run can only comment on files in ${scope}.`);
    const guard = access.writeGuard ? await access.writeGuard() : null;
    const refusal = guard ? await guardRefusal(guard, node.path, { kind: 'other' }) : null;
    if (refusal) throw forbidden(refusal.message);
  }

  /**
   * The mentions in a body, with names: people must be members of the workspace, agents must be
   * in the agent registry (400 otherwise).
   */
  private async mentionsOf(workspaceId: string, body: string): Promise<CommentMention[]> {
    const refs = mentionRefs(body);
    if (!refs.length) return [];
    if (refs.length > MAX_MENTIONS) throw invalid(`A comment can mention at most ${MAX_MENTIONS} people and agents.`);
    const userIds = refs.filter((ref) => ref.type === 'user' && isUuid(ref.id)).map((ref) => ref.id);
    const rows: Array<{ id: string; name: string | null; email: string }> = userIds.length
      ? await this.dataSource.query(
          `SELECT u."id", u."name", u."email" FROM "workspace_members" m JOIN "users" u ON u."id" = m."user_id"
           WHERE m."workspace_id" = $1 AND m."user_id" = ANY($2::uuid[])`,
          [workspaceId, userIds],
        )
      : [];
    const people = new Map(rows.map((row) => [row.id, displayName({ name: row.name ?? '', email: row.email })]));
    return refs.map((ref) => {
      if (ref.type === 'user') {
        const name = isUuid(ref.id) ? people.get(ref.id) : undefined;
        if (name === undefined) throw invalid(`<@user:${ref.id}> isn't a member of this workspace.`);
        return { ...ref, name };
      }
      const agent = findAgent(ref.id);
      if (!agent) throw invalid(`There is no agent "${ref.id}" to mention.`);
      return { ...ref, name: agent.name };
    });
  }

  /** Tells a design's activity stream about a comment, kept for its replay (call it for designs only). Never fails the request. */
  private publish(workspaceId: string, node: StorageNode, commentId: string, threadId: string, action: CommentAction): void {
    void this.designEvents
      .publish(workspaceId, node.id, designCommentEvent(commentId, threadId, action))
      .catch((error: unknown) => this.logger.warn(`Could not publish a comment event for ${node.id}: ${String(error)}`));
  }
}

/** A comment's input, checked: plain-words problems answer 400. */
function checked<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof CommentInputError) throw invalid(error.message);
    throw error;
  }
}
