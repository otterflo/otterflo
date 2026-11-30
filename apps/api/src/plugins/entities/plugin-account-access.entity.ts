import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { Team } from '../../teams/entities/team.entity.js';
import { PluginAccount } from './plugin-account.entity.js';

/**
 * Who can use a workspace account (contracts/plugins.md, "Who can use it"): a team folder whole
 * (`subpath` null) or one folder in it.
 */
@Entity({ name: 'plugin_account_access' })
@Index('uq_plugin_account_access_entry', { synchronize: false })
export class PluginAccountAccess {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  accountId: string;
  @ManyToOne(() => PluginAccount, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'account_id' })
  account?: Relation<PluginAccount>;

  @Index()
  @Column({ type: 'uuid' })
  teamId: string;
  @ManyToOne(() => Team, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'team_id' })
  team?: Relation<Team>;

  /** Below the team folder: `Leads`, `projects/billing`; null for the whole team folder. */
  @Column({ type: 'text', nullable: true })
  subpath: string | null;
}
