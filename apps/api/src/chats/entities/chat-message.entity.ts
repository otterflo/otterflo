import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
} from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Chat } from './chat.entity.js';

export const MESSAGE_ROLES = ['user', 'assistant', 'tool'] as const;
export type MessageRole = (typeof MESSAGE_ROLES)[number];

export interface MessageAttachment {
  nodeId: string;
  /**
   * The share root the file was in when it was attached, so readers who can't open that folder
   * get the attachment hidden (contracts/chat-sharing.md). Missing on messages from before sharing.
   */
  rootId?: string;
}

/** The agent that wrote a message, as in change events: `{ id: "claude-code", name: "Claude Code" }`. */
export interface AgentRef {
  id: string;
  name: string;
}

@Entity({ name: 'chat_messages' })
@Index(['chatId', 'createdAt'])
@Check(`"role" IN (${MESSAGE_ROLES.map((role) => `'${role}'`).join(', ')})`)
export class ChatMessage {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  role: MessageRole;

  @Column({ type: 'text' })
  content: string;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  attachments: MessageAttachment[];

  /** The author's display name when the message was written. */
  @Column({ type: 'text' })
  authorName: string;

  /** Set when an agent wrote the message for the person. */
  @Column({ type: 'jsonb', nullable: true })
  authorAgent: AgentRef | null;

  /**
   * For an agent's message: the share roots its run had used before it. A reader who can't open
   * one of them gets the message hidden (contracts/chat-sharing.md). Null for a person's message.
   */
  @Column({ type: 'uuid', array: true, nullable: true })
  sourceRoots: string[] | null;

  /** The run this message started (a person's message) or came from (an agent's). */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  runId: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'uuid' })
  chatId: string;
  @ManyToOne(() => Chat, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'chat_id' })
  chat?: Relation<Chat>;

  /** The person the message is from (or for, when an agent wrote it). */
  @Column({ type: 'uuid', nullable: true })
  authorUserId: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'author_user_id' })
  author?: Relation<User>;
}
