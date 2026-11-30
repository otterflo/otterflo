import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * A person's owner tag in a workspace (contracts/plugins.md, "Mapping to the connect service"): what
 * Otterflo Cloud knows the person's accounts in that workspace by, `person:<opaque>`. A random id kept
 * here, so no key or secret it could be worked out from ever needs to stay the same. The tags made
 * before this table (an HMAC under a key derived from BETTER_AUTH_SECRET) are stored as they were, so
 * the accounts connected then keep their owner (plugins/services/owner-tags.service.ts).
 */
@Entity({ name: 'plugin_owner_tags' })
@Index('uq_plugin_owner_tags_tag', ['tag'], { unique: true })
export class PluginOwnerTag {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @PrimaryColumn({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  /** `person:<32 characters>`. */
  @Column({ type: 'text' })
  tag: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
