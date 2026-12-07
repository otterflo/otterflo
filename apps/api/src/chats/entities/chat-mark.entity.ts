import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Member } from '../../members/entities/member.entity.js';
import { Chat } from './chat.entity.js';

/**
 * One person's own marks on a chat they read (contracts/product-api.md, "Pin, archive and
 * delete"): pinned to the top of their lists, or archived out of them, never both. Nobody else
 * sees them. Each row hangs on the person's membership of the chat's workspace, as a chat member's
 * does, so it goes when they leave; taking them off the chat deletes it too. A row with neither
 * mark is deleted.
 */
@Entity({ name: 'chat_marks' })
// A person's pins and archives in a workspace, for their lists and the pin limit.
@Index(['userId', 'workspaceId'])
// Pinned or archived, never both.
@Check('chk_chat_marks_pinned_or_archived', '"pinned_at" IS NULL OR "archived_at" IS NULL')
export class ChatMark {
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

  /** When they pinned it; null when it isn't pinned. Their pinned chats come newest pin first. */
  @Column({ type: 'timestamptz', nullable: true })
  pinnedAt: Date | null;

  /** When they archived it; null when it isn't archived. */
  @Column({ type: 'timestamptz', nullable: true })
  archivedAt: Date | null;
}
