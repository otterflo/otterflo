import type { WriteGuard } from '../../mcp/lib/workspace-files.js';
import { Injectable } from '@nestjs/common';
import type { ParsedChild, ParsedNode } from '@otterflo/design';
import type { Actor } from '../../auth/lib/actor.js';
import { DesignError } from '../../design/lib/design-files.js';
import { DesignFilesService } from '../../design/services/design-files.service.js';
import { normalizePath, ToolError } from '../../mcp/lib/paths.js';
import { StorageError } from '../../storage/lib/storage-http.js';
import type { StorageNode } from '../../storage/lib/storage.types.js';
import type { StorageSession } from '../../storage/services/storage-public.client.js';
import type { ActingAgent } from '../../tokens/lib/access-token.js';
import type { CommentDto, CommentListDto } from '../dto/comments.dto.js';
import type { CommentToolset } from '../lib/comment-tools.js';
import { isDesignNode } from '../lib/comment-text.js';
import { type CommentAccess, CommentsService } from './comments.service.js';

/** Who the tools act for, and how they reach the workspace's files in this MCP request. */
export interface CommentToolsContext {
  actor: Actor;
  agent: ActingAgent;
  workspaceId: string;
  /** The person's storage session: a task run's reaches its team's folder only, like its file tools. */
  storage: () => Promise<StorageSession>;
  /** The folder a run is kept to (onboarding's company knowledge run), or null. */
  writeScope?: () => Promise<string | null>;
  /** A helper's scope and a lead's held paths (contracts/agent-swarms.md, "Scope"). */
  writeGuard?: () => Promise<WriteGuard | null>;
}

/** Whether an element with this oid is in the tree. */
function holds(node: ParsedNode, oid: string): boolean {
  return node.oid === oid || node.children.some((child: ParsedChild) => child.type === 'element' && holds(child, oid));
}

/** A comment as an agent reads it: who wrote it, the text, and the mentions. */
function forAgent(comment: CommentDto) {
  return {
    id: comment.id,
    by: comment.agent ? `${comment.agent.name} for ${comment.author.name}` : comment.author.name,
    text: comment.body,
    ...(comment.mentions.length ? { mentions: comment.mentions.map((m) => ({ mention: `<@${m.type}:${m.id}>`, name: m.name })) } : {}),
    createdAt: comment.createdAt,
    ...(comment.editedAt ? { editedAt: comment.editedAt } : {}),
  };
}

function threadsForAgent(list: CommentListDto) {
  return {
    threads: list.threads.map(({ root, replies }) => ({
      ...forAgent(root),
      status: root.resolvedAt ? 'resolved' : 'open',
      pin: root.anchor ? { artboard: root.anchor.artboard, ...(root.anchor.oid ? { oid: root.anchor.oid } : {}) } : null,
      ...(root.resolvedBy ? { resolvedBy: root.resolvedBy.name } : {}),
      replies: replies.map(forAgent),
    })),
    counts: list.counts,
  };
}

/** The MCP comment tools, as the run's person (or the key's owner) and the agent. */
@Injectable()
export class CommentToolsService {
  constructor(
    private readonly comments: CommentsService,
    private readonly designs: DesignFilesService,
  ) {}

  for(context: CommentToolsContext): CommentToolset {
    const access: CommentAccess = {
      actor: context.actor,
      workspaceId: context.workspaceId,
      agent: context.agent,
      viaMcp: true,
      see: async (nodeId) => (await context.storage()).node(nodeId),
      resolve: async (path) => (await context.storage()).resolve(path),
      ...(context.writeScope ? { writeScope: context.writeScope } : {}),
      ...(context.writeGuard ? { writeGuard: context.writeGuard } : {}),
    };
    /** The node at a path, as the person sees it. */
    const nodeAt = async (given: string): Promise<StorageNode> => {
      const path = normalizePath(given);
      let node: StorageNode | null;
      try {
        node = await (await context.storage()).resolve(path);
      } catch (error) {
        if (!(error instanceof StorageError)) throw error;
        if (error.unavailable) throw new ToolError('The storage service is unavailable. Try again in a moment.');
        if (error.status !== 403 && error.status !== 404) throw new ToolError(`${path}: ${error.message}`);
        node = null;
      }
      if (!node) throw new ToolError(`Nothing at ${path} that you can see. Use list_files to find designs and files.`);
      return node;
    };
    /** A pin: the artboard by id, or by name when only one has it, and a layer that is in it. */
    const pinOn = async (node: StorageNode, artboard: string, oid: string | undefined) => {
      try {
        const files = this.designs.forSession(await context.storage());
        const listing = await files.list(await files.resolve(node.id));
        const found = await files.findArtboard(listing, artboard);
        if (oid && !holds(found.tree.root, oid)) throw new ToolError(`No layer ${oid} in the artboard ${found.tree.name ?? found.id}. design_get_layers lists its layers.`);
        return { artboard: found.id, ...(oid ? { oid } : {}), x: 0, y: 0 };
      } catch (error) {
        if (error instanceof DesignError) throw new ToolError(error.message);
        throw error;
      }
    };
    return {
      list: async (input) => threadsForAgent(await this.comments.list(access, (await nodeAt(input.path)).id, input.status ?? 'open')),
      add: async (input) => {
        const node = await nodeAt(input.path);
        if (input.oid && !input.artboard) throw new ToolError('Give the artboard the layer is in, with oid.');
        if (input.artboard && !(await isDesignNode(node, (path) => access.resolve(path).catch(() => null)))) {
          throw new ToolError('Pins go on designs. Leave out artboard to comment on the whole file.');
        }
        const anchor = input.artboard ? await pinOn(node, input.artboard, input.oid) : undefined;
        return { comment: forAgent(await this.comments.create(access, node.id, { body: input.text, anchor })) };
      },
      reply: async (input) => ({ comment: forAgent(await this.comments.reply(access, input.comment, input.text)) }),
      resolve: async (input) => {
        // A reply's id resolves its thread.
        const { comment } = await this.comments.get(access, input.comment);
        const resolved = await this.comments.update(access, comment.parentId ?? comment.id, { resolved: true });
        return { resolved: resolved.resolvedAt !== null, thread: resolved.id };
      },
    };
  }
}
