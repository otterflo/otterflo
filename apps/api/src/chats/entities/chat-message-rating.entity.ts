import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, UpdateDateColumn, type Relation } from 'typeorm';
import { Member } from '../../members/entities/member.entity.js';
import { MESSAGE_RATINGS, type MessageRating } from '../lib/message-ratings.js';
import { ChatMessage } from './chat-message.entity.js';
import { Chat } from './chat.entity.js';

/**
 * One person's Good answer or Bad answer on an agent's answer in a chat they read
 * (contracts/product-api.md, "Rating an answer"): one per person per message, and only theirs to
 * see. Each row hangs on the person's membership of the chat's workspace, as a chat mark does, so
 * it goes when they leave; it goes with its message, and deleting the chat deletes it.
 */
@Entity({ name: 'chat_message_ratings' })
// A chat's ratings, for deleting them with the chat.
@Index(['chatId'])
@Check(`"value" IN (${MESSAGE_RATINGS.map((value) => `'${value}'`).join(', ')})`)
export class ChatMessageRating {
  @PrimaryColumn({ type: 'uuid' })
  messageId: string;
  @ManyToOne(() => ChatMessage, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'message_id' })
  message?: Relation<ChatMessage>;

  @PrimaryColumn({ type: 'uuid' })
  userId: string;

  @Column({ type: 'uuid' })
  chatId: string;
  @ManyToOne(() => Chat, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'chat_id' })
  chat?: Relation<Chat>;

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
  value: MessageRating;

  /** When they last rated it. */
  @UpdateDateColumn({ type: 'timestamptz' })
  ratedAt: Date;
}
