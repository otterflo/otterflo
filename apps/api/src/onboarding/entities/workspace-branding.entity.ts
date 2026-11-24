import { Column, Entity, JoinColumn, OneToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * A workspace's avatar and brand colours (contracts/onboarding.md, "Company"). The avatar is a file
 * in the workspace (`General/Company/brand/logo.<ext>`), served to members by
 * `GET /v1/workspaces/:id/avatar`; the storage service keeps its bytes.
 */
@Entity({ name: 'workspace_branding' })
export class WorkspaceBranding {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @OneToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'uuid', nullable: true })
  avatarNodeId: string | null;

  @Column({ type: 'text', nullable: true })
  avatarMediaType: string | null;

  /** `#RRGGBB`, the accent first. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  colors: string[];

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
