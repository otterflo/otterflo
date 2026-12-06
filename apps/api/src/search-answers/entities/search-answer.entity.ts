import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Chat } from '../../chats/entities/chat.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

export const ANSWER_STATUSES = ['answering', 'finished', 'failed', 'canceled'] as const;
export type AnswerStatus = (typeof ANSWER_STATUSES)[number];

/**
 * One answer in Search (contracts/search.md, "What is kept"): who asked, what it cost and how it
 * ended, charged through the ledger like a chat run (contracts/spend.md, "Search answers"). No
 * question, answer or source text: those are kept in Redis for 24 hours only. Changed only under
 * a row lock (LedgerService).
 */
@Entity({ name: 'search_answers' })
@Index(['workspaceId', 'month'])
// Partial, on what is unsettled: created by the migration.
@Index('idx_search_answers_unsettled', { synchronize: false })
@Check(`"status" IN (${ANSWER_STATUSES.map((status) => `'${status}'`).join(', ')})`)
export class SearchAnswer {
  @PrimaryColumn({ type: 'uuid' })
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** The person who asked, and whose budget it charges. */
  @Index()
  @Column({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  /** The answer this one follows up. */
  @Column({ type: 'uuid', nullable: true })
  parentId: string | null;
  @ManyToOne(() => SearchAnswer, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'parent_id' })
  parent?: Relation<SearchAnswer>;

  @Column({ type: 'jsonb' })
  model: { provider: string; id: string };

  @Column({ type: 'text', default: 'answering' })
  status: AnswerStatus;

  /** The month it counts in: the first day of the month it started, UTC. */
  @Column({ type: 'date' })
  month: string;

  /** On the deployment's included models: it also counts against the included caps. */
  @Column({ type: 'boolean', default: false })
  included: boolean;

  /** The day (UTC) an included answer counts in, for the deployment's daily cap. */
  @Column({ type: 'date', nullable: true })
  includedDay: string | null;

  /** Its worst case, held from its budgets while it runs. */
  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  worstCents: string;

  /** Held now: its worst case until it settles, then nothing. */
  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  heldCents: string;

  /** What it was charged. */
  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  spentCents: string;

  /** What the provider's counts cost, or null when its model has no price or its counts never came. */
  @Column({ type: 'numeric', precision: 16, scale: 4, nullable: true })
  costCents: string | null;

  /** False when its model had no price: its money is unknown. */
  @Column({ type: 'boolean', default: true })
  priced: boolean;

  @Column({ type: 'integer', default: 0 })
  inputTokens: number;

  @Column({ type: 'integer', default: 0 })
  outputTokens: number;

  /** The chat it was opened as. */
  @Column({ type: 'uuid', nullable: true })
  chatId: string | null;
  @ManyToOne(() => Chat, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'chat_id' })
  chat?: Relation<Chat>;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  settledAt: Date | null;
}
