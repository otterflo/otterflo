import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import type { BudgetScope } from '../lib/spend-types.js';

/**
 * The ledger's running totals: what runs spent and hold now, for one workspace, month and
 * subject (the workspace, a team or a person). Kept whether or not a budget is set, so usage is
 * counted and a budget set mid-month knows what was spent. Changed only under a row lock
 * (LedgerService). Amounts are cents, to hundredths of a cent.
 */
@Entity({ name: 'spend_totals' })
export class SpendTotal {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** The first day of the month, UTC. */
  @PrimaryColumn({ type: 'date' })
  month: string;

  @PrimaryColumn({ type: 'text' })
  scope: BudgetScope;

  /** The workspace's, the team's or the person's id. */
  @PrimaryColumn({ type: 'uuid' })
  subjectId: string;

  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  spentCents: string;

  /** Borrowed by runs going now, and not spent yet. */
  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  heldCents: string;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
