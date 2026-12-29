import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, Unique } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import {
  FIRING_KINDS,
  FIRING_STATUSES,
  type FiringChange,
  type FiringKind,
  type GithubFiring,
  type FiringPayload,
  type FiringPlugin,
  type FiringStatus,
  SKIP_REASONS,
  type SkipReason,
} from '../lib/routine-types.js';
import { Routine } from './routine.entity.js';

const among = (column: string, values: readonly string[]) => `"${column}" IN (${values.map((value) => `'${value}'`).join(', ')})`;

/**
 * One time a routine fired, or would have (contracts/routines.md, "Limits and firings").
 * A schedule's slot fires once: (routine, trigger, scheduledFor) is unique. Rows for other
 * kinds have no `scheduledFor`, and Postgres treats those nulls as distinct.
 */
@Entity({ name: 'routine_firings' })
@Check(among('trigger_kind', FIRING_KINDS))
@Check(among('status', FIRING_STATUSES))
@Check(`"reason" IS NULL OR ${among('reason', SKIP_REASONS)}`)
@Unique(['routineId', 'triggerId', 'scheduledFor'])
@Index(['routineId', 'createdAt'])
// Firings left starting, for the scheduler's sweep (created by the migration).
@Index('idx_routine_firings_created_at_starting', { synchronize: false })
// Starts that wait for their chat, for the scheduler (created by the migration).
@Index('idx_routine_firings_waiting', { synchronize: false })
export class RoutineFiring {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  routineId: string;
  @ManyToOne(() => Routine, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'routine_id' })
  routine?: Relation<Routine>;

  @Column({ type: 'uuid' })
  workspaceId: string;

  /** The trigger's id in the routine; null for run now. */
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

  /** A skipped start that waits for the routine's chat to be free: until when it is tried again (lib/waiting-starts.ts). */
  @Column({ type: 'timestamptz', nullable: true })
  retryUntil: Date | null;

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

  /** For a GitHub trigger: the event, its pull request and task (contracts/routines.md, "GitHub"). */
  @Column({ type: 'jsonb', nullable: true })
  github: GithubFiring | null;

  /** For a plugin trigger: its events, what Otterflo read of them (the owner's only) and why they matched (contracts/routines.md, "Plugin"). */
  @Column({ type: 'jsonb', nullable: true })
  plugin: FiringPlugin | null;

  /** Who asked, for run now. */
  @Column({ type: 'uuid', nullable: true })
  byUserId: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'by_user_id' })
  byUser?: Relation<User>;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
