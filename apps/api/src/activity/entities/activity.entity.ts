import { Column, CreateDateColumn, Entity, Index, PrimaryColumn } from 'typeorm';

/**
 * Change events from the storage service (contracts/change-events.md), read from the Redis
 * Stream `otterflo:changes`. One row per event; (workspace, seq) makes redelivery harmless.
 */
@Entity({ name: 'activity' })
// History's lookups: the lines about one thing, and in one folder (by the event's `nodeId` and `parentId`, created by a migration).
@Index('idx_activity_workspace_id_node', { synchronize: false })
@Index('idx_activity_workspace_id_parent', { synchronize: false })
export class Activity {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;

  /** The event's per-workspace sequence number (Postgres bigint, read as a string). */
  @PrimaryColumn({ type: 'bigint' })
  seq: string;

  /** The event exactly as the storage service published it. */
  @Column({ type: 'jsonb' })
  event: Record<string, unknown>;

  @CreateDateColumn({ type: 'timestamptz' })
  receivedAt: Date;
}
