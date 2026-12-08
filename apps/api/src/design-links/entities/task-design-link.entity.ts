import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * A task linked to a design (contracts/icons-and-design-links.md, "Task design links"): by the
 * task's readable ID and the design folder's node id, which neither a rename nor a move changes.
 * `design_root_id` and `design_path` say where the design is, kept current by ItemRefsConsumer for
 * clean-up on delete.
 */
@Entity({ name: 'task_design_links' })
@Index('IDX_task_design_links_design', ['workspaceId', 'designNodeId'])
export class TaskDesignLink {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** "HC-12". */
  @PrimaryColumn({ type: 'text' })
  taskId: string;

  @PrimaryColumn({ type: 'uuid' })
  designNodeId: string;

  @Column({ type: 'uuid' })
  designRootId: string;

  @Column({ type: 'text' })
  designPath: string;

  @Column({ type: 'uuid', nullable: true })
  createdBy: string | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  createdAt: Date;
}
