import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * An icon image uploaded in a workspace (contracts/icons-and-design-links.md, "Routes"). Its bytes
 * are kept here, never as a file, so the tree, the drive, sync, search and Files Home never see it.
 */
@Entity({ name: 'item_icon_uploads' })
@Index('IDX_item_icon_uploads_workspace_created', ['workspaceId', 'createdAt'])
@Check('chk_item_icon_uploads_type', `"media_type" IN ('image/png', 'image/jpeg', 'image/gif')`)
export class ItemIconUpload {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Column({ type: 'text' })
  mediaType: 'image/png' | 'image/jpeg' | 'image/gif';

  @Column({ type: 'bytea', select: false })
  bytes: Buffer;

  @Column({ type: 'integer' })
  size: number;

  @Column({ type: 'uuid', nullable: true })
  createdBy: string | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  createdAt: Date;
}
