import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, Unique } from 'typeorm';
import { ChatMessage } from '../../chats/entities/chat-message.entity.js';
import { Chat } from '../../chats/entities/chat.entity.js';
import { TaskComment } from '../../tasks/entities/task-comment.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/** What a row indexes (contracts/search.md, "Index"). */
export const DOCUMENT_KINDS = ['file', 'task', 'comment', 'chat', 'message', 'run'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

/**
 * How a file row's text stands for grep (contracts/search.md, "grep_files and the index"):
 * `exact`, the text grep reads, so the trigram index can rule the file out; `skip`, a file grep
 * never reads (binary, too large); `check`, grep must read it to know.
 */
export const GREP_STATES = ['exact', 'skip', 'check'] as const;
export type GrepState = (typeof GREP_STATES)[number];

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
@Check(`"grep_state" IN (${GREP_STATES.map((state) => `'${state}'`).join(', ')})`)
// GIN, created by the migration.
@Index('idx_search_documents_tsv', { synchronize: false })
// GIN trigrams over the exact rows' text, and the rows grep must read: created by the migration.
@Index('idx_search_documents_grep', { synchronize: false })
@Index('idx_search_documents_grep_check', { synchronize: false })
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

  /** Files and tasks: how the text stands for grep. Null for other kinds, and until a file is read again. */
  @Column({ type: 'text', nullable: true })
  grepState: GrepState | null;

  /** Text grep reads just before this part that the part doesn't hold (the end of the part before). */
  @Column({ type: 'text', default: '' })
  grepBefore: string;

  /** Text grep reads after the last part that it doesn't hold (a task file's trailing space). */
  @Column({ type: 'text', default: '' })
  grepAfter: string;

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
