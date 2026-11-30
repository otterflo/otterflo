import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * Someone an owner or admin removed from a workspace (contracts/onboarding.md, "Domain join"): they
 * can't join it again by its join domain until an owner or admin invites them, which deletes the
 * row. Written by MembersService on removal, deleted by InvitationsService on an invitation.
 */
@Entity({ name: 'workspace_join_blocks' })
export class WorkspaceJoinBlock {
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

  /** The owner or admin who removed them. */
  @Column({ type: 'uuid', nullable: true })
  blockedBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'blocked_by' })
  blocker?: Relation<User>;

  @CreateDateColumn({ type: 'timestamptz' })
  blockedAt: Date;
}
