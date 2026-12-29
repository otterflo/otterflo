import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { Chat } from '../../chats/entities/chat.entity.js';
import { RUN_MODES, type RunMode } from '../../runs/lib/run-types.js';
import { Team } from '../../teams/entities/team.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import {
  type Action,
  type Keeper,
  type Lane,
  LIMITS,
  ROUTINE_STATES,
  type RoutineAgent,
  type RoutineBudget,
  type RoutineState,
  PAUSED_REASONS,
  type PausedReason,
  type Trigger,
} from '../lib/routine-types.js';

const among = (column: string, values: readonly string[]) => `"${column}" IN (${values.map((value) => `'${value}'`).join(', ')})`;

/**
 * A run that starts by itself, acting for its owner (contracts/routines.md). Its folder is a
 * team folder, or a project folder inside it (`projectId`, a project_index id: no foreign key, so
 * a project folder that goes away is noticed at the next firing rather than widening the folder).
 */
@Entity({ name: 'routines' })
@Check(among('state', ROUTINE_STATES))
@Check(`"paused_reason" IS NULL OR ${among('paused_reason', PAUSED_REASONS)}`)
@Check(among('mode', RUN_MODES))
@Check(`"max_runs_per_day" BETWEEN 1 AND 288`)
@Check(`"max_lanes_at_once" BETWEEN 1 AND ${LIMITS.maxLanesAtOnce}`)
@Check(`"max_helpers" BETWEEN 0 AND ${LIMITS.maxHelpers}`)
@Index(['workspaceId', 'name'])
// The scheduler's claim, created by the migration: active routines by their next slot.
@Index('idx_routines_next_run_at_active', { synchronize: false })
export class Routine {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'text' })
  name: string;

  @Column({ type: 'text', default: '' })
  description: string;

  /** The team folder it lives in. */
  @Index()
  @Column({ type: 'uuid' })
  teamId: string;
  @ManyToOne(() => Team, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'team_id' })
  team?: Relation<Team>;

  /** A project folder inside the team folder, or null for the team folder itself. */
  @Column({ type: 'uuid', nullable: true })
  projectId: string | null;

  /** The person it acts for. */
  @Index()
  @Column({ type: 'uuid' })
  ownerId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'owner_id' })
  owner?: Relation<User>;

  /** The agent and model, as resolved when it was created or changed. */
  @Column({ type: 'jsonb' })
  agent: RoutineAgent;

  @Column({ type: 'text', default: 'auto' })
  mode: RunMode;

  /** Its runs plan first (contracts/agent-runs.md, "Plan first"), then work in `mode` once a plan is approved. */
  @Column({ type: 'boolean', default: false })
  planFirst: boolean;

  /** As set; null fields take the workspace's default at each firing. */
  @Column({ type: 'jsonb', default: () => `'{"maxMinutes": null, "maxCostCents": null}'` })
  budget: RoutineBudget;

  @Column({ type: 'text' })
  instruction: string;

  @Column({ type: 'jsonb', default: () => `'{"kind": "chat"}'` })
  action: Action;

  /** 1 to 5, each with an id; schedules keep their next slot. */
  @Column({ type: 'jsonb' })
  triggers: Trigger[];

  @Column({ type: 'integer', default: 24 })
  maxRunsPerDay: number;

  /** The folders it works for, one run each per firing (contracts/routines.md, "Lanes"); `[]` without. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  lanes: Lane[];

  /** Who keeps what it makes, by when, and the backup (contracts/routines.md, "Keeper"); null: its owner. */
  @Column({ type: 'jsonb', nullable: true })
  keeper: Keeper | null;

  /** Lane runs going at once, at most. */
  @Column({ type: 'integer', default: LIMITS.defaultLanesAtOnce })
  maxLanesAtOnce: number;

  /**
   * Agents each of its runs may start (contracts/routines.md, "Agents its runs start"): 0, the
   * default, keeps the helper tools from its runs until its owner turns them on.
   */
  @Column({ type: 'integer', default: 0 })
  maxHelpers: number;

  /** The routine with lanes this copy was combined into (contracts/routines.md, "Combining copies"). */
  @Column({ type: 'uuid', nullable: true })
  combinedIntoId: string | null;
  @ManyToOne(() => Routine, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'combined_into_id' })
  combinedInto?: Relation<Routine>;

  @Column({ type: 'text', default: 'active' })
  state: RoutineState;

  @Column({ type: 'text', nullable: true })
  pausedReason: PausedReason | null;

  @Column({ type: 'timestamptz', nullable: true })
  pausedAt: Date | null;

  /** Who paused it; null when Otterflo did. */
  @Column({ type: 'uuid', nullable: true })
  pausedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'paused_by' })
  pauser?: Relation<User>;

  /** The chat a `chat` action posts in. */
  @Index()
  @Column({ type: 'uuid', nullable: true })
  chatId: string | null;
  @ManyToOne(() => Chat, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'chat_id' })
  chat?: Relation<Chat>;

  /** The earliest next slot of its schedules, for the scheduler; null without one. */
  @Column({ type: 'timestamptz', nullable: true })
  nextRunAt: Date | null;

  /** The webhook's id in `POST /v1/hooks/:hookId`; null without a webhook trigger. */
  @Index({ unique: true })
  @Column({ type: 'text', nullable: true })
  hookId: string | null;

  /** `v1.<iv>.<tag>.<ciphertext>`, sealed with the row's id as additional data. Never returned. */
  @Column({ type: 'text', nullable: true })
  webhookSecretSealed: string | null;

  /** Firings in a row that failed (run failed, or failed to start). Three pause it. */
  @Column({ type: 'integer', default: 0 })
  consecutiveFailures: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
