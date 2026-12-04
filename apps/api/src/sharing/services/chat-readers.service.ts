import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Not, type Repository } from 'typeorm';
import { isUuid } from '../../common/lib/ids.js';
import { ChatMember, type ChatMemberAccess } from '../../chats/entities/chat-member.entity.js';
import { Chat } from '../../chats/entities/chat.entity.js';

/** A person's access to a chat: its creator owns it; members view it or also reply. */
export type ChatAccess = 'owner' | ChatMemberAccess;

/**
 * Who reads a chat (contracts/chat-sharing.md): its creator, and the members it is shared with.
 * Membership of the chat's workspace is the caller's own check: a member row goes when its
 * person leaves the workspace, but a chat's creator can leave and still be its creator.
 */
@Injectable()
export class ChatReadersService {
  constructor(
    @InjectRepository(Chat) private readonly chats: Repository<Chat>,
    @InjectRepository(ChatMember) private readonly members: Repository<ChatMember>,
  ) {}

  /** A person's access to a chat, or null when it isn't shared with them. */
  async accessOf(chat: Pick<Chat, 'id' | 'createdBy'>, userId: string): Promise<ChatAccess | null> {
    if (chat.createdBy === userId) return 'owner';
    if (!isUuid(userId)) return null;
    const member = await this.members.findOne({ where: { chatId: chat.id, userId }, select: { access: true } });
    return member?.access ?? null;
  }

  /**
   * A chat by id with a person's access to it, or null when there is no such chat. A deleted chat
   * is no chat (contracts/product-api.md, "Pin, archive and delete"): every chat route answers 404.
   */
  async find(chatId: string, userId: string): Promise<{ chat: Chat; access: ChatAccess | null } | null> {
    const chat = isUuid(chatId) ? await this.chats.findOneBy({ id: chatId, deletedAt: IsNull() }) : null;
    return chat ? { chat, access: await this.accessOf(chat, userId) } : null;
  }

  /** Of these chats, the ones deleted for everyone. */
  async deletedOf(chatIds: readonly (string | null | undefined)[]): Promise<Set<string>> {
    const ids = [...new Set(chatIds.filter((id): id is string => !!id && isUuid(id)))];
    if (!ids.length) return new Set();
    const rows = await this.chats.find({ where: { id: In(ids), deletedAt: Not(IsNull()) }, select: { id: true } });
    return new Set(rows.map((row) => row.id));
  }
}
