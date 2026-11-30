import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation, UpdateDateColumn } from 'typeorm';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/** A workspace's spend on included models in a month, against its allowance (contracts/spend.md, "Included AI"). */
@Entity({ name: 'included_spend' })
export class IncludedSpend {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** The month's first day, UTC. */
  @PrimaryColumn({ type: 'date' })
  month: string;

  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  spentCents: string;

  @Column({ type: 'numeric', precision: 16, scale: 4, default: 0 })
  heldCents: string;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
