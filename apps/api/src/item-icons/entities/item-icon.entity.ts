import { Check, Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * An item's icon by node id (contracts/icons-and-design-links.md, "Where it is saved"): for items
 * without a file of their own to hold it (`source: table`), and a copy of a design's design.json
 * `icon` (`source: design`). Node ids don't change when a node is renamed or moved; `root_id` and
 * `path` say where it is, kept current by ItemRefsConsumer for clean-up on delete.
 */
@Entity({ name: 'item_icons' })
@Index('IDX_item_icons_workspace_root', ['workspaceId', 'rootId'])
@Check('chk_item_icons_source', `"source" IN ('table', 'design')`)
export class ItemIcon {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @PrimaryColumn({ type: 'uuid' })
  nodeId: string;

  @Column({ type: 'uuid' })
  rootId: string;

  @Column({ type: 'text' })
  path: string;

  /** The icon value: an emoji, `icon:<name>:<color>` or `upload:<id>`. */
  @Column({ type: 'text' })
  icon: string;

  @Column({ type: 'text', default: 'table' })
  source: 'table' | 'design';

  @Column({ type: 'uuid', nullable: true })
  updatedBy: string | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  updatedAt: Date;
}
