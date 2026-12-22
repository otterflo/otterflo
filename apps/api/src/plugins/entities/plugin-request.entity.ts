import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, Unique } from 'typeorm';
import { Team } from '../../teams/entities/team.entity.js';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * A member asking the workspace's owners and admins to connect a provider they can't connect
 * themselves (contracts/plugins.md, "Asking an admin"): the Inbox's `plugin_request` item. One per
 * person and provider; asking again makes it new (`created_at`), and each owner's and admin's Done
 * stays. Kept 90 days.
 */
@Entity({ name: 'plugin_requests' })
@Unique('uq_plugin_requests_workspace_id_provider_requested_by', ['workspaceId', 'provider', 'requestedBy'])
@Index('idx_plugin_requests_workspace_id_created_at', ['workspaceId', 'createdAt'])
@Check(`"reason" IS NULL OR char_length("reason") <= 280`)
export class PluginRequest {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'text' })
  provider: string;

  @Column({ type: 'uuid' })
  requestedBy: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'requested_by' })
  requester?: Relation<User>;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  /** When it was asked within the last day, asking again included: every ask counts toward the person's 20 a day. */
  @Column({ type: 'timestamptz', array: true, default: () => "'{}'" })
  asks: Date[];

  /** The team folder it is for (Discover's request, contracts/lookups.md, "Requests"): a team the person is in. */
  @Column({ type: 'uuid', nullable: true })
  teamId: string | null;
  @ManyToOne(() => Team, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'team_id' })
  team?: Relation<Team>;

  /** Why they ask, at most 280 characters: the app page's banner shows it. */
  @Column({ type: 'text', nullable: true })
  reason: string | null;

  /** An owner or admin declined it: it is no longer open for anyone, and the person sees Declined. */
  @Column({ type: 'timestamptz', nullable: true })
  declinedAt: Date | null;

  @Column({ type: 'uuid', nullable: true })
  declinedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'declined_by' })
  decliner?: Relation<User>;
}
