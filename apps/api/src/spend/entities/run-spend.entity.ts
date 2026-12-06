import { Column, CreateDateColumn, Entity, Index, JoinColumn, OneToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Run } from '../../runs/entities/run.entity.js';

/**
 * What one run is charged to and what it borrowed, holds and spent (contracts/spend.md,
 * "Slices"). Made with the run. Changed only under a row lock (LedgerService).
 */
@Entity({ name: 'run_spend' })
@Index(['workspaceId', 'month'])
export class RunSpend {
  @PrimaryColumn({ type: 'uuid' })
  runId: string;
  @OneToOne(() => Run, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'run_id' })
  run?: Relation<Run>;

  @Column({ type: 'uuid' })
  workspaceId: string;

  /** The month the run counts in: the first day of the month it started, UTC. */
  @Column({ type: 'date' })
  month: string;

  /** The person charged: the one the run acts for. */
  @Column({ type: 'uuid' })
  userId: string;

  /** The team charged: the one that owns the run's folder. Null for chat runs. */
  @Column({ type: 'uuid', nullable: true })
  teamId: string | null;

  /**
   * A helper's lead: the run whose pool reserved its slice (contracts/spend.md, "Runs that start
   * runs"). When the helper settles, its reservation there becomes what it was charged.
   */
  @Column({ type: 'uuid', nullable: true })
  parentRunId: string | null;

  /** A lead's: the slices its helpers going reserve from its pool, waiting ones included. */
  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  reservedCents: string;

  /** A lead's: what its ended helpers were charged, out of its pool. */
  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  helpersSpentCents: string;

  /** What the run spent before its last park: a woken lead's runner counts from zero, and the ledger adds this. */
  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  claimBaseCents: string;

  /** False for runs on a person's own plan: they count tokens, never money. */
  @Column({ type: 'boolean', default: true })
  money: boolean;

  /** On the deployment's included models: it also counts against the included caps (contracts/spend.md, "Included AI"). */
  @Column({ type: 'boolean', default: false })
  included: boolean;

  /** The day (UTC) an included run counts in, for the deployment's daily cap. */
  @Column({ type: 'date', nullable: true })
  includedDay: string | null;

  /** The run's own limit (`budget.maxCostCents`) when it started. */
  @Column({ type: 'integer' })
  limitCents: number;

  /** Every slice granted to the run, in cents, less what a park gave back unspent. */
  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  borrowedCents: string;

  /** Borrowed and not spent yet: given back when the run settles. */
  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  heldCents: string;

  /** What the run spent, as reported while it ran and settled when it ended. */
  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  spentCents: string;

  /** What the run's plugin calls hold now, and spent: apart from model spend (contracts/plugins.md, "Spend"). */
  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  pluginHeldCents: string;

  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  pluginSpentCents: string;

  /** False once it ended on a model without a price: its money is unknown. */
  @Column({ type: 'boolean', default: true })
  priced: boolean;

  /** The budget that refused it, when one did. */
  @Column({ type: 'jsonb', nullable: true })
  refused: Record<string, unknown> | null;

  @Column({ type: 'timestamptz', nullable: true })
  settledAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
