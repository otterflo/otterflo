import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { PluginAccount } from '../../plugins/entities/plugin-account.entity.js';
import { Team } from '../../teams/entities/team.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * A lookup switch (contracts/lookups.md, "Entities and migration"): a category or a lookup turned
 * on or off for the whole workspace, or for one team folder (`all` too). No row is the default:
 * on. A workspace's `lookup:` row may name the plugin account that answers it instead.
 */
@Entity({ name: 'lookup_switches' })
// One row per workspace, team (or none) and target: an expression index, created in the migration.
@Index('uq_lookup_switches_workspace_id_team_id_target', { synchronize: false })
export class LookupSwitch {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** Null: the whole workspace. */
  @Column({ type: 'uuid', nullable: true })
  teamId: string | null;
  @ManyToOne(() => Team, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'team_id' })
  team?: Relation<Team>;

  /** `all` (team scope only), `category:<id>` or `lookup:<id>`. */
  @Column({ type: 'text' })
  target: string;

  @Column({ type: 'boolean' })
  on: boolean;

  /** Workspace-scope `lookup:` rows only: the plugin account that answers it instead. */
  @Column({ type: 'uuid', nullable: true })
  answeredByAccountId: string | null;
  @ManyToOne(() => PluginAccount, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'answered_by_account_id' })
  answeredByAccount?: Relation<PluginAccount>;

  @Column({ type: 'uuid', nullable: true })
  setBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'set_by' })
  setter?: Relation<User>;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  setAt: Date;
}
