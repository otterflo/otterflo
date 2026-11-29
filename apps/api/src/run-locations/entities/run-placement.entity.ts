import { Column, CreateDateColumn, Entity, Index, JoinColumn, OneToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { Run } from '../../runs/entities/run.entity.js';
import type { RunFallback, RunLocation, RunWaiting } from '../lib/placement.js';

/**
 * Where a run was placed (contracts/run-locations.md, "Fields and events"): its `location`, the
 * `fallback` that sent it elsewhere, the run a move started it from, and what it waits for. One per
 * run that was placed by the walk, moved or rerouted; a run without one is where its `sandbox` says.
 */
@Entity({ name: 'run_placements' })
@Index('idx_run_placements_workspace_id_user_id', ['workspaceId', 'userId'])
// The sweep's and the Inbox's rows: runs still waiting (a partial index, made in the migration).
@Index('idx_run_placements_waiting', { synchronize: false })
export class RunPlacement {
  @PrimaryColumn({ type: 'uuid' })
  runId: string;
  @OneToOne(() => Run, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'run_id' })
  run?: Relation<Run>;

  @Column({ type: 'uuid' })
  workspaceId: string;

  /** The person the run acts for. */
  @Column({ type: 'uuid' })
  userId: string;

  /** Started with `where: "auto"`: only these are rerouted before they start. */
  @Column({ type: 'boolean', default: false })
  auto: boolean;

  /** Started by its person themselves: placed by their order. Else by the workspace's `otterfloStarts`. */
  @Column({ type: 'boolean', default: true })
  personal: boolean;

  @Column({ type: 'jsonb' })
  location: RunLocation;

  @Column({ type: 'jsonb', nullable: true })
  fallback: RunFallback | null;

  /** The run a move started this one from. */
  @Column({ type: 'uuid', nullable: true })
  movedFrom: string | null;

  @Column({ type: 'jsonb', nullable: true })
  waiting: RunWaiting | null;

  /** The person sends the Inbox's card away with Keep waiting: it leaves Needs you. */
  @Column({ type: 'timestamptz', nullable: true })
  keptWaitingAt: Date | null;

  /** The ask card goes to the person while it waits (`whenItCosts: ask`, or `whenAway: ask`). */
  @Column({ type: 'boolean', default: false })
  ask: boolean;

  /** How many times it was rerouted: at most MAX_REROUTES. */
  @Column({ type: 'int', default: 0 })
  reroutes: number;

  /** When it was queued at its place: a reroute waits CLAIM_WITHIN_SECONDS from here. */
  @Column({ type: 'timestamptz', default: () => 'now()' })
  placedAt: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
