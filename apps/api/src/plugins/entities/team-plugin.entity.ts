import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Team } from '../../teams/entities/team.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { TEAM_PLUGIN_MODES, type TeamPluginMode } from '../lib/team-plugins.js';

/**
 * How a team uses a provider (contracts/plugins.md, "Teamspace plugins"): `shared`, a workspace
 * account its `usedBy` gives the team, or `each_person`, every member's own account, which a task
 * run acting for them in the team then uses. Deleted with the team.
 */
@Entity({ name: 'team_plugins' })
@Check(`"mode" IN (${TEAM_PLUGIN_MODES.map((mode) => `'${mode}'`).join(', ')})`)
export class TeamPlugin {
  @PrimaryColumn({ type: 'uuid' })
  teamId: string;
  @ManyToOne(() => Team, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'team_id' })
  team?: Relation<Team>;

  /** The connect service's provider id (`gmail`, `notion`), or `imap`. */
  @PrimaryColumn({ type: 'text' })
  provider: string;

  @Index()
  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'text' })
  mode: TeamPluginMode;

  @Column({ type: 'uuid', nullable: true })
  setBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'set_by' })
  setter?: Relation<User>;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  setAt: Date;
}
