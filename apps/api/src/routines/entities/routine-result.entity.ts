import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { HANDED_REASONS, type HandedReason, RESULT_STATUSES, type ResultStatus, SKIP_REASONS, type SkipReason } from '../lib/routine-types.js';
import { RoutineFiring } from './routine-firing.entity.js';
import { Routine } from './routine.entity.js';

const among = (column: string, values: readonly string[]) => `"${column}" IN (${values.map((value) => `'${value}'`).join(', ')})`;

/**
 * What one firing made for one lane, or for a routine with a keeper and no lanes (contracts/routines.md,
 * "Results"): its start, its run, and who holds its review (the keeper, the backup, or the owner).
 * The Inbox reads `holder_id`; the scheduler's tick reads `due_at` (lateness) and `queued` (free slots).
 */
@Entity({ name: 'routine_results' })
@Check(among('status', RESULT_STATUSES))
@Check(`"reason" IS NULL OR ${among('reason', SKIP_REASONS)}`)
@Check(`"handed_why" IS NULL OR ${among('handed_why', HANDED_REASONS)}`)
@Index(['firingId', 'position'])
@Index(['routineId', 'createdAt'])
// Results waiting for a free slot, and results whose deadline may have passed (created by the migration).
@Index('idx_routine_results_queued', { synchronize: false })
@Index('idx_routine_results_due', { synchronize: false })
export class RoutineResult {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  routineId: string;
  @ManyToOne(() => Routine, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'routine_id' })
  routine?: Relation<Routine>;

  /** Pruned with its firing (each routine keeps its newest 500). */
  @Column({ type: 'uuid' })
  firingId: string;
  @ManyToOne(() => RoutineFiring, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'firing_id' })
  firing?: Relation<RoutineFiring>;

  @Column({ type: 'uuid' })
  workspaceId: string;

  /** The lane's id and name as they were at the firing; null for a routine without lanes. */
  @Column({ type: 'text', nullable: true })
  laneId: string | null;

  @Column({ type: 'text', nullable: true })
  laneName: string | null;

  /** The lane's place in the routine's lanes at the firing: queued results start in this order. */
  @Column({ type: 'integer', default: 0 })
  position: number;

  /** The team folder its run works in, and its path, as they were at the firing. No foreign key: a team that goes is told at its start. */
  @Column({ type: 'uuid', nullable: true })
  teamId: string | null;

  @Column({ type: 'text', default: '' })
  folderPath: string;

  @Column({ type: 'text', default: 'queued' })
  status: ResultStatus;

  @Column({ type: 'text', nullable: true })
  reason: SkipReason | null;

  @Column({ type: 'text', nullable: true })
  error: string | null;

  /** Its run. Runs keep no foreign key to results. */
  @Index({ unique: true })
  @Column({ type: 'uuid', nullable: true })
  runId: string | null;

  /** How its run ended, set once by the run-ended listener. */
  @Column({ type: 'text', nullable: true })
  runStatus: string | null;

  /** When its start was claimed (`starting`): a start left this way 5 minutes belongs to an instance that stopped. */
  @Column({ type: 'timestamptz', nullable: true })
  startedAt: Date | null;

  /** The task made for it, saved before its run starts (so a start cut short still finds its run). */
  @Column({ type: 'text', nullable: true })
  taskId: string | null;

  /** Who was to keep it, and the backup, at the firing; null: the owner keeps it. */
  @Column({ type: 'uuid', nullable: true })
  keeperId: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'keeper_id' })
  keeper?: Relation<User>;

  @Column({ type: 'uuid', nullable: true })
  backupId: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'backup_id' })
  backup?: Relation<User>;

  /** Who has its review in their Inbox now; null: the run's own person. */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  holderId: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'holder_id' })
  holder?: Relation<User>;

  /** Its deadline: the first moment the keeper's deadline names after the firing. */
  @Column({ type: 'timestamptz', nullable: true })
  dueAt: Date | null;

  /** When the scheduler looked at it at its deadline; `lateAt` too when it wasn't handled by then. */
  @Column({ type: 'timestamptz', nullable: true })
  dueCheckedAt: Date | null;

  /** When its deadline passed before it was handled. */
  @Column({ type: 'timestamptz', nullable: true })
  lateAt: Date | null;

  /** When it went to the backup (or the owner), and why. */
  @Column({ type: 'timestamptz', nullable: true })
  handedAt: Date | null;

  @Column({ type: 'text', nullable: true })
  handedWhy: HandedReason | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
