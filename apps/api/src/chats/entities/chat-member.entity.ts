import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Member } from '../../members/entities/member.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { Chat } from './chat.entity.js';

export const CHAT_MEMBER_ACCESS = ['view', 'reply'] as const;
/** `view` reads the chat; `reply` also posts in it. */
export type ChatMemberAccess = (typeof CHAT_MEMBER_ACCESS)[number];

/**
 * A person a chat is shared with (contracts/chat-sharing.md). The chat's creator is never a
 * member: they own the chat. Each row hangs on the person's membership of the chat's workspace
 * (`workspace_id`, `user_id`), so it goes with them when they leave the workspace.
 */
@Entity({ name: 'chat_members' })
// The chats shared with a person, for their chat list.
@Index(['userId', 'workspaceId'])
@Check(`"access" IN (${CHAT_MEMBER_ACCESS.map((access) => `'${access}'`).join(', ')})`)
export class ChatMember {
  @PrimaryColumn({ type: 'uuid' })
  chatId: string;
  @ManyToOne(() => Chat, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'chat_id' })
  chat?: Relation<Chat>;

  @PrimaryColumn({ type: 'uuid' })
  userId: string;

  /** The chat's workspace. With `userId`, the person's membership of it. */
  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Member, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
    { name: 'user_id', referencedColumnName: 'userId' },
  ])
  membership?: Relation<Member>;

  @Column({ type: 'text' })
  access: ChatMemberAccess;

  /** Who shared the chat with them (its creator). Null once that person is deleted. */
  @Column({ type: 'uuid', nullable: true })
  addedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'added_by' })
  adder?: Relation<User>;

  @CreateDateColumn({ type: 'timestamptz' })
  addedAt: Date;
}
