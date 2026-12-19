import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * A nudge to sign in again (contracts/lookups.md, "The Connected tab", Remind): an owner or admin
 * reminded each member whose own account of a provider needs a reconnect. One provider is reminded
 * once a day at most; the member's Plugins home shows the newest as its nudge.
 */
@Entity({ name: 'plugin_reminders' })
@Index(['workspaceId', 'provider', 'remindedAt'])
@Index(['workspaceId', 'userId', 'remindedAt'])
export class PluginReminder {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'text' })
  provider: string;

  /** Who is reminded. */
  @Column({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  @Column({ type: 'uuid', nullable: true })
  remindedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'reminded_by' })
  reminder?: Relation<User>;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  remindedAt: Date;
}
