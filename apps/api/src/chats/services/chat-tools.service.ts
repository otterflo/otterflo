import { Injectable } from '@nestjs/common';
import type { Actor } from '../../auth/lib/actor.js';
import { linksFrom, type WorkspaceLinksSource } from '../../common/lib/app-links.js';
import { forbidden, invalid } from '../../common/lib/errors.js';
import { type CardText, deleteChatCard } from '../../mcp/lib/approval-text.js';
import { markChanges } from '../lib/chat-marks.js';
import { type ChatToolset, READ_CHAT_LIMIT } from '../lib/chat-tools.js';
import type { ChatDto, MessageDto } from '../dto/chats.dto.js';
import { ChatsService } from './chats.service.js';

/**
 * The chat tools for one MCP request (src/chats/lib/chat-tools.ts): the chats routes, as the person
 * an API key or a sign-in acts for, so the tools see and change exactly what the person could in
 * the app (contracts/product-api.md, "Pin, archive and delete", "MCP"). Never for a run token.
 */
@Injectable()
export class ChatToolsService {
  constructor(private readonly chats: ChatsService) {}

  /**
   * delete_chat's card (contracts/product-api.md, "Pin, archive and delete"): which chat, by its
   * title or its creator, and how many people it is shared with. `refused` when there is nothing
   * to ask the person, as the call is refused anyway (no such chat, or one they may not delete):
   * the call answers that itself.
   */
  async deleteCard(actor: Actor, agentName: string, chatId: unknown): Promise<CardText | 'refused'> {
    const facts = typeof chatId === 'string' ? await this.chats.deleteFacts(actor, chatId) : null;
    return facts?.canDelete ? deleteChatCard(agentName, facts) : 'refused';
  }

  for(actor: Actor, links: WorkspaceLinksSource): ChatToolset {
    if (actor.run) throw forbidden("The chat tools are for an agent working with a person's key or sign-in, not for runs.");
    const workspaceId = actor.apiKey!.workspaceId;
    const shown = async (chat: ChatDto) => {
      const url = (await linksFrom(links))?.chat(chat) ?? null;
      return {
        id: chat.id,
        title: chat.title ?? 'New chat',
        ...(url ? { url } : {}),
        access: chat.access,
        pinned: chat.pinned,
        archived: chat.archived,
        working: chat.activeRun?.status ?? null,
        updatedAt: chat.updatedAt,
      };
    };
    return {
      list: async ({ archived }) => {
        const chats = await this.chats.list(actor, workspaceId, { archived: archived === true });
        return { chats: await Promise.all(chats.map(shown)) };
      },
      read: async ({ chatId, before, limit }) => {
        const chat = await this.chats.get(actor, chatId);
        const page = await this.chats.listMessages(actor, chatId, { before, limit: limit ?? READ_CHAT_LIMIT.default });
        const { url } = await shown(chat);
        return {
          chat: { id: chat.id, title: chat.title ?? 'New chat', ...(url ? { url } : {}), access: chat.access },
          messages: page.messages.map(toolMessage),
          hasMore: page.hasMore,
        };
      },
      update: async ({ chatId, pinned, archived }) => {
        if (pinned === true && archived === true) throw invalid('A chat is pinned or archived, not both.');
        const changes = markChanges({ pinned, archived });
        if (!changes.length) throw invalid('Send pinned, archived or both.');
        let chat: ChatDto | null = null;
        for (const change of changes) chat = await this.chats[change](actor, chatId);
        return shown(chat!);
      },
      remove: async ({ chatId }) => {
        const chat = await this.chats.get(actor, chatId).catch(() => null);
        await this.chats.delete(actor, chatId);
        return { deleted: true, chatId, ...(chat ? { title: chat.title ?? 'New chat' } : {}) };
      },
    };
  }
}

/** A message as read_chat gives it: what the person sees, without the fields only the app uses. */
function toolMessage(message: MessageDto) {
  return {
    id: message.id,
    role: message.role,
    author: { name: message.author.name, agent: message.author.agent?.name ?? null },
    content: message.content,
    ...(message.hidden ? { hidden: true, sources: message.sources ?? [], dataSources: message.dataSources ?? [], ...(message.plugins ? { plugins: message.plugins } : {}) } : {}),
    attachments: message.attachments,
    // What the message is about, as its reader sees it (contracts/product-api.md, "What a message is about").
    ...(message.about ? { about: message.about } : {}),
    runId: message.runId,
    createdAt: message.createdAt,
  };
}
