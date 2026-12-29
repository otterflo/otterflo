import { Injectable, Logger } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';
import { isSignedIn } from '../../auth/lib/looser.js';
import { isPrivateRootId } from '../../chats/lib/chat-files.js';
import { ChatsService } from '../../chats/services/chats.service.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { commentChatTitle, commentPrompt, type CommentPromptInput } from '../lib/comment-prompt.js';

/**
 * Asking an agent from a comment (contracts/design.md, "Comments"): a new chat for the person who
 * commented, with the comment's prompt as their message, answered by the agent. It goes through
 * the chats service as a message naming the agent does, so every rule a chat run follows (the
 * agent being on, the workspace's highest mode, role caps, budgets, approvals) holds.
 */
@Injectable()
export class CommentRunsService {
  private readonly logger = new Logger(CommentRunsService.name);

  constructor(
    private readonly runs: RunsService,
    private readonly chats: ChatsService,
  ) {}

  /**
   * Throws what a chat message naming this agent would before anything is saved: an agent this
   * server can't start or the workspace turned off, a spent budget, an unpriced model.
   */
  async check(actor: Actor, workspaceId: string, agentId: string): Promise<void> {
    await this.runs.prepare({ workspaceId, kind: 'chat', startedBy: actor, instruction: 'A comment asks the agent for a change.', agent: agentId });
  }

  /**
   * Starts the run in a new chat, and returns the chat's id. A start that fails after the check
   * (Redis down: the run fails at once and says so in the chat) still returns the chat; the
   * comment is saved already, so it isn't taken back. The message quotes the file's comments, so
   * it is kept with the folder the file is in (`rootId`): once the chat is shared, who can't open
   * that folder doesn't read it (contracts/chat-sharing.md, "Hidden parts").
   *
   * In the person's own Private, and for a file somebody shared with them, the run may read there, as
   * when they attach that file to a message (contracts/product-api.md, "Runs and My files"): without
   * it the agent would be asked about a file it can't find.
   */
  async start(actor: Actor, workspaceId: string, agentId: string, prompt: CommentPromptInput, rootId: string): Promise<string | null> {
    let chatId: string | null = null;
    const reads = isPrivateRootId(rootId) && isSignedIn(actor) ? { myFiles: true } : {};
    try {
      chatId = (await this.chats.create(actor, workspaceId, { title: commentChatTitle(prompt.path) })).id;
      await this.chats.postMessage(actor, chatId, { content: commentPrompt(prompt), agent: { id: agentId, ...reads } }, { tellsOfRoots: [rootId] });
    } catch (error) {
      this.logger.warn(`The run asked for in a comment on ${prompt.path} didn't start: ${error instanceof Error ? error.message : String(error)}`);
    }
    return chatId;
  }
}
