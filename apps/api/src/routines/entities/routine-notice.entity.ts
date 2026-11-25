import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from '../../workspaces/entities/workspace.entity.js';
import { PAUSED_REASONS, type PausedReason } from '../lib/routine-types.js';
import { Routine } from './routine.entity.js';

/**
 * A `routine_paused` Inbox item (contracts/routines.md, "Pausing"). `recipientId` is the
 * person it is for; null means the workspace's owners and admins, worked out when the Inbox is read.
 */
@Entity({ name: 'routine_notices' })
@Check(`"reason" IN (${PAUSED_REASONS.map((reason) => `'${reason}'`).join(', ')})`)
@Index(['workspaceId', 'createdAt'])
export class RoutineNotice {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  @Index()
  @Column({ type: 'uuid' })
  routineId: string;
  @ManyToOne(() => Routine, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'routine_id' })
  routine?: Relation<Routine>;

  @Column({ type: 'uuid', nullable: true })
  recipientId: string | null;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'recipient_id' })
  recipient?: Relation<User>;

  @Column({ type: 'text' })
  reason: PausedReason;

  /** One plain sentence. */
  @Column({ type: 'text' })
  message: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
