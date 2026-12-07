import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { Chat } from '../../chats/entities/chat.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/** Where a root comment is pinned on a design (contracts/design.md, "Comments"). */
export interface CommentAnchor {
  /** The artboard's id (8 characters). */
  artboard: string;
  /** The layer's id (6 characters), when the pin is on a layer. */
  oid?: string;
  /** The pin's position in px, from the layer's top-left corner (the artboard's without `oid`). */
  x: number;
  y: number;
}

/** Someone a comment mentions: `<@user:ID>` or `<@agent:ID>` in its body. */
export interface CommentMention {
  type: 'user' | 'agent';
  id: string;
  name: string;
}

/**
 * A comment on a file in Files, or on a design (a folder holding design.json). A root comment starts a
 * thread, and may be pinned (`anchor`); replies have a `parentId` and no pin. The file itself
 * lives in the storage service.
 */
@Entity({ name: 'file_comments' })
@Index(['workspaceId', 'nodeId', 'activityAt'])
@Index(['parentId', 'createdAt'])
export class FileComment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** The file or design, in the storage service. */
  @Column({ type: 'uuid' })
  nodeId: string;

  /** The thread's root comment, for a reply. Deleting the root deletes its replies. */
  @Column({ type: 'uuid', nullable: true })
  parentId: string | null;
  @ManyToOne(() => FileComment, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'parent_id' })
  parent?: Relation<FileComment>;

  /** The pin: root comments on a design only. Null for a comment on the whole file. */
  @Column({ type: 'jsonb', nullable: true })
  anchor: CommentAnchor | null;

  /** Plain text, with mentions written `<@user:ID>` and `<@agent:ID>`. */
  @Column({ type: 'text' })
  body: string;

  /** The people and agents the body mentions, in order, each once. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  mentions: CommentMention[];

  @Column({ type: 'uuid', nullable: true })
  authorUserId: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'author_user_id' })
  author?: Relation<User>;

  /** The author's display name when the comment was written. */
  @Column({ type: 'text' })
  authorName: string;

  /** Set when an agent wrote the comment for the person. */
  @Column({ type: 'jsonb', nullable: true })
  authorAgent: { id: string; name: string } | null;

  /**
   * The run whose token wrote it (contracts/design.md, "Comments"), so screens can say which run
   * started its agent. Null for people's, API keys', connected agents' and older comments.
   */
  @Column({ type: 'uuid', nullable: true })
  runId: string | null;

  /** Root comments: when the thread was resolved, and by whom. */
  @Column({ type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;

  @Column({ type: 'uuid', nullable: true })
  resolvedByUserId: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'resolved_by_user_id' })
  resolvedBy?: Relation<User>;

  @Column({ type: 'text', nullable: true })
  resolvedByName: string | null;

  /** Root comments: the chat the thread's latest agent mention started. */
  @Column({ type: 'uuid', nullable: true })
  chatId: string | null;
  @ManyToOne(() => Chat, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'chat_id' })
  chat?: Relation<Chat>;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  editedAt: Date | null;

  /** Root comments: the thread's latest activity (a reply, an edit, resolving), for "latest activity first". */
  @Column({ type: 'timestamptz', default: () => 'now()' })
  activityAt: Date;
}
