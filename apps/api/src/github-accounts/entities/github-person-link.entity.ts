import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, type Relation, Unique, UpdateDateColumn } from 'typeorm';
import { User } from '../../users/entities/user.entity.js';

/**
 * A person's own GitHub account on this server (contracts/github-accounts.md, "What is stored"),
 * signed in through the GitHub App's user authorization. One per person per provider, and one
 * person per GitHub account per provider. Under `direct` and `fake` it keeps the person's tokens,
 * sealed with the keyring's `github-user-token` (bound to the row and the field); under `cloud` they
 * stay at Otterflo Cloud and the row keeps only the connection's id.
 */
@Entity({ name: 'github_person_links' })
@Unique(['userId', 'provider'])
@Unique(['githubUserId', 'provider'])
export class GithubPersonLink {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: Relation<User>;

  /** The provider it was made under (`direct`, `cloud` or `fake`): one made under another than the server's now counts as none. */
  @Column({ type: 'text' })
  provider: string;

  /** GitHub's numeric id of the account, as text. */
  @Column({ type: 'text' })
  githubUserId: string;

  @Column({ type: 'text' })
  login: string;

  @Column({ type: 'text', nullable: true })
  name: string | null;

  @Column({ type: 'text', nullable: true })
  avatarUrl: string | null;

  /** The person's connection at Otterflo Cloud (`cloud`). */
  @Index()
  @Column({ type: 'text', nullable: true })
  cloudConnectionId: string | null;

  /** `ghu_…`, sealed (`direct`, `fake`). Never logged, never answered. */
  @Column({ type: 'text', nullable: true, select: false })
  accessTokenSealed: string | null;

  /** `ghr_…`, sealed; null when the App's user tokens don't expire. */
  @Column({ type: 'text', nullable: true, select: false })
  refreshTokenSealed: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  accessExpiresAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  refreshExpiresAt: Date | null;

  /** `active`, or `needs_reconnect` once GitHub ended the sign-in. */
  @Column({ type: 'text', default: 'active' })
  status: 'active' | 'needs_reconnect';

  /** Why it needs reconnecting: `revoked`, `expired` or `refresh_failed`. */
  @Column({ type: 'text', nullable: true })
  statusReason: 'revoked' | 'expired' | 'refresh_failed' | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  connectedAt: Date;

  @Column({ type: 'timestamptz', nullable: true })
  refreshedAt: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  lastUsedAt: Date | null;

  @UpdateDateColumn({ type: 'timestamptz' })
  updatedAt: Date;
}
