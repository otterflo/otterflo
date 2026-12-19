import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { Team } from '../../teams/entities/team.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * What lookups cost a workspace in a month (contracts/lookups.md, "Spend and the cap"), by lookup
 * and team folder: answered calls, what they were charged, and what calls in flight hold. The
 * monthly cap reads it; so do the Lookups pages. The web tools count here too.
 */
@Entity({ name: 'lookup_usage' })
// One row per workspace, month, lookup and team (or none): an expression index, created in the migration.
@Index('uq_lookup_usage_workspace_id_month_lookup_team_id', { synchronize: false })
export class LookupUsage {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** `YYYY-MM`, UTC. */
  @Column({ type: 'char', length: 7 })
  month: string;

  @Column({ type: 'text' })
  lookup: string;

  @Column({ type: 'uuid', nullable: true })
  teamId: string | null;
  // Cascade, not set null: a team's rows set to none would collide with the workspace's own rows of the month.
  @ManyToOne(() => Team, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'team_id' })
  team?: Relation<Team>;

  @Column({ type: 'integer', default: 0 })
  calls: number;

  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  spentCents: string;

  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  heldCents: string;
}
