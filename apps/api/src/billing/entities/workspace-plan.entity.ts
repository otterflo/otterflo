import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * A hosted workspace's plan as Otterflo Cloud last said (`billing.updated`, or `GET {billing}` the
 * first time it's asked; contracts/plans-and-billing.md, "What the product is told"): which
 * Business features it has. Hosted only; the rest of the billing is read from the cloud each time.
 */
@Entity({ name: 'workspace_plans' })
export class WorkspacePlan {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** `free`, `pro`, `team`, `business`, `enterprise`, or the deployment's `alpha` or `development`. */
  @Column({ type: 'text' })
  planId: string;

  @Column({ type: 'text' })
  planName: string;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  features: string[];

  /** `free`, `active`, `past_due` or `manual`. */
  @Column({ type: 'text', nullable: true })
  status: string | null;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
