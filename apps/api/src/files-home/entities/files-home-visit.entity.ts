import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, type Relation } from 'typeorm';
import { Member } from '../../members/entities/member.entity.js';

/**
 * A person's visits to Files Home in a workspace (contracts/product-api.md, "Files Home",
 * "Visits"): when they last saw it, and when their visit before that ended, each with the activity
 * log's newest `seq` then. Kept on the server, so "since you were here" follows them to every
 * device. The row hangs on their membership, so it goes when they leave.
 */
@Entity({ name: 'files_home_visits' })
export class FilesHomeVisit {
  @PrimaryColumn({ type: 'uuid' })
  workspaceId: string;

  @PrimaryColumn({ type: 'uuid' })
  userId: string;

  @ManyToOne(() => Member, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'workspace_id', referencedColumnName: 'workspaceId' },
    { name: 'user_id', referencedColumnName: 'userId' },
  ])
  membership?: Relation<Member>;

  /** When they last saw Home. */
  @Column({ type: 'timestamptz' })
  lastSeenAt: Date;

  /** The activity log's newest `seq` in the workspace then (Postgres bigint, read as a string). */
  @Column({ type: 'bigint', default: 0 })
  lastSeenSeq: string;

  /** When their visit before the current one ended; null until one has. */
  @Column({ type: 'timestamptz', nullable: true })
  previousSeenAt: Date | null;

  @Column({ type: 'bigint', nullable: true })
  previousSeenSeq: string | null;
}
