import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { Team } from '../../teams/entities/team.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { BUDGET_SCOPES, type BudgetScope } from '../lib/spend-types.js';

/**
 * A monthly budget (contracts/spend.md): the workspace's, a team's or a person's, in US cents a
 * calendar month (UTC). At most one per scope and team or person.
 */
@Entity({ name: 'spend_budgets' })
@Check(`"scope" IN (${BUDGET_SCOPES.map((scope) => `'${scope}'`).join(', ')})`)
@Check(`"limit_cents" > 0`)
@Check(
  'chk_spend_budgets_subject',
  `("scope" = 'workspace' AND "team_id" IS NULL AND "user_id" IS NULL) OR ("scope" = 'team' AND "team_id" IS NOT NULL AND "user_id" IS NULL) OR ("scope" = 'person' AND "user_id" IS NOT NULL AND "team_id" IS NULL)`,
)
// One budget per scope and subject (created in the migration).
@Index('uq_spend_budgets_workspace_id_scope_subject', { synchronize: false })
export class SpendBudget {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'text' })
  scope: BudgetScope;

  @Column({ type: 'integer' })
  limitCents: number;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @Index()
  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** The team, for a team's budget. */
  @Column({ type: 'uuid', nullable: true })
  teamId: string | null;
  @ManyToOne(() => Team, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'team_id' })
  team?: Relation<Team>;

  /** The person, for a person's budget. */
  @Column({ type: 'uuid', nullable: true })
  userId: string | null;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  /** Who set it last. */
  @Column({ type: 'uuid', nullable: true })
  updatedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'updated_by' })
  updater?: Relation<User>;
}
