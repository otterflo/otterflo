import { Injectable } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import type { DataSource, Repository } from 'typeorm';
import { AgentSettingsService } from '../../agent-settings/services/agent-settings.service.js';
import { type Actor, actorAgent, displayName } from '../../auth/lib/actor.js';
import { conflict, invalid, notFound } from '../../common/lib/errors.js';
import { isUuid } from '../../common/lib/ids.js';
import type { Run } from '../../runs/entities/run.entity.js';
import { RunsService } from '../../runs/services/runs.service.js';
import { WorkspaceAccessService } from '../../workspaces/services/workspace-access.service.js';
import type { ChatDto, CreateMessageDto, ListMessagesQueryDto, MessageDto } from '../dto/chats.dto.js';
import { ChatMessage } from '../entities/chat-message.entity.js';
import { Chat } from '../entities/chat.entity.js';

/** Messages a page has when `before` comes without `limit`. */
const MESSAGES_PAGE = 50;

const toChatDto = (chat: Chat, activeRun: ChatDto['activeRun'] = null): ChatDto => ({
  id: chat.id,
  workspaceId: chat.workspaceId,
  title: chat.title,
  createdBy: chat.createdBy,
  agentId: chat.agentId,
  createdAt: chat.createdAt,
  updatedAt: chat.updatedAt,
  activeRun,
});

const toMessageDto = (message: ChatMessage): MessageDto => ({
  id: message.id,
  chatId: message.chatId,
  role: message.role,
  content: message.content,
  attachments: message.attachments ?? [],
  author: { userId: message.authorUserId, agent: message.authorAgent, name: message.authorName },
  runId: message.runId ?? null,
  createdAt: message.createdAt,
});

/**
 * Chats and their messages. A message starts an agent run when it names an agent, or when the
 * chat (or else the workspace) has one; the agent's replies are saved as the run goes.
 */
@Injectable()
export class ChatsService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(Chat) private readonly chats: Repository<Chat>,
    @InjectRepository(ChatMessage) private readonly messages: Repository<ChatMessage>,
    private readonly access: WorkspaceAccessService,
    private readonly runs: RunsService,
    private readonly agentSettings: AgentSettingsService,
  ) {}

  /** The caller's chats in a workspace, most recently active first. */
  async list(actor: Actor, workspaceId: string): Promise<ChatDto[]> {
    await this.access.membership(actor, workspaceId);
    const chats = await this.chats.find({
      where: { workspaceId, createdBy: actor.userId },
      order: { updatedAt: 'DESC', createdAt: 'DESC' },
      take: 500,
    });
    const active = await this.runs.activeInChats(chats.map((chat) => chat.id));
    return chats.map((chat) => toChatDto(chat, active.get(chat.id) ?? null));
  }

  async create(actor: Actor, workspaceId: string, title?: string): Promise<ChatDto> {
    await this.access.membership(actor, workspaceId);
    const chat = await this.chats.save(this.chats.create({ workspaceId, createdBy: actor.userId, title: title ?? null }));
    return toChatDto(chat);
  }

  async get(actor: Actor, chatId: string): Promise<ChatDto> {
    const chat = await this.find(actor, chatId);
    const active = await this.runs.activeInChats([chat.id]);
    return toChatDto(chat, active.get(chat.id) ?? null);
  }

  /**
   * A chat's messages, oldest first: all of them, or with `limit` the newest ones, and with
   * `before` the ones before that message (50 unless `limit` says otherwise).
   */
  async listMessages(actor: Actor, chatId: string, query: ListMessagesQueryDto = {}): Promise<MessageDto[]> {
    const chat = await this.find(actor, chatId);
    if (query.before === undefined && query.limit === undefined) {
      const messages = await this.messages.find({ where: { chatId: chat.id }, order: { createdAt: 'ASC', id: 'ASC' } });
      return messages.map(toMessageDto);
    }
    const page = this.messages
      .createQueryBuilder('m')
      .where('m.chatId = :chatId', { chatId: chat.id })
      .orderBy('m.createdAt', 'DESC')
      .addOrderBy('m.id', 'DESC')
      .limit(query.limit ?? MESSAGES_PAGE);
    if (query.before !== undefined) {
      if (!(await this.messages.existsBy({ id: query.before, chatId: chat.id }))) throw invalid('before must be the id of a message in this chat.');
      // Compared in the database, at its full timestamp precision.
      page.andWhere('(m.created_at, m.id) < (SELECT b.created_at, b.id FROM chat_messages b WHERE b.id = :before)', { before: query.before });
    }
    return (await page.getMany()).reverse().map(toMessageDto);
  }

  /**
   * Adds a message from the caller and moves the chat's `updatedAt` forward. When an agent
   * answers in this chat (named in the message, the chat's agent, or the workspace's default),
   * it also starts a run; the message's `runId` names it. One run at a time per chat.
   */
  async postMessage(actor: Actor, chatId: string, input: CreateMessageDto): Promise<MessageDto> {
    const chat = await this.find(actor, chatId);
    const agentId =
      input.agent?.id ?? chat.agentId ?? (await this.agentSettings.resolved(chat.workspaceId)).defaultAgent ?? null;
    const { message, run } = await this.dataSource.transaction(async (tx) => {
      let run: Run | null = null;
      if (agentId) {
        // Two messages sent at once take turns here, so only one starts a run.
        await tx.findOne(Chat, { where: { id: chat.id }, lock: { mode: 'pessimistic_write' } });
        if (await this.runs.activeInChat(chat.id, tx)) {
          throw conflict('The agent is still working on the last message. Wait for it to finish, or stop it.');
        }
      }
      const saved = await tx.save(
        tx.create(ChatMessage, {
          chatId: chat.id,
          role: 'user',
          content: input.content,
          attachments: (input.attachments ?? []).map(({ nodeId }) => ({ nodeId })),
          authorUserId: actor.userId,
          authorName: displayName(actor),
          authorAgent: actorAgent(actor),
        }),
      );
      if (agentId) {
        run = await this.runs.create(
          {
            workspaceId: chat.workspaceId,
            kind: 'chat',
            startedBy: actor,
            instruction: input.content,
            agent: agentId,
            model: input.agent?.model ?? null,
            chatId: chat.id,
            messageId: saved.id,
          },
          tx,
        );
        saved.runId = run.id;
        await tx.update(ChatMessage, { id: saved.id }, { runId: run.id });
      }
      // The database clock, like the timestamps it compares with. A named agent becomes the chat's.
      await tx.update(Chat, { id: chat.id }, { updatedAt: () => 'now()', ...(input.agent ? { agentId: input.agent.id } : {}) });
      return { message: saved, run };
    });
    if (run) await this.runs.enqueue(run);
    return toMessageDto(message);
  }

  /** A chat the caller started, in a workspace they still belong to (404 otherwise). */
  private async find(actor: Actor, chatId: string): Promise<Chat> {
    const chat = isUuid(chatId) ? await this.chats.findOneBy({ id: chatId, createdBy: actor.userId }) : null;
    if (!chat) throw notFound('Chat not found.');
    await this.access.membership(actor, chat.workspaceId).catch(() => {
      throw notFound('Chat not found.');
    });
    return chat;
  }
}
