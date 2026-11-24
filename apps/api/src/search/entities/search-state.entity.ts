import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * A workspace's search index: the index format it was backfilled with, and the lease of a
 * backfill that is going on (an API instance renews it while it works).
 */
@Entity({ name: 'search_state' })
export class SearchState {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** INDEX_VERSION of the last backfill that finished; 0 before any. */
  @Column({ type: 'integer', default: 0 })
  indexVersion: number;

  @Column({ type: 'timestamptz', nullable: true })
  backfilledAt: Date | null;

  /** Until when a backfill holds the workspace. */
  @Column({ type: 'timestamptz', nullable: true })
  leaseUntil: Date | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  updatedAt: Date;
}
