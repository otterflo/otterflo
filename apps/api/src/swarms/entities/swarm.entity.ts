import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { Run } from '../../runs/entities/run.entity.js';
import type { RunBudget } from '../../runs/lib/run-types.js';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import type { SwarmLimits, SwarmWake, WaitUntil } from '../lib/swarm-types.js';

export const SWARM_STATES = ['active', 'ended'] as const;
export type SwarmState = (typeof SWARM_STATES)[number];

/**
 * A lead and the helpers it started, with the limits, the pool and the waiting the API keeps for
 * them (contracts/agent-swarms.md, "What the API keeps"). One per lead: a run, or a local agent's
 * connection or API key. The supervisor lives here and in the runs table, never in a sandbox.
 */
@Entity({ name: 'swarms' })
// One swarm per lead run (created by a migration: partial, unique).
@Index('idx_swarms_lead_run_id', { synchronize: false })
// A local agent's swarms, by its connection or key (created by a migration: partial).
@Index('idx_swarms_lead_connection_id', { synchronize: false })
@Index('idx_swarms_lead_key_id', { synchronize: false })
// Active swarms, for the sweep (created by a migration: partial).
@Index('idx_swarms_active', { synchronize: false })
@Check(`"state" IN (${SWARM_STATES.map((state) => `'${state}'`).join(', ')})`)
@Check(`"wake_until" IS NULL OR "wake_until" IN ('all', 'any')`)
export class Swarm {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** The run that leads it, or null for a local agent's swarm. */
  @Column({ type: 'uuid', nullable: true })
  leadRunId: string | null;
  @ManyToOne(() => Run, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'lead_run_id' })
  leadRun?: Relation<Run>;

  /** A local agent's OAuth connection that leads it (contracts/agents-anywhere.md), or null. */
  @Column({ type: 'uuid', nullable: true })
  leadConnectionId: string | null;

  /** A local agent's API key that leads it, or null. */
  @Column({ type: 'uuid', nullable: true })
  leadKeyId: string | null;

  /** The lead's agent, as screens name it ("Claude Code"). */
  @Column({ type: 'jsonb' })
  leadAgent: { id: string; name: string };

  /** The tree's top lead (the lead itself at depth 0), or null for a local agent's swarm. */
  @Column({ type: 'uuid', nullable: true })
  rootRunId: string | null;

  /** The person every helper acts for: the lead's (a routine-led lead's: the routine's owner). */
  @Column({ type: 'uuid' })
  personId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'person_id' })
  person?: Relation<User>;

  /** The limits as they were at the last start (a setting lowered while a tree runs applies to its next start). */
  @Column({ type: 'jsonb' })
  limits: SwarmLimits;

  /** A local agent's pool, which stands in for a run's budget; null for a run's swarm (its budget is the pool). */
  @Column({ type: 'jsonb', nullable: true })
  pool: RunBudget | null;

  @Column({ type: 'text', default: 'active' })
  state: SwarmState;

  /** What the lead waits for, from its last `wait_for_helpers` (else `all` at its park); null when it isn't waiting. */
  @Column({ type: 'text', nullable: true })
  wakeUntil: WaitUntil | null;

  /** The helpers it waits for (task IDs); null: every helper going. */
  @Column({ type: 'jsonb', nullable: true })
  wakeHelpers: string[] | null;

  /** When the lead parked; null while it isn't waiting. */
  @Column({ type: 'timestamptz', nullable: true })
  waitingSince: Date | null;

  /** When a wake was last asked for: the sweep wakes a lead whose wake was lost (empty, or a minute old). */
  @Column({ type: 'timestamptz', nullable: true })
  wakeRequestedAt: Date | null;

  /** The lead's last turn the API knows of: a wake's turn is the next one. */
  @Column({ type: 'integer', default: 0 })
  turn: number;

  /** The lead's last wake, for its context (`swarm.wake`); null before the first. */
  @Column({ type: 'jsonb', nullable: true })
  wake: SwarmWake | null;

  /** The prompts the API gave the lead (wakes, and news at the end of a turn), for a woken lead's history: the last 20. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  prompts: Array<{ turn: number; text: string; quoted?: boolean }>;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  endedAt: Date | null;
}
