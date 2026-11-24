import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, Unique } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import {
  FIRING_KINDS,
  FIRING_STATUSES,
  type FiringChange,
  type FiringKind,
  type FiringPayload,
  type FiringStatus,
  SKIP_REASONS,
  type SkipReason,
} from '../lib/automation-types.js';
import { Automation } from './automation.entity.js';

const among = (column: string, values: readonly string[]) => `"${column}" IN (${values.map((value) => `'${value}'`).join(', ')})`;

/**
 * One time an automation fired, or would have (contracts/automations.md, "Limits and firings").
 * A schedule's slot fires once: (automation, trigger, scheduledFor) is unique. Rows for other
 * kinds have no `scheduledFor`, and Postgres treats those nulls as distinct.
 */
@Entity({ name: 'automation_firings' })
@Check(among('trigger_kind', FIRING_KINDS))
@Check(among('status', FIRING_STATUSES))
@Check(`"reason" IS NULL OR ${among('reason', SKIP_REASONS)}`)
@Unique(['automationId', 'triggerId', 'scheduledFor'])
@Index(['automationId', 'createdAt'])
// Firings left starting, for the scheduler's sweep (created by the migration).
@Index('idx_automation_firings_created_at_starting', { synchronize: false })
export class AutomationFiring {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  automationId: string;
  @ManyToOne(() => Automation, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'automation_id' })
  automation?: Relation<Automation>;

  @Column({ type: 'uuid' })
  workspaceId: string;

  /** The trigger's id in the automation; null for run now. */
  @Column({ type: 'text', nullable: true })
  triggerId: string | null;

  @Column({ type: 'text' })
  triggerKind: FiringKind;

  /** The slot, for a schedule. */
  @Column({ type: 'timestamptz', nullable: true })
  scheduledFor: Date | null;

  @Column({ type: 'timestamptz' })
  receivedAt: Date;

  @Column({ type: 'text', default: 'starting' })
  status: FiringStatus;

  @Column({ type: 'text', nullable: true })
  reason: SkipReason | null;

  @Column({ type: 'text', nullable: true })
  error: string | null;

  /** The run it started. Runs keep no foreign key to firings, and firings none to runs. */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  runId: string | null;

  /** How the run ended, set once by the run-ended listener; null while it goes. */
  @Column({ type: 'text', nullable: true })
  runStatus: string | null;

  @Column({ type: 'text', default: '' })
  summary: string;

  /** For an event: the changes, at most LIMITS.changesListed. */
  @Column({ type: 'jsonb', nullable: true })
  changes: FiringChange[] | null;

  /** For an event: how many changes there were. */
  @Column({ type: 'integer', nullable: true })
  total: number | null;

  /** For a webhook: its first 64 KB, as text. */
  @Column({ type: 'jsonb', nullable: true })
  payload: FiringPayload | null;

  /** Who asked, for run now. */
  @Column({ type: 'uuid', nullable: true })
  byUserId: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'by_user_id' })
  byUser?: Relation<User>;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
