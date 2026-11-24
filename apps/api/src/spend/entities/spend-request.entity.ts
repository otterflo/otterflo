import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { Chat } from '../../chats/entities/chat.entity.js';
import { Member } from '../../members/entities/member.entity.js';
import { Run } from '../../runs/entities/run.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { REQUEST_KINDS, REQUEST_STATUSES, type RequestKind, type RequestStart, type StoredRequestStatus } from '../lib/spend-requests.js';
import { SpendBudget } from './spend-budget.entity.js';

const list = (values: readonly string[]) => values.map((value) => `'${value}'`).join(', ');

/**
 * A person's request to go over a monthly budget that refused their run (contracts/spend.md,
 * "Asking to go over"). It holds the run to start once an owner or admin allows it, and hangs on
 * the asker's membership of the workspace, so it goes when they leave. `status` stays `pending`
 * past `expiresAt` until something reads it (lib/spend-requests.ts, `shownStatus`).
 */
@Entity({ name: 'spend_requests' })
@Check('chk_spend_requests_status', `"status" IN (${list(REQUEST_STATUSES)})`)
@Check('chk_spend_requests_kind', `"kind" IN (${list(REQUEST_KINDS)})`)
// The workspace's requests, for its owners and admins.
@Index('idx_spend_requests_workspace_status', ['workspaceId', 'status'])
// A person's own requests, for their Inbox.
@Index('idx_spend_requests_asked_by', ['askedBy', 'createdAt'])
export class SpendRequest {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** With `askedBy`, the asker's membership of the workspace. */
  @Column({ type: 'uuid' })
  workspaceId: string;

  /** The person the run acts for, who asked. */
  @Column({ type: 'uuid' })
  askedBy: string;
  @ManyToOne(() => Member, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
    { name: 'asked_by', referencedColumnName: 'userId' },
  ])
  membership?: Relation<Member>;

  /** The budget that refused the run. */
  @Column({ type: 'uuid' })
  budgetId: string;
  @ManyToOne(() => SpendBudget, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'budget_id' })
  budget?: Relation<SpendBudget>;

  /**
   * Every monthly budget that was spent and charged the run when its person asked, `budgetId`
   * first: Allow this run lets the run go past each of them.
   */
  @Column({ type: 'uuid', array: true, default: () => "'{}'" })
  budgetIds: string[];

  /** The month the budget refused it in (its first day, UTC). */
  @Column({ type: 'date' })
  month: string;

  @Column({ type: 'text' })
  kind: RequestKind;

  /** The readable task ID (`MKT-12`), for a task run. */
  @Column({ type: 'text', nullable: true })
  taskId: string | null;

  /** The chat, for a chat run. */
  @Column({ type: 'uuid', nullable: true })
  chatId: string | null;
  @ManyToOne(() => Chat, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'chat_id' })
  chat?: Relation<Chat>;

  /** The run a budget stopped, when the request carries it on. */
  @Column({ type: 'uuid', nullable: true })
  stoppedRunId: string | null;
  @ManyToOne(() => Run, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'stopped_run_id' })
  stoppedRun?: Relation<Run>;

  /** What to start once it is allowed, as checked when the person asked. */
  @Column({ type: 'jsonb' })
  start: RequestStart;

  @Column({ type: 'text', default: 'pending' })
  status: StoredRequestStatus;

  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  /** Who allowed, raised or denied it. Null until then, and once that person is deleted. */
  @Column({ type: 'uuid', nullable: true })
  decidedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'decided_by' })
  decider?: Relation<User>;

  @Column({ type: 'timestamptz', nullable: true })
  decidedAt: Date | null;

  /** What Allow this run let the run go over by: its person's single-run cap then. */
  @Column({ type: 'integer', nullable: true })
  allowedCents: number | null;

  /** What Raise the budget added for the month. */
  @Column({ type: 'integer', nullable: true })
  raisedCents: number | null;

  /** The run started once it was allowed or the budget raised. */
  @Column({ type: 'uuid', nullable: true })
  startedRunId: string | null;
  @ManyToOne(() => Run, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'started_run_id' })
  startedRun?: Relation<Run>;

  /** Why the run didn't start after a raise. */
  @Column({ type: 'text', nullable: true })
  startError: string | null;

  /** When the asker marked the outcome done in their Inbox. */
  @Column({ type: 'timestamptz', nullable: true })
  doneAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
