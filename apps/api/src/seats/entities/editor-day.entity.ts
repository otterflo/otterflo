import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';

/**
 * A person who edited or started a run in a workspace on a UTC day (contracts/plans-and-billing.md,
 * "Counting editors"): one row per workspace, person and day, sent to Otterflo Cloud as an
 * `editor_day` record (`POST /v1/instance/usage/seats`) by SeatReporter.
 */
@Entity({ name: 'editor_days' })
@Index('ix_editor_days_unsent', ['day'], { where: '"sent_at" IS NULL' })
export class EditorDay {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @PrimaryColumn({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  /** The UTC day, `YYYY-MM-DD`. */
  @PrimaryColumn({ type: 'date' })
  day: string;

  /** When Otterflo Cloud took it, or null while it waits. */
  @Column({ type: 'timestamptz', nullable: true })
  sentAt: Date | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
