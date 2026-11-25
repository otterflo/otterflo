import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  type Relation,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity.js';

/** Better Auth `session`, with the organization plugin's active workspace and team. */
@Entity({ name: 'sessions' })
export class Session {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  @Column({ type: 'text', unique: true })
  token: string;

  @Column({ type: 'text', nullable: true })
  ipAddress: string | null;

  @Column({ type: 'text', nullable: true })
  userAgent: string | null;

  /** Better Auth `activeOrganizationId`. */
  @Column({ type: 'uuid', nullable: true })
  activeWorkspaceId: string | null;

  /** Better Auth `activeTeamId`. */
  @Column({ type: 'uuid', nullable: true })
  activeTeamId: string | null;

  /**
   * The device a desktop sign-in session is for, such as "Priya's Mac" (contracts/desktop.md);
   * null for every other session. Only such a session works as a bearer token.
   */
  @Column({ type: 'text', nullable: true })
  desktopDevice: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;

  @Index()
  @Column({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;
}
