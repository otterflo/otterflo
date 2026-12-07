import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, Unique } from 'typeorm';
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
}
