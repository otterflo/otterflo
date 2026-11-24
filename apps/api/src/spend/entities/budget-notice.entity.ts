import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, Unique } from 'typeorm';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { NOTICE_LEVELS, type NoticeLevel } from '../lib/spend-types.js';
import { SpendBudget } from './spend-budget.entity.js';

/**
 * A budget's 80% or 100% Inbox item for a month (contracts/spend.md, "At 80% and 100%"). Its
 * owners (the workspace's owners and admins) are worked out when the Inbox is read. One per
 * budget, month, level and limit, so raising a limit lets it come again.
 */
@Entity({ name: 'budget_notices' })
@Check(`"level" IN (${NOTICE_LEVELS.join(', ')})`)
@Unique(['budgetId', 'month', 'level', 'limitCents'])
@Index(['workspaceId', 'createdAt'])
export class BudgetNotice {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'uuid' })
  budgetId: string;
  @ManyToOne(() => SpendBudget, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'budget_id' })
  budget?: Relation<SpendBudget>;

  /** The first day of the month, UTC. */
  @Column({ type: 'date' })
  month: string;

  @Column({ type: 'integer' })
  level: NoticeLevel;

  /** The budget's limit when the item came. */
  @Column({ type: 'integer' })
  limitCents: number;

  /** What was spent when the item came. */
  @Column({ type: 'numeric', precision: 16, scale: 4 })
  spentCents: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
