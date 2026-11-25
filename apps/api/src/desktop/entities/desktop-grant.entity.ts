import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';

/**
 * A desktop sign-in grant (contracts/desktop.md, "Signing in"): the browser said yes for one
 * device, and the app trades the code for a session of its own with the PKCE verifier. Codes are
 * single-use and live 2 minutes. Only the code's SHA-256 is kept. A row stays a day after it is
 * made, so the same link can't be used twice; then it is deleted.
 */
@Entity({ name: 'desktop_grants' })
export class DesktopGrant {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** SHA-256 of the code, hex. The code itself is never stored. */
  @Index({ unique: true })
  @Column({ type: 'text' })
  codeHash: string;

  /** The PKCE S256 challenge the app sent with the link. One grant per challenge. */
  @Index({ unique: true })
  @Column({ type: 'text' })
  challenge: string;

  @Column({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  /** The device name the person said yes to, such as "Priya's Mac". */
  @Column({ type: 'text' })
  device: string;

  @Column({ type: 'timestamptz' })
  expiresAt: Date;

  /** When the app traded the code for a session; a used code never works again. */
  @Column({ type: 'timestamptz', nullable: true })
  usedAt: Date | null;

  @Index()
  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;
}
