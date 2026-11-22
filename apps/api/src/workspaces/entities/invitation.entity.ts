import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
} from 'typeorm';
import { User } from '../../users/entities/user.entity.js';
import { Workspace } from './workspace.entity.js';

/** Better Auth `invitation`. Invitations go through Better Auth's organization endpoints. */
@Entity({ name: 'workspace_invitations' })
export class Invitation {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column({ type: 'text' })
  email: string;

  @Column({ type: 'text', nullable: true })
  role: string | null;

  /** `pending`, `accepted`, `rejected` or `canceled`. */
  @Column({ type: 'text', default: 'pending' })
  status: string;

  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Index()
  @Column({ type: 'uuid' })
  workspaceId: string;
  @ManyToOne(() => Workspace, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'workspace_id' })
  workspace?: Relation<Workspace>;

  /**
   * The teams the invitee joins on accepting, comma-separated (Better Auth stores several
   * team ids in its single `teamId` field), or null.
   */
  @Column({ type: 'text', nullable: true })
  teamId: string | null;

  @Column({ type: 'uuid' })
  inviterId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'inviter_id' })
  inviter?: Relation<User>;
}
