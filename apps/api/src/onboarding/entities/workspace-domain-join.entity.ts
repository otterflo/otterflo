import { Column, Entity, Index, JoinColumn, ManyToOne, OneToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * A workspace's join domain (contracts/onboarding.md, "Domain join"): people with a verified
 * address on `domain` may join as members while `enabled`. One per workspace.
 */
@Entity({ name: 'workspace_domain_join' })
@Index('idx_workspace_domain_join_domain_enabled', ['domain'], { where: '"enabled"' })
export class WorkspaceDomainJoin {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @OneToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** Lower case, exactly: no subdomains. */
  @Column({ type: 'text' })
  domain: string;

  @Column({ type: 'boolean', default: false })
  enabled: boolean;

  /** Who turned it on last. */
  @Column({ type: 'uuid', nullable: true })
  enabledBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'enabled_by' })
  enabler?: Relation<User>;

  @Column({ type: 'timestamptz', nullable: true })
  enabledAt: Date | null;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
