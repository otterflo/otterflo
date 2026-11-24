import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { Run } from '../../runs/entities/run.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { GRANT_KINDS, type GrantKind } from '../lib/spend-requests.js';
import { SpendBudget } from './spend-budget.entity.js';
import { SpendRequest } from './spend-request.entity.js';

/**
 * Every grant past a monthly budget (contracts/spend.md, "Asking to go over"): a raise of the
 * budget's limit for one month, or one run allowed past it by `amountCents`. The ledger reads
 * them: a month's raises add to the budget's limit for every run; an allowance only for its run.
 */
@Entity({ name: 'spend_grants' })
@Check('chk_spend_grants_kind', `"kind" IN (${GRANT_KINDS.map((kind) => `'${kind}'`).join(', ')})`)
@Check('chk_spend_grants_amount', `"amount_cents" > 0`)
// A budget's raises for a month.
@Index('idx_spend_grants_budget_month', ['budgetId', 'month'])
// A run's allowances, read with each slice.
@Index('idx_spend_grants_run_id', ['runId'])
export class SpendGrant {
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

  /** The month it applies to (its first day, UTC). */
  @Column({ type: 'date' })
  month: string;

  @Column({ type: 'text' })
  kind: GrantKind;

  /** What it adds: to the month's limit (a raise), or to the run's room past the budget. */
  @Column({ type: 'integer' })
  amountCents: number;

  /** The run allowed past the budget (`allow_run`), once it is saved. */
  @Column({ type: 'uuid', nullable: true })
  runId: string | null;
  @ManyToOne(() => Run, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'run_id' })
  run?: Relation<Run>;

  /** The request it answered, if one. */
  @Column({ type: 'uuid', nullable: true })
  requestId: string | null;
  @ManyToOne(() => SpendRequest, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'request_id' })
  request?: Relation<SpendRequest>;

  /** The owner or admin who granted it. */
  @Column({ type: 'uuid', nullable: true })
  grantedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'granted_by' })
  granter?: Relation<User>;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
