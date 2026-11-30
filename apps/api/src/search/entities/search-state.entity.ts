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

  /**
   * The change event up to which the index has applied every event of the workspace (or a
   * backfill read the tree): grep reads files changed after it directly. Null before a backfill.
   */
  @Column({ type: 'bigint', nullable: true })
  grepSeq: string | null;

  /** Ranges of events applied after a gap, `[[first, last], …]`: grepSeq moves up once the gap fills. */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  grepDone: Array<[number, number]>;

  /** Until when a backfill holds the workspace. */
  @Column({ type: 'timestamptz', nullable: true })
  leaseUntil: Date | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  updatedAt: Date;
}
