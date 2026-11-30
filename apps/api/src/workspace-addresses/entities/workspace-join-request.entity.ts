import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { JOIN_REQUEST_STATUSES, type JoinRequestStatus } from '../lib/join-requests.js';

/**
 * Someone asking to join a workspace they aren't in, found by its address (contracts/product-api.md,
 * "Asking to join"). Owners and admins approve or deny it. `status` stays `pending` past `expiresAt`
 * until something reads it: the API treats it as expired from then on (lib/join-requests.ts).
 */
@Entity({ name: 'workspace_join_requests' })
@Check(`"status" IN (${JOIN_REQUEST_STATUSES.map((status) => `'${status}'`).join(', ')})`)
// One pending request per person and workspace (a partial unique index, created in the migration).
@Index('uq_workspace_join_requests_workspace_id_user_id_pending', { synchronize: false })
// A person's requests, for the day's limit.
@Index(['userId', 'createdAt'])
// A workspace's pending requests, for its owners and admins.
@Index(['workspaceId', 'status'])
export class WorkspaceJoinRequest {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /** Who asks. */
  @Column({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  @Column({ type: 'text', default: 'pending' })
  status: JoinRequestStatus;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  /** 30 days after it was made. */
  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  /** When it was approved or denied. */
  @Column({ type: 'timestamptz', nullable: true })
  answeredAt: Date | null;

  /** The owner or admin who approved or denied it. Null until then, and once they are deleted. */
  @Column({ type: 'uuid', nullable: true })
  answeredBy: string | null;
  @ManyToOne(() => User, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'answered_by' })
  answerer?: Relation<User>;
}
