import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, type Repository } from 'typeorm';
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
   * Everyone in a chat that other people are in: its creator and its members, whoever is still in
   * its workspace. Empty when nobody else is in it, and for a deleted chat.
   */
  async peopleOf(chatId: string): Promise<string[]> {
    const rows: Array<{ user_id: string }> = await this.members.query(
      `SELECT m."user_id" FROM "chats" c JOIN "chat_members" m ON m."chat_id" = c."id" WHERE c."id" = $1 AND c."deleted_at" IS NULL
       UNION
       SELECT w."user_id" FROM "chats" c JOIN "workspace_members" w ON w."workspace_id" = c."workspace_id" AND w."user_id" = c."created_by"
       WHERE c."id" = $1 AND c."deleted_at" IS NULL AND EXISTS (SELECT 1 FROM "chat_members" m WHERE m."chat_id" = c."id")`,
      [chatId],
    );
    return rows.map((row) => row.user_id);
  }

  /**
   * A chat by id with a person's access to it, or null when there is no such chat. A deleted chat
   * is no chat (contracts/product-api.md, "Pin, archive and delete"): every chat route answers 404.
   */
  async find(chatId: string, userId: string): Promise<{ chat: Chat; access: ChatAccess | null } | null> {
    const chat = isUuid(chatId) ? await this.chats.findOneBy({ id: chatId, deletedAt: IsNull() }) : null;
    return chat ? { chat, access: await this.accessOf(chat, userId) } : null;
  }
}
