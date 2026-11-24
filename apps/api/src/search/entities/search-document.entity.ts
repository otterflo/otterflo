import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, Unique } from 'typeorm';
import { ChatMessage } from '../../chats/entities/chat-message.entity.js';
import { Chat } from '../../chats/entities/chat.entity.js';
import { TaskComment } from '../../tasks/entities/task-comment.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/** What a row indexes (contracts/search.md, "Index"). */
export const DOCUMENT_KINDS = ['file', 'task', 'comment', 'chat', 'message'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

/**
 * One part of something search finds: a file, a task file, a task comment, a chat's title or a
 * chat message. Long text is cut into parts; each part carries its thing's title and path, so
 * every word of a query must match within one part. Permissions are worked out when a person
 * searches, from `root_id` (files, tasks), the task ID's team folder (comments) or the chat.
 */
@Entity({ name: 'search_documents' })
@Unique(['kind', 'sourceId', 'part'])
@Check(`"kind" IN (${DOCUMENT_KINDS.map((kind) => `'${kind}'`).join(', ')})`)
@Index(['workspaceId', 'kind'])
@Index(['nodeId'])
@Index(['workspaceId', 'taskId'])
@Index(['chatId'])
@Index(['messageId'])
@Index(['commentId'])
// GIN, created by the migration.
@Index('idx_search_documents_tsv', { synchronize: false })
export class SearchDocument {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'text' })
  kind: DocumentKind;

  /** The node id (files, tasks), the chat, message or comment id. */
  @Column({ type: 'text' })
  sourceId: string;

  /** Which part of the text, from 0. */
  @Column({ type: 'integer', default: 0 })
  part: number;

  /** The file's node in the storage service (files, tasks). */
  @Column({ type: 'uuid', nullable: true })
  nodeId: string | null;

  /** The share root the file is in (files, tasks). */
  @Column({ type: 'uuid', nullable: true })
  rootId: string | null;

  @Column({ type: 'uuid', nullable: true })
  chatId: string | null;
  @ManyToOne(() => Chat, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'chat_id' })
  chat?: Relation<Chat>;

  @Column({ type: 'uuid', nullable: true })
  messageId: string | null;
  @ManyToOne(() => ChatMessage, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'message_id' })
  message?: Relation<ChatMessage>;

  @Column({ type: 'uuid', nullable: true })
  commentId: string | null;
  @ManyToOne(() => TaskComment, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'comment_id' })
  comment?: Relation<TaskComment>;

  /** The readable task ID (`MKT-12`): a task file's own, or the task a comment is on. */
  @Column({ type: 'text', nullable: true })
  taskId: string | null;

  /** The file's name, the task's or chat's title. */
  @Column({ type: 'text', default: '' })
  title: string;

  @Column({ type: 'text', nullable: true })
  path: string | null;

  /** This part's text. */
  @Column({ type: 'text', default: '' })
  body: string;

  @Column({ type: 'tsvector' })
  tsv: string;

  /** The file version indexed (files, tasks). */
  @Column({ type: 'integer', nullable: true })
  version: number | null;

  /** The last change event the row took (files, tasks); null from a backfill. */
  @Column({ type: 'bigint', nullable: true })
  eventSeq: string | null;

  @Column({ type: 'timestamptz' })
  updatedAt: Date;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  indexedAt: Date;
}
